/**
 * Kurukshetra: Astra Duel — Unified Storage Layer (PostgreSQL + Local JSON Fallback)
 *
 * Production (Railway / Render / VPS):
 *   Set DATABASE_URL (Railway injects this automatically when you attach a PostgreSQL service).
 *   - Exponential-backoff startup retry (handles Railway simultaneous DB + App boot)
 *   - Auto-schema creation + composite leaderboard index (scales cleanly to 1 Lakh+ users)
 *   - Row-level transactional locking (SELECT ... FOR UPDATE) in mutatePlayer() to prevent lost updates
 *   - Automatic one-time import of legacy db.json if players table is empty
 *
 * Local Dev (no DATABASE_URL):
 *   Falls back to atomic JSON file persistence in DATA_DIR/db.json with per-player async lock.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const security = require("./security");

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const DATABASE_URL = String(process.env.DATABASE_URL || "").trim();

let pool = null;
let mode = "json-fallback";
let memDb = { players: {}, tokens: {} };
const playerLocks = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withMemoryLock(playerId, fn) {
  const prev = playerLocks.get(playerId) || Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.finally(() => {
    if (playerLocks.get(playerId) === cleanup) playerLocks.delete(playerId);
  });
  playerLocks.set(playerId, cleanup);
  return cleanup;
}

function computeTotalStars(player) {
  if (!player || !player.stageStars || typeof player.stageStars !== "object") return 0;
  let sum = 0;
  for (const v of Object.values(player.stageStars)) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) sum += Math.floor(n);
  }
  return sum;
}

function shouldUseSsl(connStr) {
  const modeEnv = String(process.env.PGSSLMODE || "").toLowerCase();
  const rejectUnauth = String(process.env.PGSSL_REJECT_UNAUTHORIZED || "true").toLowerCase() !== "false";
  if (modeEnv === "disable" || modeEnv === "false") return false;
  if (modeEnv === "require" || modeEnv === "true") return { rejectUnauthorized: rejectUnauth };
  const lower = connStr.toLowerCase();
  if (lower.includes("railway.internal") || lower.includes("localhost") || lower.includes("127.0.0.1")) {
    return false;
  }
  return { rejectUnauthorized: rejectUnauth };
}

function loadJsonFallback() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, "utf8");
      const parsed = JSON.parse(raw);
      return {
        players: parsed.players && typeof parsed.players === "object" ? parsed.players : {},
        tokens: parsed.tokens && typeof parsed.tokens === "object" ? parsed.tokens : {}
      };
    }
  } catch (err) {
    console.error("[DB] Failed to load db.json, starting fresh:", err.message);
  }
  return { players: {}, tokens: {} };
}

let tmpWriteSeq = 0;
function saveJsonFallback() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DB_FILE}.${process.pid}.${++tmpWriteSeq}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(memDb, null, 2), "utf8");
    fs.renameSync(tmp, DB_FILE);
  } catch (err) {
    console.error("[DB] JSON save error:", err.message);
  }
}

async function upsertPlayerWithRunner(runner, player) {
  player.updatedAt = player.updatedAt || Date.now();
  const totalStars = computeTotalStars(player);
  await runner.query(
    `INSERT INTO players (
       player_id, player_name, coins, gems, xp, yoddha_rank,
       highest_unlocked_stage, total_stars, profile_json, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
     ON CONFLICT (player_id) DO UPDATE SET
       player_name = EXCLUDED.player_name,
       coins = EXCLUDED.coins,
       gems = EXCLUDED.gems,
       xp = EXCLUDED.xp,
       yoddha_rank = EXCLUDED.yoddha_rank,
       highest_unlocked_stage = EXCLUDED.highest_unlocked_stage,
       total_stars = EXCLUDED.total_stars,
       profile_json = EXCLUDED.profile_json,
       updated_at = EXCLUDED.updated_at`,
    [
      player.playerId,
      String(player.playerName || "Yoddha").slice(0, 24),
      Math.max(0, Math.min(2147483647, Math.floor(Number(player.coins || 0)))),
      Math.max(0, Math.min(2147483647, Math.floor(Number(player.gems || 0)))),
      Math.max(0, Math.min(2147483647, Math.floor(Number(player.xp || 0)))),
      Math.max(1, Math.min(2147483647, Math.floor(Number(player.yoddhaRank || 1)))),
      Math.max(1, Math.min(2147483647, Math.floor(Number(player.highestUnlockedStage || 1)))),
      Math.max(0, Math.min(2147483647, totalStars)),
      JSON.stringify(player),
      Math.floor(Number(player.updatedAt || Date.now()))
    ]
  );
}

async function initDb() {
  if (DATABASE_URL) {
    let Pool;
    try {
      ({ Pool } = require("pg"));
    } catch (err) {
      console.error("[DB] DATABASE_URL is set, but 'pg' package is not installed. Run `npm install`.", err.message);
      throw err;
    }

    pool = new Pool({
      connectionString: DATABASE_URL,
      ssl: shouldUseSsl(DATABASE_URL),
      max: Math.max(5, Math.min(50, Number(process.env.PG_POOL_MAX || 20))),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 8000
    });

    pool.on("error", (err) => {
      console.error("[DB] Unexpected PostgreSQL pool error:", err.message);
    });

    // Retry connectivity up to 5 times for Railway simultaneous DB + App boot
    const delays = [1000, 2000, 4000, 6000, 8000];
    let connected = false;
    let lastErr = null;
    for (let attempt = 0; attempt < delays.length; attempt++) {
      try {
        await pool.query("SELECT 1");
        connected = true;
        break;
      } catch (err) {
        lastErr = err;
        console.warn(`[DB] PostgreSQL connect attempt ${attempt + 1}/${delays.length} failed (${err.message}), retrying in ${delays[attempt]}ms...`);
        await sleep(delays[attempt]);
      }
    }
    if (!connected) throw lastErr || new Error("Unable to connect to PostgreSQL");

    await pool.query(`
      CREATE TABLE IF NOT EXISTS players (
        player_id TEXT PRIMARY KEY,
        player_name TEXT NOT NULL DEFAULT 'Yoddha',
        coins INTEGER NOT NULL DEFAULT 300,
        gems INTEGER NOT NULL DEFAULT 15,
        xp INTEGER NOT NULL DEFAULT 0,
        yoddha_rank INTEGER NOT NULL DEFAULT 1,
        highest_unlocked_stage INTEGER NOT NULL DEFAULT 1,
        total_stars INTEGER NOT NULL DEFAULT 0,
        profile_json JSONB NOT NULL,
        updated_at BIGINT NOT NULL
      );
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_players_leaderboard
        ON players (total_stars DESC, highest_unlocked_stage DESC, coins DESC);
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_players_updated_at
        ON players (updated_at DESC);
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS auth_tokens (
        token TEXT PRIMARY KEY,
        player_id TEXT NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL
      );
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_auth_tokens_player
        ON auth_tokens (player_id, created_at DESC);
    `);

    mode = "postgresql";
    console.log("[DB] Connected to PostgreSQL (auto-schema & indexes verified).");

    // One-time auto-import from legacy db.json if PostgreSQL players table is empty
    const countRes = await pool.query("SELECT COUNT(*)::int AS cnt FROM players");
    if ((countRes.rows[0]?.cnt || 0) === 0 && fs.existsSync(DB_FILE)) {
      const legacy = loadJsonFallback();
      const playerEntries = Object.values(legacy.players || {});
      if (playerEntries.length > 0) {
        console.log(`[DB] Migrating ${playerEntries.length} legacy player(s) from db.json to PostgreSQL...`);
        for (const p of playerEntries) {
          if (p && p.playerId) await savePlayer(p);
        }
        // Legacy bearer tokens were issued without ownership proof. Do not migrate them.
        console.log("[DB] Legacy db.json migration to PostgreSQL complete.");
      }
    }
    return mode;
  }

  memDb = loadJsonFallback();
  mode = "json-fallback";
  console.log(`[DB] DATABASE_URL not set — running in local JSON fallback mode (${DB_FILE}).`);
  return mode;
}

function getStorageMode() {
  return mode;
}

async function pingDb() {
  if (mode === "postgresql") {
    try {
      await pool.query("SELECT 1");
      return true;
    } catch (_) {
      return false;
    }
  }
  return true;
}

async function getPlayerById(playerId) {
  if (!playerId) return null;
  if (mode === "postgresql") {
    const res = await pool.query("SELECT profile_json FROM players WHERE player_id = $1", [playerId]);
    if (res.rows.length === 0) return null;
    const prof = res.rows[0].profile_json;
    return typeof prof === "string" ? JSON.parse(prof) : prof;
  }
  return memDb.players[playerId] || null;
}

async function getPlayerByToken(token) {
  if (!token) return null;
  if (mode === "postgresql") {
    const res = await pool.query(
      `SELECT p.profile_json
       FROM auth_tokens t
       JOIN players p ON p.player_id = t.player_id
       WHERE t.token = $1 AND t.created_at >= $2`,
      [token, Date.now() - security.TOKEN_TTL_MS]
    );
    if (res.rows.length === 0) return null;
    const prof = res.rows[0].profile_json;
    const player = typeof prof === "string" ? JSON.parse(prof) : prof;
    return player.guestCredentialHash ? player : null;
  }
  const record = memDb.tokens[token];
  if (record && typeof record === "object" && record.createdAt >= Date.now() - security.TOKEN_TTL_MS) {
    const player = memDb.players[record.playerId];
    if (player?.guestCredentialHash) return player;
  }
  return null;
}

async function registerGuest(playerId, playerName, secret, createPlayer) {
  const hash = security.credentialHash(secret);
  if (!hash) return null;
  if (mode === "postgresql") {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [playerId]);
      const found = await client.query("SELECT profile_json FROM players WHERE player_id = $1 FOR UPDATE", [playerId]);
      const raw = found.rows[0]?.profile_json;
      const existing = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (existing && !security.validCredential(existing, secret)) {
        await client.query("ROLLBACK");
        return null;
      }
      const player = existing || createPlayer(playerId, playerName);
      player.guestCredentialHash = hash;
      player.playerName = playerName;
      await upsertPlayerWithRunner(client, player);
      await client.query("COMMIT");
      return { player, isNew: !existing };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  return withMemoryLock(playerId, async () => {
    const existing = await getPlayerById(playerId);
    if (existing && !security.validCredential(existing, secret)) return null;
    const player = existing || createPlayer(playerId, playerName);
    player.guestCredentialHash = hash;
    player.playerName = playerName;
    await savePlayer(player);
    return { player, isNew: !existing };
  });
}

async function savePlayer(player) {
  if (!player || !player.playerId) return;
  if (mode === "postgresql") {
    await upsertPlayerWithRunner(pool, player);
    return;
  }
  player.updatedAt = player.updatedAt || Date.now();
  memDb.players[player.playerId] = player;
  saveJsonFallback();
}

/**
 * Atomic row-locked player mutation (SELECT ... FOR UPDATE in PostgreSQL, per-player mutex in JSON mode).
 * Prevents lost updates when rapid concurrent requests modify the same player's coins/gems/inventory.
 * mutatorFn(player) should return { save: boolean, result: any }.
 */
async function mutatePlayer(playerId, mutatorFn) {
  if (mode === "postgresql" && pool && typeof pool.connect === "function") {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query(
        "SELECT profile_json FROM players WHERE player_id = $1 FOR UPDATE",
        [playerId]
      );
      if (res.rows.length === 0) {
        await client.query("ROLLBACK");
        return null;
      }
      const raw = res.rows[0].profile_json;
      const player = typeof raw === "string" ? JSON.parse(raw) : raw;
      const outcome = await mutatorFn(player);
      if (outcome && outcome.save) {
        player.updatedAt = Date.now();
        await upsertPlayerWithRunner(client, player);
      }
      await client.query("COMMIT");
      return outcome ? outcome.result : null;
    } catch (err) {
      try { await client.query("ROLLBACK"); } catch (_) {}
      throw err;
    } finally {
      client.release();
    }
  }

  return withMemoryLock(playerId, async () => {
    const stored = await getPlayerById(playerId);
    if (!stored) return null;
    const player = JSON.parse(JSON.stringify(stored));
    const outcome = await mutatorFn(player);
    if (outcome && outcome.save) {
      player.updatedAt = Date.now();
      await savePlayer(player);
    }
    return outcome ? outcome.result : null;
  });
}

async function createToken(playerId) {
  const token = crypto.randomBytes(20).toString("hex");
  const now = Date.now();

  if (mode === "postgresql") {
    await pool.query(
      "INSERT INTO auth_tokens (token, player_id, created_at) VALUES ($1, $2, $3)",
      [token, playerId, now]
    );
    await pool.query(
      `DELETE FROM auth_tokens
       WHERE created_at < $2
          OR (player_id = $1
              AND token NOT IN (
                SELECT token FROM auth_tokens
                WHERE player_id = $1
                ORDER BY created_at DESC
                LIMIT 3
              ))`,
      [playerId, now - security.TOKEN_TTL_MS]
    );
    return token;
  }

  const cutoff = now - security.TOKEN_TTL_MS;
  for (const [tok, record] of Object.entries(memDb.tokens)) {
    if (!record || typeof record !== "object" || (record.createdAt || 0) < cutoff) {
      delete memDb.tokens[tok];
    }
  }
  const existingTokens = Object.entries(memDb.tokens)
    .filter(([, record]) => record && record.playerId === playerId)
    .sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0))
    .map(([tok]) => tok);
  while (existingTokens.length >= 3) {
    delete memDb.tokens[existingTokens.shift()];
  }
  memDb.tokens[token] = { playerId, createdAt: now };
  saveJsonFallback();
  return token;
}

async function getLeaderboard(limit = 20) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit || 20))));
  if (mode === "postgresql") {
    const res = await pool.query(
      `SELECT player_id, player_name, yoddha_rank, highest_unlocked_stage, total_stars, coins,
              COALESCE((profile_json->>'trophies')::int, 0) AS trophies
       FROM players
       ORDER BY total_stars DESC, highest_unlocked_stage DESC, coins DESC
       LIMIT $1`,
      [safeLimit]
    );
    return res.rows.map((r) => ({
      playerId: r.player_id,
      playerName: r.player_name,
      yoddhaRank: Number(r.yoddha_rank || 1),
      highestUnlockedStage: Number(r.highest_unlocked_stage || 1),
      totalStars: Number(r.total_stars || 0),
      coins: Number(r.coins || 0),
      trophies: Number(r.trophies || 0)
    }));
  }

  return Object.values(memDb.players)
    .map((p) => ({
      playerId: p.playerId,
      playerName: p.playerName,
      yoddhaRank: p.yoddhaRank,
      highestUnlockedStage: p.highestUnlockedStage,
      totalStars: computeTotalStars(p),
      coins: p.coins,
      trophies: Number(p.trophies || 0)
    }))
    .sort((a, b) => b.totalStars - a.totalStars || b.highestUnlockedStage - a.highestUnlockedStage || b.coins - a.coins)
    .slice(0, safeLimit);
}

async function getPlayerCount() {
  if (mode === "postgresql") {
    const res = await pool.query("SELECT COUNT(*)::int AS cnt FROM players");
    return Number(res.rows[0]?.cnt || 0);
  }
  return Object.keys(memDb.players).length;
}

async function closeDb() {
  if (mode === "postgresql" && pool) {
    try {
      await pool.end();
      console.log("[DB] PostgreSQL pool closed cleanly.");
    } catch (err) {
      console.error("[DB] Error closing PostgreSQL pool:", err.message);
    }
  } else {
    saveJsonFallback();
  }
}

module.exports = {
  registerGuest,
  initDb,
  getStorageMode,
  pingDb,
  getPlayerById,
  getPlayerByToken,
  savePlayer,
  mutatePlayer,
  createToken,
  getLeaderboard,
  getPlayerCount,
  closeDb
};
