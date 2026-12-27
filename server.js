/**
 * Kurukshetra: Astra Duel — Authoritative Economy & Campaign Backend Server
 * Unified Economy REST API + Real-Time P2P WebSocket Relay (/ws) (Node.js 18+ + ws).
 * Ready for Local LAN play (port 41980) or Cloud Hosting (Render / Railway / Fly.io / VPS).
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const catalog = require("./data/catalog");
const dbStore = require("./db");
const { WebSocketServer } = require("ws");

// --- Active P2P Duel Rooms (5-char room code -> { host, join, hostHero, joinHero, createdAt }) ---
const p2pRooms = new Map();
// --- Level-Based Quick Matchmaking Queue (±1 Level initial band, ±2 after 15s) ---
const matchmakingQueue = [];
const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateUniqueRoomCode() {
  for (let tries = 0; tries < 20; tries++) {
    let c = "";
    for (let i = 0; i < 5; i++) c += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    if (!p2pRooms.has(c)) return c;
  }
  return "K" + String(Date.now()).slice(-4);
}

const GHOST_BACKFILL_MS = Math.max(1000, Number(process.env.GHOST_BACKFILL_MS || 10000));
const BAND_EXPAND_MS = Math.max(500, Math.min(GHOST_BACKFILL_MS - 500, 5000));

const TROPHY_LEAGUES = [
  { id: "maharathi", name: "Maharathi", title: "MAHARATHI · LEGEND", minTrophies: 2500 },
  { id: "diamond",   name: "Diamond",   title: "DIAMOND · ATIMAHARATHI", minTrophies: 1800 },
  { id: "platinum",  name: "Platinum",  title: "PLATINUM · SENAPATI", minTrophies: 1200 },
  { id: "gold",      name: "Gold",      title: "GOLD · ATIRATHI", minTrophies: 700 },
  { id: "silver",    name: "Silver",    title: "SILVER · RATHI", minTrophies: 300 },
  { id: "bronze",    name: "Bronze",    title: "BRONZE · SAINIK", minTrophies: 0 }
];

function leagueForTrophies(trophies) {
  const t = Math.max(0, Math.floor(Number(trophies) || 0));
  for (const lg of TROPHY_LEAGUES) {
    if (t >= lg.minTrophies) return lg;
  }
  return TROPHY_LEAGUES[TROPHY_LEAGUES.length - 1];
}

function computeTrophyDelta(victory, currentTrophies) {
  const t = Math.max(0, Math.floor(Number(currentTrophies) || 0));
  if (victory) return 28;
  return t < 300 ? -6 : -12;
}

const GHOST_WARRIORS = [
  { name: "Vikarna",       heroId: "karna",       deck: ["agni", "varuna", "vayu", "parvata", "naga"] },
  { name: "Satyaki",       heroId: "arjuna",      deck: ["agni", "varuna", "vayu", "garuda", "chandra"] },
  { name: "Kripacharya",   heroId: "bhishma",     deck: ["varuna", "parvata", "vayu", "mohini", "chandra"] },
  { name: "Shalya",        heroId: "karna",       deck: ["agni", "vayu", "parvata", "naga", "garuda"] },
  { name: "Yuyutsu",       heroId: "arjuna",      deck: ["agni", "varuna", "parvata", "naga", "mohini"] },
  { name: "Jayadratha",    heroId: "ashwatthama", deck: ["agni", "vayu", "naga", "mohini", "chandra"] },
  { name: "Dhrishtadyumna",heroId: "arjuna",      deck: ["agni", "varuna", "vayu", "garuda", "parvata"] },
  { name: "Bhagadatta",    heroId: "bhishma",     deck: ["varuna", "parvata", "naga", "garuda", "chandra"] }
];

function buildGhostOpponent(entry) {
  const pick = GHOST_WARRIORS[Math.floor(Math.random() * GHOST_WARRIORS.length)];
  const trophies = Math.max(0, Math.floor(Number(entry.trophies) || 0));
  const ghostTrophies = Math.max(0, trophies + Math.floor(Math.random() * 70) - 35);
  const league = leagueForTrophies(ghostTrophies);
  const ghostDifficulty = ghostTrophies >= 1200 ? "MAHARATHI" : (ghostTrophies >= 300 ? "WARRIOR" : "TRAINEE");
  return {
    type: "matched_ghost",
    matchmake: true,
    isGhost: true,
    ghostName: `${pick.name} · ${league.name}`,
    ghostHeroId: pick.heroId,
    ghostLevel: Math.max(1, entry.level + (Math.random() < 0.5 ? 0 : 1)),
    ghostTrophies,
    ghostLeague: league.title,
    ghostDeck: pick.deck,
    ghostDifficulty
  };
}

function allowedBandFor(entry, now) {
  return (now - entry.joinedAt >= BAND_EXPAND_MS) ? 2 : 1;
}

function tryMatchmakeQueue() {
  const now = Date.now();
  // Prune dead or already-transitioned sockets first
  for (let i = matchmakingQueue.length - 1; i >= 0; i--) {
    const e = matchmakingQueue[i];
    if (!e || e.state !== "SEARCHING" || !e.ws || e.ws.readyState !== 1) {
      matchmakingQueue.splice(i, 1);
    }
  }
  // 1. Atomic Human-vs-Human Matching (SEARCHING -> MATCHED_HUMAN)
  for (let i = 0; i < matchmakingQueue.length; i++) {
    const a = matchmakingQueue[i];
    if (!a.ready || a.state !== "SEARCHING") continue;
    let bestIdx = -1;
    let bestDiff = 999;
    const bandA = allowedBandFor(a, now);
    if (bandA === 2 && !a.notifiedBand2) {
      a.notifiedBand2 = true;
      try {
        a.ws.send(JSON.stringify({ type: "matchmake_queued", level: a.level, band: 2, queueSize: matchmakingQueue.length }));
      } catch (_) {}
    }
    for (let j = i + 1; j < matchmakingQueue.length; j++) {
      const b = matchmakingQueue[j];
      if (!b.ready || b.state !== "SEARCHING") continue;
      const diff = Math.abs(a.level - b.level);
      const bandB = allowedBandFor(b, now);
      if (diff <= Math.max(bandA, bandB) && diff < bestDiff) {
        bestDiff = diff;
        bestIdx = j;
      }
    }
    if (bestIdx !== -1) {
      const b = matchmakingQueue[bestIdx];
      // Atomic state transition before removing from queue or sending packets
      a.state = "MATCHED_HUMAN";
      b.state = "MATCHED_HUMAN";
      matchmakingQueue.splice(bestIdx, 1);
      matchmakingQueue.splice(i, 1);
      const code = generateUniqueRoomCode();
      const room = {
        host: a.ws,
        join: b.ws,
        hostHero: a.heroId || "arjuna",
        joinHero: b.heroId || "karna",
        hostCustom: a.customHero || null,
        joinCustom: b.customHero || null,
        hostDeck: Array.isArray(a.battleDeck) ? a.battleDeck.slice(0, 5) : null,
        joinDeck: Array.isArray(b.battleDeck) ? b.battleDeck.slice(0, 5) : null,
        hostProto: a.proto || 2,
        joinProto: b.proto || 2,
        lastMatchEnd: null,
        createdAt: Date.now()
      };
      p2pRooms.set(code, room);
      a.ws.roomCode = code;
      a.ws.role = "host";
      a.ws.inMatchmake = false;
      b.ws.roomCode = code;
      b.ws.role = "join";
      b.ws.inMatchmake = false;

      const hostPayload = {
        type: "matched",
        matchmake: true,
        room: code,
        role: "host",
        opponentLevel: b.level,
        heroId: room.joinHero,
        proto: room.joinProto
      };
      if (room.joinCustom) hostPayload.customHero = room.joinCustom;
      if (room.joinDeck) hostPayload.battleDeck = room.joinDeck;

      const joinPayload = {
        type: "matched",
        matchmake: true,
        room: code,
        role: "join",
        opponentLevel: a.level,
        heroId: room.hostHero,
        proto: room.hostProto
      };
      if (room.hostCustom) joinPayload.customHero = room.hostCustom;
      if (room.hostDeck) joinPayload.battleDeck = room.hostDeck;

      try { a.ws.send(JSON.stringify(hostPayload)); } catch (_) {}
      try { b.ws.send(JSON.stringify(joinPayload)); } catch (_) {}
      i--; // re-evaluate from same index
    }
  }

  // 2. Atomic 10-Second Ghost AI Backfill (SEARCHING -> MATCHED_GHOST)
  for (let i = matchmakingQueue.length - 1; i >= 0; i--) {
    const entry = matchmakingQueue[i];
    if (!entry.ready || entry.state !== "SEARCHING") continue;
    if (now - entry.joinedAt >= GHOST_BACKFILL_MS) {
      entry.state = "MATCHED_GHOST";
      matchmakingQueue.splice(i, 1);
      entry.ws.inMatchmake = false;
      const ghostPayload = buildGhostOpponent(entry);
      try {
        entry.ws.send(JSON.stringify(ghostPayload));
        setTimeout(() => {
          try { if (entry.ws.readyState === 1) entry.ws.close(1000, "Matched with Ghost Warrior"); } catch (_) {}
        }, 150);
      } catch (_) {}
    }
  }
}

const PORT = Number(process.env.PORT || 41980);
const MONETIZATION_MODE = "ads_and_gameplay_only";
const REAL_MONEY_IAP_ENABLED = false;

// --- Game Version & Maintenance Control (configurable via Railway Environment Variables) ---
const APP_VERSION_CONFIG = {
  minVersionCode: Math.max(1, Number(process.env.MIN_VERSION_CODE || 400)),
  latestVersionCode: Math.max(1, Number(process.env.LATEST_VERSION_CODE || 400)),
  latestVersionName: String(process.env.LATEST_VERSION_NAME || "4.0.0").trim(),
  playStoreUrl: String(
    process.env.PLAY_STORE_URL || "https://play.google.com/store/apps/details?id=com.shreemangal.kuruwarriors"
  ).trim(),
  changelog: String(
    process.env.UPDATE_CHANGELOG || "Hand-painted Kurukshetra battlefield, Royal Chariots & Warhorses, all 5 Legendary Bows, 29 Astra VFX & Physics upgrades."
  ).trim(),
  maintenanceMode: String(process.env.MAINTENANCE_MODE || "false").toLowerCase() === "true",
  maintenanceMessage: String(
    process.env.MAINTENANCE_MESSAGE || "Kurukshetra servers are undergoing brief maintenance. Please check back shortly."
  ).trim()
};

// --- Lightweight Per-IP Sliding-Window Rate Limiter (180 req/min per IP on /api/*) ---
const rateBuckets = new Map();
function checkRateLimit(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
  const now = Date.now();
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.windowStart >= 60000) {
    bucket = { windowStart: now, count: 1 };
    rateBuckets.set(ip, bucket);
    if (rateBuckets.size > 5000) rateBuckets.clear();
    return true;
  }
  bucket.count += 1;
  return bucket.count <= 180;
}

const ASTRA_MAP = Object.fromEntries(catalog.ASTRA_SHOP.map((a) => [a.id, a]));
const LEVEL_MAP = Object.fromEntries(catalog.CAMPAIGN_LEVELS.map((l) => [l.level, l]));
const HERO_MAP = Object.fromEntries(catalog.HERO_SHOP.map((h) => [h.id, h]));
const UPGRADE_MAP = Object.fromEntries(catalog.UPGRADE_SHOP.map((u) => [u.id, u]));

// --- Storage managed by ./db.js (PostgreSQL via DATABASE_URL + local JSON fallback) ---

function createDefaultPlayer(deviceId, playerName) {
  return {
    playerId: deviceId,
    playerName: (playerName || "Yoddha").slice(0, 24),
    coins: catalog.STARTER_COINS,
    gems: catalog.STARTER_GEMS,
    xp: 0,
    yoddhaRank: 1,
    highestUnlockedStage: 1,
    stageStars: {}, // { "1": 3, "2": 2 }
    astraInventory: { ...catalog.STARTER_INVENTORY },
    unlockedHeroes: ["arjuna"],
    upgrades: { bow_power: 0, ratha_armor: 0, tapas_regen: 0 },
    astraLevels: {},
    dailyStreak: 0,
    lastDailyClaimEpochDay: -1,
    winStreak: 0,
    bestWinStreak: 0,
    chestProgress: 0,
    pendingChests: 0,
    pendingSwarnaChests: 0,
    lastChestTier: "BRONZE",
    customHero: null,
    ownedCustomGear: [],
    battleDeckAstraIds: ["agni", "varuna", "vayu", "parvata"],
    dailyDealEpochDay: -1,
    missionEpochDay: -1,
    missionWins: 0,
    missionHeadshots: 0,
    missionAstras: 0,
    claimedMissions: [],
    adRewardEpochDay: -1,
    adRewardsToday: 0,
    lastAdRewardAt: 0,
    tutorialCompleted: false,
    trophies: 0,
    astraLevels: {},
    updatedAt: Date.now()
  };
}

function normalizePlayer(p) {
  if (!p || typeof p !== "object") return p;
  if (!p.stageStars || typeof p.stageStars !== "object") p.stageStars = {};
  if (!p.astraInventory || typeof p.astraInventory !== "object") p.astraInventory = { ...catalog.STARTER_INVENTORY };
  if (!Array.isArray(p.unlockedHeroes) || p.unlockedHeroes.length === 0) p.unlockedHeroes = ["arjuna"];
  if (!p.upgrades || typeof p.upgrades !== "object") p.upgrades = { bow_power: 0, ratha_armor: 0, tapas_regen: 0 };
  if (!Array.isArray(p.ownedCustomGear)) p.ownedCustomGear = [];
  if (!Array.isArray(p.battleDeckAstraIds) || p.battleDeckAstraIds.length === 0) {
    p.battleDeckAstraIds = ["agni", "varuna", "vayu", "parvata"];
  }
  if (!Array.isArray(p.claimedMissions)) p.claimedMissions = [];
  p.coins = Number.isFinite(Number(p.coins)) ? Math.max(0, Math.floor(Number(p.coins))) : catalog.STARTER_COINS;
  p.gems = Number.isFinite(Number(p.gems)) ? Math.max(0, Math.floor(Number(p.gems))) : catalog.STARTER_GEMS;
  p.xp = Number.isFinite(Number(p.xp)) ? Math.max(0, Math.floor(Number(p.xp))) : 0;
  p.yoddhaRank = computeRankFromXp(p.xp);
  p.highestUnlockedStage = Number.isFinite(Number(p.highestUnlockedStage)) ? Math.max(1, Math.floor(Number(p.highestUnlockedStage))) : 1;
  p.adRewardEpochDay = Number.isFinite(Number(p.adRewardEpochDay)) ? Number(p.adRewardEpochDay) : -1;
  p.adRewardsToday = Number.isFinite(Number(p.adRewardsToday)) ? Math.max(0, Math.floor(Number(p.adRewardsToday))) : 0;
  p.lastAdRewardAt = Number.isFinite(Number(p.lastAdRewardAt)) ? Math.max(0, Math.floor(Number(p.lastAdRewardAt))) : 0;
  p.tutorialCompleted = Boolean(p.tutorialCompleted);
  p.trophies = Number.isFinite(Number(p.trophies)) ? Math.max(0, Math.min(50000, Math.floor(Number(p.trophies)))) : 0;
  if (!p.astraLevels || typeof p.astraLevels !== "object") p.astraLevels = {};
  for (const [aid, lv] of Object.entries(p.astraLevels)) {
    const n = Number(lv);
    p.astraLevels[aid] = Number.isFinite(n) ? Math.max(1, Math.min(5, Math.floor(n))) : 1;
  }
  return p;
}

function computeRankFromXp(xp) {
  return Math.max(1, Math.floor(Math.sqrt(xp / 80)) + 1);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id"
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 256 * 1024) {
        const err = new Error("Payload too large");
        err.status = 413;
        reject(err);
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          const err = new Error("JSON body must be an object");
          err.status = 400;
          return reject(err);
        }
        resolve(parsed);
      } catch (e) {
        const err = new Error("Invalid JSON body");
        err.status = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

async function authenticate(req) {
  const auth = req.headers["authorization"] || "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    const byTok = await dbStore.getPlayerByToken(token);
    if (byTok) return normalizePlayer(byTok);
  }
  const deviceId = String(req.headers["x-device-id"] || "").trim();
  if (deviceId) {
    const byId = await dbStore.getPlayerById(deviceId);
    if (byId) return normalizePlayer(byId);
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id"
    });
    return res.end();
  }

  const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = urlObj.pathname;

  try {
    if (pathname.startsWith("/api/") && !checkRateLimit(req)) {
      return sendJson(res, 429, { ok: false, error: "Too many requests. Please slow down." });
    }

    // 0. Game Version Check & Force/Soft Update API (Android & Play Store)
    if (req.method === "GET" && pathname === "/api/app/version") {
      const clientVersionCode = Math.max(0, parseInt(urlObj.searchParams.get("versionCode") || "0", 10) || 0);
      const minVc = APP_VERSION_CONFIG.minVersionCode;
      const latestVc = Math.max(minVc, APP_VERSION_CONFIG.latestVersionCode);
      const updateRequired = clientVersionCode > 0 && clientVersionCode < minVc;
      const updateAvailable = clientVersionCode > 0 && clientVersionCode < latestVc;
      return sendJson(res, 200, {
        ok: true,
        clientVersionCode,
        minVersionCode: minVc,
        latestVersionCode: latestVc,
        latestVersionName: APP_VERSION_CONFIG.latestVersionName,
        updateRequired,
        updateAvailable,
        playStoreUrl: APP_VERSION_CONFIG.playStoreUrl,
        changelog: APP_VERSION_CONFIG.changelog,
        maintenanceMode: APP_VERSION_CONFIG.maintenanceMode,
        maintenanceMessage: APP_VERSION_CONFIG.maintenanceMessage,
        monetizationMode: MONETIZATION_MODE,
        realMoneyIapEnabled: REAL_MONEY_IAP_ENABLED,
        serverTime: Date.now()
      });
    }

    // 1. Health Check (Railway/Render healthCheckPath + real DB ping + P2P live telemetry)
    if (req.method === "GET" && (pathname === "/health" || pathname === "/")) {
      let connectedPeers = 0;
      for (const r of p2pRooms.values()) {
        if (r.host && r.host.readyState === 1) connectedPeers++;
        if (r.join && r.join.readyState === 1) connectedPeers++;
      }
      const dbConnected = await dbStore.pingDb();
      const playerCount = dbConnected ? await dbStore.getPlayerCount().catch(() => -1) : -1;
      return sendJson(res, dbConnected ? 200 : 503, {
        ok: dbConnected,
        service: "kurukshetra-astra-duel-backend",
        version: APP_VERSION_CONFIG.latestVersionName,
        minVersionCode: APP_VERSION_CONFIG.minVersionCode,
        latestVersionCode: APP_VERSION_CONFIG.latestVersionCode,
        wsPath: "/ws",
        activeRooms: p2pRooms.size,
        storage: dbStore.getStorageMode(),
        dbConnected,
        monetizationMode: MONETIZATION_MODE,
        realMoneyIapEnabled: REAL_MONEY_IAP_ENABLED,
        connectedPeers,
        players: playerCount,
        campaignLevels: catalog.CAMPAIGN_LEVELS.length,
        shopAstras: catalog.ASTRA_SHOP.length,
        uptimeSec: Math.floor(process.uptime())
      });
    }

    if (req.method === "GET" && pathname === "/api/rooms/stats") {
      const roomsList = [];
      for (const [code, r] of p2pRooms.entries()) {
        roomsList.push({
          code,
          hasHost: Boolean(r.host && r.host.readyState === 1),
          hasJoin: Boolean(r.join && r.join.readyState === 1),
          ageSec: Math.floor((Date.now() - (r.createdAt || Date.now())) / 1000)
        });
      }
      return sendJson(res, 200, { ok: true, activeRooms: p2pRooms.size, rooms: roomsList });
    }

    // 2. Guest Auth / Device Login
    if (req.method === "POST" && pathname === "/api/auth/guest") {
      const body = await readJsonBody(req);
      const deviceId = String(body.deviceId || "").trim() || `dev_${crypto.randomBytes(6).toString("hex")}`;
      const playerName = String(body.playerName || "Yoddha").trim() || "Yoddha";

      let player = await dbStore.getPlayerById(deviceId);
      let isNew = false;
      if (!player) {
        player = createDefaultPlayer(deviceId, playerName);
        isNew = true;
      } else if (body.playerName && body.playerName.trim()) {
        player.playerName = body.playerName.trim().slice(0, 24);
      }
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      const token = await dbStore.createToken(deviceId);

      return sendJson(res, 200, { ok: true, isNew, token, profile: player });
    }

    // 3. Public Catalogs
    if (req.method === "GET" && pathname === "/api/campaign/levels") {
      return sendJson(res, 200, { ok: true, levels: catalog.CAMPAIGN_LEVELS });
    }

    if (req.method === "GET" && pathname === "/api/shop/catalog") {
      return sendJson(res, 200, {
        ok: true,
        astras: catalog.ASTRA_SHOP,
        heroes: catalog.HERO_SHOP,
        upgrades: catalog.UPGRADE_SHOP,
        dailyRewards: catalog.DAILY_REWARDS
      });
    }

    // 4. Leaderboard (Indexed SQL query on PostgreSQL — instant at 1 Lakh+ users)
    if (req.method === "GET" && pathname === "/api/leaderboard") {
      const rows = await dbStore.getLeaderboard(20);
      return sendJson(res, 200, { ok: true, leaderboard: rows });
    }

    // --- Authenticated Endpoints ---
    const player = await authenticate(req);
    if (!player) {
      return sendJson(res, 401, { ok: false, error: "Unauthorized. Call POST /api/auth/guest first." });
    }

    // 5. Player Profile
    if (req.method === "GET" && pathname === "/api/player/profile") {
      return sendJson(res, 200, { ok: true, profile: player });
    }

    // 5B. Unified Offline-First Profile & Coins Reconciliation Sync (POST /api/player/sync)
    if (req.method === "POST" && pathname === "/api/player/sync") {
      const body = await readJsonBody(req);
      const clampInt = (v, lo, hi, fb) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.floor(n))) : fb;
      };
      if (typeof body.playerName === "string" && body.playerName.trim()) {
        player.playerName = body.playerName.trim().slice(0, 24);
      }
      // Reconcile coins & gems with anti-cheat sanity bounds (supports offline earnings + local spends)
      if (body.coins !== undefined) {
        const clientCoins = clampInt(body.coins, 0, 5000000, player.coins);
        const maxJump = player.coins + 25000;
        player.coins = Math.min(clientCoins, maxJump);
      }
      if (body.gems !== undefined) {
        const clientGems = clampInt(body.gems, 0, 100000, player.gems);
        const maxGemJump = player.gems + 500;
        player.gems = Math.min(clientGems, maxGemJump);
      }
      if (body.xp !== undefined) {
        player.xp = Math.max(player.xp, clampInt(body.xp, 0, 5000000, player.xp));
        player.yoddhaRank = computeRankFromXp(player.xp);
      }
      if (body.highestUnlockedStage !== undefined) {
        player.highestUnlockedStage = Math.max(
          player.highestUnlockedStage,
          clampInt(body.highestUnlockedStage, 1, catalog.CAMPAIGN_LEVELS.length, player.highestUnlockedStage)
        );
      }
      if (body.stageStars && typeof body.stageStars === "object") {
        for (const [k, v] of Object.entries(body.stageStars)) {
          const st = parseInt(k, 10);
          if (st >= 1 && st <= catalog.CAMPAIGN_LEVELS.length) {
            const stars = clampInt(v, 0, 3, 0);
            player.stageStars[String(st)] = Math.max(player.stageStars[String(st)] || 0, stars);
          }
        }
      }
      if (body.astraInventory && typeof body.astraInventory === "object") {
        for (const [aid, qty] of Object.entries(body.astraInventory)) {
          const spec = ASTRA_MAP[aid];
          if (spec) {
            player.astraInventory[aid] = clampInt(qty, 0, spec.maxCarry, player.astraInventory[aid] || 0);
          }
        }
      }
      if (Array.isArray(body.unlockedHeroes)) {
        const merged = new Set(player.unlockedHeroes || ["arjuna"]);
        for (const h of body.unlockedHeroes) {
          if (typeof h === "string" && (HERO_MAP[h] || h === "custom_yoddha")) merged.add(h);
        }
        player.unlockedHeroes = Array.from(merged);
      }
      if (body.upgrades && typeof body.upgrades === "object") {
        for (const [uid, lv] of Object.entries(body.upgrades)) {
          const spec = UPGRADE_MAP[uid];
          if (spec) {
            player.upgrades[uid] = Math.max(player.upgrades[uid] || 0, clampInt(lv, 0, spec.maxLevel, 0));
          }
        }
      }
      if (body.dailyStreak !== undefined) player.dailyStreak = clampInt(body.dailyStreak, 0, 7, player.dailyStreak);
      if (body.lastDailyClaimEpochDay !== undefined) {
        player.lastDailyClaimEpochDay = Math.max(player.lastDailyClaimEpochDay || -1, Number(body.lastDailyClaimEpochDay) || -1);
      }
      if (body.winStreak !== undefined) player.winStreak = clampInt(body.winStreak, 0, 999, player.winStreak);
      if (body.bestWinStreak !== undefined) player.bestWinStreak = Math.max(player.bestWinStreak || 0, clampInt(body.bestWinStreak, 0, 999, 0));
      if (body.chestProgress !== undefined) player.chestProgress = clampInt(body.chestProgress, 0, 2, player.chestProgress);
      if (body.pendingChests !== undefined) player.pendingChests = clampInt(body.pendingChests, 0, 50, player.pendingChests);
      if (body.pendingSwarnaChests !== undefined) player.pendingSwarnaChests = clampInt(body.pendingSwarnaChests, 0, player.pendingChests, 0);
      if (typeof body.lastChestTier === "string" && (body.lastChestTier === "SWARNA" || body.lastChestTier === "BRONZE")) {
        player.lastChestTier = body.lastChestTier;
      }
      if (body.customHero && typeof body.customHero === "object") {
        player.customHero = body.customHero;
      }
      if (Array.isArray(body.ownedCustomGear)) {
        const gSet = new Set(player.ownedCustomGear || []);
        for (const g of body.ownedCustomGear) if (typeof g === "string" && g.trim()) gSet.add(g.trim());
        player.ownedCustomGear = Array.from(gSet).slice(0, 120);
      }
      if (Array.isArray(body.battleDeckAstraIds) && body.battleDeckAstraIds.length > 0) {
        player.battleDeckAstraIds = body.battleDeckAstraIds
          .filter((id) => typeof id === "string" && id.trim())
          .slice(0, 5);
      }
      if (body.tutorialCompleted === true) player.tutorialCompleted = true;
      if (body.trophies !== undefined) {
        const clientTrophies = clampInt(body.trophies, 0, 50000, player.trophies || 0);
        if (Math.abs(clientTrophies - (player.trophies || 0)) <= 120) {
          player.trophies = clientTrophies;
        }
      }
      if (body.astraLevels && typeof body.astraLevels === "object") {
        player.astraLevels = player.astraLevels || {};
        for (const [aid, lv] of Object.entries(body.astraLevels)) {
          if (ASTRA_MAP[aid]) {
            const safeLv = clampInt(lv, 1, 5, 1);
            player.astraLevels[aid] = Math.max(player.astraLevels[aid] || 1, safeLv);
          }
        }
      }
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, { ok: true, profile: player });
    }

    // 5C. Quick Duel & Matsya Yantra Reward Sync
    if (req.method === "POST" && pathname === "/api/battle/quick-duel") {
      const body = await readJsonBody(req);
      const victory = Boolean(body.victory);
      const headshots = Math.max(0, Math.min(30, parseInt(body.headshots || 0, 10) || 0));
      const astrasInvoked = Math.max(0, Math.min(50, parseInt(body.astrasInvoked || 0, 10) || 0));
      const isRankedPvp = Boolean(body.isRankedPvp);
      const coinsEarned = victory ? (isRankedPvp ? 140 : 120) + headshots * 15 : 35;
      const gemsEarned = victory ? 2 : 0;
      const xpEarned = victory ? 90 + headshots * 10 : 30;
      const trophyDelta = isRankedPvp ? computeTrophyDelta(victory, player.trophies || 0) : 0;
      player.coins += coinsEarned;
      player.gems += gemsEarned;
      player.xp += xpEarned;
      player.trophies = Math.max(0, (player.trophies || 0) + trophyDelta);
      player.yoddhaRank = computeRankFromXp(player.xp);
      if (victory) {
        player.winStreak = (player.winStreak || 0) + 1;
        player.bestWinStreak = Math.max(player.bestWinStreak || 0, player.winStreak);
        player.chestProgress = (player.chestProgress || 0) + 1;
        if (player.chestProgress >= 3) {
          player.chestProgress = 0;
          player.pendingChests = (player.pendingChests || 0) + 1;
        }
      } else {
        player.winStreak = 0;
      }
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      const league = leagueForTrophies(player.trophies);
      return sendJson(res, 200, { ok: true, coinsEarned, gemsEarned, xpEarned, trophyDelta, trophies: player.trophies, league: league.title, profile: player });
    }

    if (req.method === "POST" && pathname === "/api/battle/matsya") {
      const body = await readJsonBody(req);
      const score = Math.max(0, Math.min(25000, parseInt(body.score || 0, 10) || 0));
      const coinsEarned = Math.min(450, Math.max(25, Math.floor(score / 4)));
      const xpEarned = Math.min(300, Math.max(20, Math.floor(score / 5)));
      player.coins += coinsEarned;
      player.xp += xpEarned;
      player.yoddhaRank = computeRankFromXp(player.xp);
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, { ok: true, coinsEarned, xpEarned, profile: player });
    }

    if (req.method === "POST" && pathname === "/api/chest/buy-swarna") {
      const body = await readJsonBody(req);
      const gemCost = Math.max(1, Math.min(100, parseInt(body.gemCost || 12, 10) || 12));
      if (player.gems < gemCost) {
        return sendJson(res, 400, { ok: false, error: "Not enough Gems", profile: player });
      }
      player.gems -= gemCost;
      player.coins += 220;
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, { ok: true, profile: player });
    }

    // 6. Buy Astra Charge (qty = 1 or 3)
    if (req.method === "POST" && pathname === "/api/shop/buy-astra") {
      const body = await readJsonBody(req);
      const astraId = String(body.astraId || "");
      const qty = Number(body.qty) === 3 ? 3 : 1;
      const spec = ASTRA_MAP[astraId];
      if (!spec) return sendJson(res, 404, { ok: false, error: "Unknown Astra" });

      if (player.highestUnlockedStage < spec.unlockLevel) {
        return sendJson(res, 403, {
          ok: false,
          error: `Unlocks at Campaign Level ${spec.unlockLevel}`
        });
      }

      const owned = Number(player.astraInventory[astraId] || 0);
      if (owned >= spec.maxCarry) {
        return sendJson(res, 400, {
          ok: false,
          error: `Max carry reached (${owned}/${spec.maxCarry})`
        });
      }

      const actualQty = Math.min(qty, spec.maxCarry - owned);
      const price = actualQty === 3 ? spec.bundle3Price : spec.coinPrice * actualQty;
      if (player.coins < price) {
        return sendJson(res, 400, {
          ok: false,
          error: `Need ${price} Swarna Mudras (have ${player.coins})`
        });
      }

      player.coins -= price;
      player.astraInventory[astraId] = owned + actualQty;
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);

      return sendJson(res, 200, {
        ok: true,
        bought: { astraId, qty: actualQty, cost: price, newStock: player.astraInventory[astraId] },
        profile: player
      });
    }

    // 7. Consume 1 Astra Charge on Fire (All 20 Tactical Arrows are UNLIMITED once unlocked; only Supreme Mahastras use charges)
    if (req.method === "POST" && pathname === "/api/battle/consume-astra") {
      const body = await readJsonBody(req);
      const astraId = String(body.astraId || "");
      const MAHASTRA_IDS = new Set(["yama", "narayana", "sudarshana", "pashupata", "brahma", "vaishnava", "brahmashirsha", "brahmanda"]);
      if (astraId === "normal" || !MAHASTRA_IDS.has(astraId)) {
        return sendJson(res, 200, { ok: true, astraId, remaining: -1, unlimited: true, profile: player });
      }
      const owned = Number(player.astraInventory[astraId] || 0);
      if (owned <= 0) {
        return sendJson(res, 400, { ok: false, error: `No ${astraId} charges left`, remaining: 0 });
      }
      player.astraInventory[astraId] = owned - 1;
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, {
        ok: true,
        astraId,
        remaining: player.astraInventory[astraId],
        profile: player
      });
    }

    // 8. Complete Campaign Stage (Server-authoritative payout)
    if (req.method === "POST" && pathname === "/api/campaign/complete") {
      const body = await readJsonBody(req);
      const stageNum = Math.floor(Number(body.stage || 1));
      const victory = Boolean(body.victory);
      const rawHp = Number(body.hpRatio);
      const hpRatio = Number.isFinite(rawHp) ? Math.max(0, Math.min(1, rawHp)) : 0;
      const levelSpec = LEVEL_MAP[stageNum];
      if (!levelSpec) return sendJson(res, 404, { ok: false, error: "Invalid campaign stage" });

      if (stageNum > player.highestUnlockedStage) {
        return sendJson(res, 403, { ok: false, error: "Stage is locked" });
      }

      let reward;
      const todayDay = Math.floor(Date.now() / 86400000);
      if (player.missionEpochDay !== todayDay) {
        player.missionEpochDay = todayDay;
        player.missionWins = 0;
        player.missionHeadshots = 0;
        player.missionAstras = 0;
        player.claimedMissions = [];
      }
      const safeHeadshots = Number.isFinite(Number(body.headshots)) ? Math.max(0, Math.min(25, Math.floor(Number(body.headshots)))) : 0;
      const safeAstras = Number.isFinite(Number(body.astrasInvoked)) ? Math.max(0, Math.min(50, Math.floor(Number(body.astrasInvoked)))) : 0;
      player.missionHeadshots = (player.missionHeadshots || 0) + safeHeadshots;
      player.missionAstras = (player.missionAstras || 0) + safeAstras;

      if (!victory) {
        player.winStreak = 0;
        const consolationCoins = Math.max(25, Math.round(levelSpec.replayCoins * 0.35));
        const consolationXp = Math.max(15, Math.round(levelSpec.xpReward * 0.25));
        player.coins += consolationCoins;
        player.xp += consolationXp;
        player.yoddhaRank = computeRankFromXp(player.xp);
        player.updatedAt = Date.now();
        await dbStore.savePlayer(player);
        reward = {
          stage: stageNum,
          victory: false,
          stars: 0,
          isFirstClear: false,
          coinsEarned: consolationCoins,
          streakBonusCoins: 0,
          gemsEarned: 0,
          xpEarned: consolationXp,
          bonusAstraId: null,
          bonusAstraQty: 0,
          nextStageUnlocked: false,
          chestAwarded: false
        };
      } else {
        const stars = hpRatio >= 0.65 ? 3 : hpRatio >= 0.30 ? 2 : 1;
        const prevStars = Number(player.stageStars[String(stageNum)] || 0);
        const isFirstClear = prevStars === 0;
        player.winStreak = (player.winStreak || 0) + 1;
        player.bestWinStreak = Math.max(player.bestWinStreak || 0, player.winStreak);
        player.missionWins = (player.missionWins || 0) + 1;

        const baseCoins = isFirstClear ? levelSpec.firstClearCoins : levelSpec.replayCoins;
        const streakPct = player.winStreak >= 5 ? 0.50 : player.winStreak >= 3 ? 0.30 : player.winStreak >= 2 ? 0.15 : 0;
        const streakBonusCoins = Math.round(baseCoins * streakPct);
        const coinsEarned = baseCoins + streakBonusCoins;
        const gemsEarned = isFirstClear ? levelSpec.firstClearGems : (stars === 3 && prevStars < 3 ? 2 : 0);
        const xpEarned = isFirstClear ? levelSpec.xpReward : Math.round(levelSpec.xpReward * 0.45);

        let chestAwarded = false;
        player.chestProgress = (player.chestProgress || 0) + 1;
        if (player.chestProgress >= 3 || (isFirstClear && levelSpec.isBoss)) {
          if (player.chestProgress >= 3) player.chestProgress = 0;
          player.pendingChests = (player.pendingChests || 0) + 1;
          player.lastChestTier = (player.winStreak >= 5 || levelSpec.isBoss) ? "SWARNA" : "BRONZE";
          chestAwarded = true;
        }

        player.coins += coinsEarned;
        player.gems += gemsEarned;
        player.xp += xpEarned;
        player.yoddhaRank = computeRankFromXp(player.xp);
        player.stageStars[String(stageNum)] = Math.max(prevStars, stars);

        let bonusAstraId = null;
        let bonusAstraQty = 0;
        if (isFirstClear && levelSpec.bonusAstraId) {
          const shopSpec = ASTRA_MAP[levelSpec.bonusAstraId];
          const cur = Number(player.astraInventory[levelSpec.bonusAstraId] || 0);
          const cap = shopSpec ? shopSpec.maxCarry : 8;
          const next = Math.min(cap, cur + levelSpec.bonusAstraQty);
          player.astraInventory[levelSpec.bonusAstraId] = next;
          bonusAstraId = levelSpec.bonusAstraId;
          bonusAstraQty = levelSpec.bonusAstraQty;
        }

        let nextStageUnlocked = false;
        if (stageNum === player.highestUnlockedStage && stageNum < catalog.CAMPAIGN_LEVELS.length) {
          player.highestUnlockedStage = stageNum + 1;
          nextStageUnlocked = true;
        }
        player.updatedAt = Date.now();
        await dbStore.savePlayer(player);

        reward = {
          stage: stageNum,
          victory: true,
          stars,
          isFirstClear,
          coinsEarned,
          streakBonusCoins,
          gemsEarned,
          xpEarned,
          bonusAstraId,
          bonusAstraQty,
          nextStageUnlocked,
          chestAwarded
        };
      }

      return sendJson(res, 200, { ok: true, reward, profile: player });
    }

    // 9. Unlock Hero
    if (req.method === "POST" && pathname === "/api/shop/unlock-hero") {
      const body = await readJsonBody(req);
      const heroId = String(body.heroId || "");
      const spec = HERO_MAP[heroId];
      if (!spec) return sendJson(res, 404, { ok: false, error: "Unknown Hero" });
      if (player.unlockedHeroes.includes(heroId)) {
        return sendJson(res, 200, { ok: true, alreadyUnlocked: true, profile: player });
      }
      const useGems = Boolean(body.useGems);
      if (useGems) {
        if (player.gems < spec.gemPrice) {
          return sendJson(res, 400, { ok: false, error: `Need ${spec.gemPrice} Divya Ratna` });
        }
        player.gems -= spec.gemPrice;
      } else {
        if (player.coins < spec.coinPrice) {
          return sendJson(res, 400, { ok: false, error: `Need ${spec.coinPrice} Swarna Mudras` });
        }
        player.coins -= spec.coinPrice;
      }
      player.unlockedHeroes.push(heroId);
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, { ok: true, heroId, profile: player });
    }

    // 10. Permanent Yoddha Upgrade
    if (req.method === "POST" && pathname === "/api/shop/upgrade") {
      const body = await readJsonBody(req);
      const upgradeId = String(body.upgradeId || "");
      const spec = UPGRADE_MAP[upgradeId];
      if (!spec) return sendJson(res, 404, { ok: false, error: "Unknown Upgrade" });
      const curLv = Number(player.upgrades[upgradeId] || 0);
      if (curLv >= spec.maxLevel) {
        return sendJson(res, 400, { ok: false, error: "Already at max level" });
      }
      const cost = spec.baseCost + curLv * spec.stepCost;
      if (player.coins < cost) {
        return sendJson(res, 400, { ok: false, error: `Need ${cost} Swarna Mudras` });
      }
      player.coins -= cost;
      player.upgrades[upgradeId] = curLv + 1;
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, { ok: true, upgradeId, newLevel: curLv + 1, cost, profile: player });
    }

    // 11. Daily Sankalp Claim
    if (req.method === "POST" && pathname === "/api/daily/claim") {
      const todayEpochDay = Math.floor(Date.now() / 86400000);
      if (player.lastDailyClaimEpochDay === todayEpochDay) {
        return sendJson(res, 400, { ok: false, error: "Daily Sankalp already claimed today" });
      }
      const nextStreak =
        player.lastDailyClaimEpochDay === todayEpochDay - 1
          ? (player.dailyStreak % 7) + 1
          : 1;
      const reward = catalog.DAILY_REWARDS[nextStreak - 1];
      player.dailyStreak = nextStreak;
      player.lastDailyClaimEpochDay = todayEpochDay;
      player.coins += reward.coins;
      player.gems += reward.gems;
      if (reward.astraId) {
        const cur = Number(player.astraInventory[reward.astraId] || 0);
        const cap = (ASTRA_MAP[reward.astraId] || {}).maxCarry || 8;
        player.astraInventory[reward.astraId] = Math.min(cap, cur + reward.qty);
      }
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, { ok: true, dailyReward: reward, profile: player });
    }

    // 12. Open Divya Peti (Mystery Chest)
    if (req.method === "POST" && pathname === "/api/chest/open") {
      if ((player.pendingChests || 0) <= 0) {
        return sendJson(res, 400, { ok: false, error: "No Divya Peti available to open" });
      }
      const isSwarna = player.lastChestTier === "SWARNA";
      player.pendingChests -= 1;
      const coins = isSwarna ? (220 + Math.floor(Math.random() * 120)) : (130 + Math.floor(Math.random() * 75));
      const gems = isSwarna ? (5 + Math.floor(Math.random() * 4)) : (2 + Math.floor(Math.random() * 3));
      const pool = catalog.ASTRA_SHOP.filter((a) => a.unlockLevel <= Math.min(24, player.highestUnlockedStage + 2));
      const pick = pool[Math.floor(Math.random() * pool.length)] || catalog.ASTRA_SHOP[1];
      const qty = isSwarna && pick.maxCarry >= 2 ? 2 : 1;
      const curStock = Number(player.astraInventory[pick.id] || 0);
      player.astraInventory[pick.id] = Math.min(pick.maxCarry, curStock + qty);
      player.coins += coins;
      player.gems += gems;
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, {
        ok: true,
        chest: { tier: isSwarna ? "SWARNA" : "BRONZE", coins, gems, astraId: pick.id, astraName: pick.name, qty },
        profile: player
      });
    }

    // 13. Claim Daily Mission Reward
    if (req.method === "POST" && pathname === "/api/missions/claim") {
      const body = await readJsonBody(req);
      const missionId = String(body.missionId || "");
      const todayDay = Math.floor(Date.now() / 86400000);
      if (player.missionEpochDay !== todayDay) {
        player.missionEpochDay = todayDay;
        player.missionWins = 0;
        player.missionHeadshots = 0;
        player.missionAstras = 0;
        player.claimedMissions = [];
      }
      const missions = {
        win_2: { need: 2, have: player.missionWins || 0, coins: 150, gems: 0 },
        headshot_3: { need: 3, have: player.missionHeadshots || 0, coins: 120, gems: 0 },
        astra_3: { need: 3, have: player.missionAstras || 0, coins: 0, gems: 4 }
      };
      const m = missions[missionId];
      if (!m) return sendJson(res, 404, { ok: false, error: "Unknown mission" });
      player.claimedMissions = player.claimedMissions || [];
      if (player.claimedMissions.includes(missionId)) {
        return sendJson(res, 400, { ok: false, error: "Mission already claimed today" });
      }
      if (m.have < m.need) {
        return sendJson(res, 400, { ok: false, error: "Mission not yet completed" });
      }
      player.claimedMissions.push(missionId);
      player.coins += m.coins;
      player.gems += m.gems;
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, { ok: true, missionId, coins: m.coins, gems: m.gems, profile: player });
    }

    // 14. Buy Guru Drona's Daily 40% OFF Deal
    if (req.method === "POST" && pathname === "/api/shop/buy-daily-deal") {
      const todayDay = Math.floor(Date.now() / 86400000);
      if (player.dailyDealEpochDay === todayDay) {
        return sendJson(res, 400, { ok: false, error: "Daily Deal already claimed today" });
      }
      const eligible = catalog.ASTRA_SHOP.filter((a) => a.unlockLevel <= Math.min(24, player.highestUnlockedStage + 2));
      const spec = eligible[todayDay % eligible.length] || catalog.ASTRA_SHOP[1];
      const owned = Number(player.astraInventory[spec.id] || 0);
      if (owned >= spec.maxCarry) {
        return sendJson(res, 400, { ok: false, error: `Max carry reached for ${spec.name}` });
      }
      const dealPrice = Math.max(50, Math.round(spec.coinPrice * 0.60));
      if (player.coins < dealPrice) {
        return sendJson(res, 400, { ok: false, error: `Need ${dealPrice} Coins` });
      }
      player.coins -= dealPrice;
      player.astraInventory[spec.id] = owned + 1;
      player.dailyDealEpochDay = todayDay;
      player.updatedAt = Date.now();
      await dbStore.savePlayer(player);
      return sendJson(res, 200, { ok: true, astraId: spec.id, price: dealPrice, profile: player });
    }

    // 15. Google AdMob Rewarded Ad Credit (Atomic row-locked — Gameplay Points Only)
    if (req.method === "POST" && pathname === "/api/ads/reward") {
      const body = await readJsonBody(req);
      const placement = String(body.placement || "post_match_bonus").trim().toLowerCase();
      const outcome = await dbStore.mutatePlayer(player.playerId, (locked) => {
        normalizePlayer(locked);
        const todayDay = Math.floor(Date.now() / 86400000);
        const now = Date.now();
        if (locked.adRewardEpochDay !== todayDay) {
          locked.adRewardEpochDay = todayDay;
          locked.adRewardsToday = 0;
        }
        if (locked.adRewardsToday >= 15) {
          return { save: false, result: { status: 429, body: { ok: false, error: "Daily ad reward limit reached (15/day)", profile: locked } } };
        }
        const cooldownMs = placement === "campaign_revive" ? 15000 : 25000;
        if (locked.lastAdRewardAt && (now - locked.lastAdRewardAt) < cooldownMs) {
          return { save: false, result: { status: 429, body: { ok: false, error: "Please wait before claiming another ad reward", profile: locked } } };
        }
        const rawBase = Math.floor(Number(body.baseCoins) || 0);
        let coinsEarned = 100;
        let gemsEarned = 0;
        let reviveGranted = false;
        if (placement === "bonus_gems") {
          coinsEarned = 0;
          gemsEarned = 2;
        } else if (placement === "double_match_coins") {
          coinsEarned = Math.max(100, Math.min(300, rawBase || 100));
        } else if (placement === "campaign_revive") {
          coinsEarned = 0;
          reviveGranted = true;
        } else if (placement === "upgrade_shortfall") {
          coinsEarned = 100;
        }
        locked.coins += coinsEarned;
        locked.gems += gemsEarned;
        locked.adRewardsToday += 1;
        locked.lastAdRewardAt = now;
        return {
          save: true,
          result: {
            status: 200,
            body: {
              ok: true,
              placement,
              coinsEarned,
              gemsEarned,
              reviveGranted,
              remainingToday: Math.max(0, 15 - locked.adRewardsToday),
              profile: locked
            }
          }
        };
      });
      if (!outcome) return sendJson(res, 404, { ok: false, error: "Player not found" });
      return sendJson(res, outcome.status, outcome.body);
    }

    // 16. Complete Gurukul Onboarding Trial (One-Time +150 Swarna Mudras, Atomic Row-Locked)
    if (req.method === "POST" && pathname === "/api/tutorial/complete") {
      const outcome = await dbStore.mutatePlayer(player.playerId, (locked) => {
        normalizePlayer(locked);
        if (locked.tutorialCompleted) {
          return {
            save: false,
            result: { status: 200, body: { ok: true, alreadyCompleted: true, coinsEarned: 0, profile: locked } }
          };
        }
        locked.tutorialCompleted = true;
        locked.coins += 150;
        return {
          save: true,
          result: { status: 200, body: { ok: true, alreadyCompleted: false, coinsEarned: 150, profile: locked } }
        };
      });
      if (!outcome) return sendJson(res, 404, { ok: false, error: "Player not found" });
      return sendJson(res, outcome.status, outcome.body);
    }

    // 17. Per-Arrow Level 1 -> Level 5 Upgrade (Gameplay Coins Only, Atomic Row-Locked)
    if (req.method === "POST" && pathname === "/api/shop/upgrade-astra") {
      const body = await readJsonBody(req);
      const astraId = String(body.astraId || "").trim();
      const spec = Object.prototype.hasOwnProperty.call(ASTRA_MAP, astraId) ? ASTRA_MAP[astraId] : null;
      if (!spec) return sendJson(res, 404, { ok: false, error: "Unknown Astra" });
      const ASTRA_UPGRADE_COSTS = [150, 400, 900, 1800]; // Lv1->2, Lv2->3, Lv3->4, Lv4->5

      const outcome = await dbStore.mutatePlayer(player.playerId, (locked) => {
        normalizePlayer(locked);
        const unlocked = locked.highestUnlockedStage >= spec.unlockLevel || Number(locked.astraInventory[astraId] || 0) > 0;
        if (!unlocked) {
          return { save: false, result: { status: 403, body: { ok: false, error: `Unlocks at Stage ${spec.unlockLevel}` } } };
        }
        const curLv = Math.max(1, Math.min(5, Number(locked.astraLevels[astraId] || 1)));
        if (curLv >= 5) {
          return { save: false, result: { status: 400, body: { ok: false, error: `${spec.name} is already at Lv 5 Divya Mastery` } } };
        }
        const cost = ASTRA_UPGRADE_COSTS[curLv - 1];
        if (locked.coins < cost) {
          return { save: false, result: { status: 400, body: { ok: false, error: `Need ${cost} Swarna Mudras (have ${locked.coins})` } } };
        }
        locked.coins -= cost;
        locked.astraLevels[astraId] = curLv + 1;
        return {
          save: true,
          result: {
            status: 200,
            body: {
              ok: true,
              astraId,
              newLevel: curLv + 1,
              cost,
              isDivyaMastery: curLv + 1 >= 5,
              profile: locked
            }
          }
        };
      });
      if (!outcome) return sendJson(res, 404, { ok: false, error: "Player not found" });
      return sendJson(res, outcome.status, outcome.body);
    }

    return sendJson(res, 404, { ok: false, error: `Not found: ${req.method} ${pathname}` });
  } catch (err) {
    const status = err && Number.isInteger(err.status) ? err.status : 500;
    if (status >= 500) console.error("[API ERROR]", err);
    return sendJson(res, status, { ok: false, error: err.message || "Internal server error" });
  }
});

// --- Unified WebSocket P2P Duel Relay (/ws) ---
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 32 * 1024 });

wss.on("connection", (ws, req) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const wsMode = (urlObj.searchParams.get("mode") || "").toLowerCase();
  const reqLevel = Math.max(1, Math.min(99, parseInt(urlObj.searchParams.get("level") || "1", 10) || 1));

  if (wsMode === "matchmake") {
    ws.isAlive = true;
    ws.inMatchmake = true;
    ws.roomCode = "";
    ws.role = "";
    ws.on("pong", () => { ws.isAlive = true; });
    ws.on("error", () => {});

    const reqTrophies = Math.max(0, Math.min(50000, parseInt(urlObj.searchParams.get("trophies") || "0", 10) || 0));
    const entry = { ws, state: "SEARCHING", level: reqLevel, trophies: reqTrophies, heroId: "arjuna", customHero: null, battleDeck: null, proto: 2, joinedAt: Date.now(), ready: false, notifiedBand2: false };
    matchmakingQueue.push(entry);
    try {
      ws.send(JSON.stringify({
        type: "matchmake_queued",
        level: reqLevel,
        band: 1,
        queueSize: matchmakingQueue.length
      }));
    } catch (_) {}

    ws.on("message", (raw) => {
      const text = raw.toString();
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (msg.type === "ping") {
        if (ws.readyState === 1) ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
        return;
      }
      if (ws.inMatchmake) {
        if (msg.type === "hello") {
          if (msg.heroId) entry.heroId = msg.heroId;
          if (msg.customHero && typeof msg.customHero === "object") entry.customHero = msg.customHero;
          if (Array.isArray(msg.battleDeck)) entry.battleDeck = msg.battleDeck.filter((x) => typeof x === "string").slice(0, 5);
          if (Number.isFinite(Number(msg.proto))) entry.proto = Number(msg.proto);
          if (Number.isFinite(Number(msg.level))) entry.level = Math.max(1, Math.min(99, Number(msg.level)));
          if (Number.isFinite(Number(msg.trophies))) entry.trophies = Math.max(0, Math.min(50000, Number(msg.trophies)));
          entry.ready = true;
          tryMatchmakeQueue();
        }
        return;
      }
      // Already matched into a live P2P room: forward messages seamlessly!
      const r = p2pRooms.get(ws.roomCode);
      if (!r) return;
      if (msg.type === "match_start" || msg.type === "rematch") r.lastMatchEnd = null;
      else if (msg.type === "match_end" && ws.role === "host") r.lastMatchEnd = text;
      const peer = ws.role === "host" ? r.join : r.host;
      if (peer && peer.readyState === 1) peer.send(text);
    });

    ws.on("close", () => {
      const idx = matchmakingQueue.findIndex((e) => e.ws === ws);
      if (idx !== -1) matchmakingQueue.splice(idx, 1);
      if (ws.roomCode) {
        const r = p2pRooms.get(ws.roomCode);
        if (r && r[ws.role] === ws) {
          r[ws.role] = null;
          const peer = ws.role === "host" ? r.join : r.host;
          if (peer && peer.readyState === 1) {
            if (ws.role === "host" && r.lastMatchEnd) {
              try { peer.send(r.lastMatchEnd); } catch (_) {}
            }
            try { peer.send(JSON.stringify({ type: "disconnected", room: ws.roomCode })); } catch (_) {}
            try { peer.close(1000, "Peer left"); } catch (_) {}
          }
          if (!r.host && !r.join) p2pRooms.delete(ws.roomCode);
        }
      }
    });
    return;
  }

  const code = (urlObj.searchParams.get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").trim();
  const role = urlObj.searchParams.get("role") === "host" ? "host" : "join";

  if (code.length !== 5) {
    ws.close(1008, "Invalid 5-char room code");
    return;
  }

  let room = p2pRooms.get(code);
  if (!room) {
    room = { host: null, join: null, hostHero: "arjuna", joinHero: "karna", hostCustom: null, joinCustom: null, hostDeck: null, joinDeck: null, hostProto: 1, joinProto: 1, lastMatchEnd: null, createdAt: Date.now() };
    p2pRooms.set(code, room);
  }
  // Reject 3rd player trying to hijack an active 2-player room
  const otherRole = role === "host" ? "join" : "host";
  if (room[role] && room[role] !== ws && room[role].readyState === 1 && room[otherRole] && room[otherRole].readyState === 1) {
    try { ws.send(JSON.stringify({ type: "error", error: "Room is already full" })); } catch (_) {}
    ws.close(1008, "Room full");
    return;
  }
  if (room[role] && room[role] !== ws && room[role].readyState === 1) {
    try { room[role].close(1000, "Replaced by newer connection"); } catch (_) {}
  }
  room[role] = ws;
  ws.roomCode = code;
  ws.role = role;
  ws.isAlive = true;

  ws.on("pong", () => { ws.isAlive = true; });
  ws.on("error", () => {});

  ws.on("message", (raw) => {
    const text = raw.toString();
    let msg;
    try { msg = JSON.parse(text); } catch { return; }

    if (msg.type === "ping") {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
      return;
    }

    if (msg.type === "hello") {
      if (role === "host") {
        if (msg.heroId) room.hostHero = msg.heroId;
        if (msg.customHero && typeof msg.customHero === "object") room.hostCustom = msg.customHero;
        if (Array.isArray(msg.battleDeck)) room.hostDeck = msg.battleDeck.filter((x) => typeof x === "string").slice(0, 5);
        if (Number.isFinite(Number(msg.proto))) room.hostProto = Number(msg.proto);
      }
      if (role === "join") {
        if (msg.heroId) room.joinHero = msg.heroId;
        if (msg.customHero && typeof msg.customHero === "object") room.joinCustom = msg.customHero;
        if (Array.isArray(msg.battleDeck)) room.joinDeck = msg.battleDeck.filter((x) => typeof x === "string").slice(0, 5);
        if (Number.isFinite(Number(msg.proto))) room.joinProto = Number(msg.proto);
      }

      if (room.host && room.join && room.host.readyState === 1 && room.join.readyState === 1) {
        const hostPayload = { type: "matched", room: code, heroId: room.joinHero, proto: room.joinProto };
        if (room.joinCustom) hostPayload.customHero = room.joinCustom;
        if (room.joinDeck) hostPayload.battleDeck = room.joinDeck;
        const joinPayload = { type: "matched", room: code, heroId: room.hostHero, proto: room.hostProto };
        if (room.hostCustom) joinPayload.customHero = room.hostCustom;
        if (room.hostDeck) joinPayload.battleDeck = room.hostDeck;
        room.host.send(JSON.stringify(hostPayload));
        room.join.send(JSON.stringify(joinPayload));
      }
      return;
    }

    if (msg.type === "match_start" || msg.type === "rematch") {
      room.lastMatchEnd = null;
    } else if (msg.type === "match_end" && role === "host") {
      room.lastMatchEnd = text;
    }

    const peer = role === "host" ? room.join : room.host;
    if (peer && peer.readyState === 1) {
      peer.send(text);
    }
  });

  ws.on("close", () => {
    const r = p2pRooms.get(code);
    if (!r) return;
    // Ignore close events from replaced/stale sockets so we never disconnect an active rival
    if (r[role] !== ws) return;
    r[role] = null;
    const peer = role === "host" ? r.join : r.host;
    if (peer && peer.readyState === 1) {
      if (role === "host" && r.lastMatchEnd) {
        try { peer.send(r.lastMatchEnd); } catch (_) {}
      }
      try { peer.send(JSON.stringify({ type: "disconnected", room: code })); } catch (_) {}
      try { peer.close(1000, "Peer left"); } catch (_) {}
    }
    if (!r.host && !r.join) p2pRooms.delete(code);
  });
});

// Keep Render WebSocket connections alive & clean up dead sockets
const wsHeartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    try { ws.ping(); } catch (_) {}
  });
  const now = Date.now();
  for (const [code, r] of p2pRooms.entries()) {
    const hostLive = r.host && r.host.readyState === 1;
    const joinLive = r.join && r.join.readyState === 1;
    if ((!hostLive && !joinLive) || (now - r.createdAt > 1800000 && (!hostLive || !joinLive))) {
      p2pRooms.delete(code);
    }
  }
}, 25000);

const mmSweep = setInterval(() => {
  if (matchmakingQueue.length >= 1) tryMatchmakeQueue();
}, 1000);

wss.on("close", () => { clearInterval(wsHeartbeat); clearInterval(mmSweep); });

async function startServer() {
  const storageMode = await dbStore.initDb();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[Kurukshetra API + P2P Relay] Running on http://0.0.0.0:${PORT} (WebSocket at /ws | Storage: ${storageMode} | Monetization: ${MONETIZATION_MODE})`);
    console.log(`[Kurukshetra API] Campaign Stages: ${catalog.CAMPAIGN_LEVELS.length} | Shop Astras: ${catalog.ASTRA_SHOP.length}`);
  });
}

startServer().catch((err) => {
  console.error("[Kurukshetra API] Fatal startup error:", err);
  process.exit(1);
});

async function gracefulShutdown(signal) {
  console.log(`[Kurukshetra API] Received ${signal}, closing DB and shutting down...`);
  clearInterval(wsHeartbeat);
  clearInterval(mmSweep);
  await dbStore.closeDb();
  wss.close(() => {
    server.close(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
