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
const { WebSocketServer } = require("ws");

// --- Active P2P Duel Rooms (5-char room code -> { host, join, hostHero, joinHero, createdAt }) ---
const p2pRooms = new Map();

const PORT = Number(process.env.PORT || 41980);
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

const ASTRA_MAP = Object.fromEntries(catalog.ASTRA_SHOP.map((a) => [a.id, a]));
const LEVEL_MAP = Object.fromEntries(catalog.CAMPAIGN_LEVELS.map((l) => [l.level, l]));
const HERO_MAP = Object.fromEntries(catalog.HERO_SHOP.map((h) => [h.id, h]));
const UPGRADE_MAP = Object.fromEntries(catalog.UPGRADE_SHOP.map((u) => [u.id, u]));

// --- Atomic JSON Persistence ---
function loadDb() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, "utf8");
      const parsed = JSON.parse(raw);
      return {
        players: parsed.players || {},
        tokens: parsed.tokens || {}
      };
    }
  } catch (err) {
    console.error("[DB] Failed to load db.json, starting fresh:", err.message);
  }
  return { players: {}, tokens: {} };
}

let db = loadDb();

function saveDb() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
    fs.renameSync(tmp, DB_FILE);
  } catch (err) {
    console.error("[DB] Save error:", err.message);
  }
}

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
    dailyStreak: 0,
    lastDailyClaimEpochDay: -1,
    winStreak: 0,
    bestWinStreak: 0,
    chestProgress: 0,
    pendingChests: 0,
    lastChestTier: "BRONZE",
    dailyDealEpochDay: -1,
    missionEpochDay: -1,
    missionWins: 0,
    missionHeadshots: 0,
    missionAstras: 0,
    claimedMissions: [],
    updatedAt: Date.now()
  };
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

function authenticate(req) {
  const auth = req.headers["authorization"] || "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    const playerId = db.tokens[token];
    if (playerId && db.players[playerId]) return db.players[playerId];
  }
  const deviceId = req.headers["x-device-id"];
  if (deviceId && db.players[deviceId]) return db.players[deviceId];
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
    // 1. Health Check (Render.com healthCheckPath + P2P live telemetry)
    if (req.method === "GET" && (pathname === "/health" || pathname === "/")) {
      let connectedPeers = 0;
      for (const r of p2pRooms.values()) {
        if (r.host && r.host.readyState === 1) connectedPeers++;
        if (r.join && r.join.readyState === 1) connectedPeers++;
      }
      return sendJson(res, 200, {
        ok: true,
        service: "kurukshetra-astra-duel-backend",
        version: "2.0.0",
        wsPath: "/ws",
        activeRooms: p2pRooms.size,
        connectedPeers,
        players: Object.keys(db.players).length,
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

      let player = db.players[deviceId];
      let isNew = false;
      if (!player) {
        player = createDefaultPlayer(deviceId, playerName);
        db.players[deviceId] = player;
        isNew = true;
      } else if (body.playerName && body.playerName.trim()) {
        player.playerName = body.playerName.trim().slice(0, 24);
      }

      // Keep at most 2 prior tokens per deviceId so db.json never grows unbounded
      const existingTokens = Object.entries(db.tokens)
        .filter(([, pid]) => pid === deviceId)
        .map(([tok]) => tok);
      while (existingTokens.length >= 3) {
        delete db.tokens[existingTokens.shift()];
      }
      const token = crypto.randomBytes(20).toString("hex");
      db.tokens[token] = deviceId;
      saveDb();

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

    // 4. Leaderboard
    if (req.method === "GET" && pathname === "/api/leaderboard") {
      const rows = Object.values(db.players)
        .map((p) => {
          const totalStars = Object.values(p.stageStars || {}).reduce((a, b) => a + Number(b || 0), 0);
          return {
            playerId: p.playerId,
            playerName: p.playerName,
            yoddhaRank: p.yoddhaRank,
            highestUnlockedStage: p.highestUnlockedStage,
            totalStars,
            coins: p.coins
          };
        })
        .sort((a, b) => b.totalStars - a.totalStars || b.highestUnlockedStage - a.highestUnlockedStage || b.coins - a.coins)
        .slice(0, 20);
      return sendJson(res, 200, { ok: true, leaderboard: rows });
    }

    // --- Authenticated Endpoints ---
    const player = authenticate(req);
    if (!player) {
      return sendJson(res, 401, { ok: false, error: "Unauthorized. Call POST /api/auth/guest first." });
    }

    // 5. Player Profile
    if (req.method === "GET" && pathname === "/api/player/profile") {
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
      saveDb();

      return sendJson(res, 200, {
        ok: true,
        bought: { astraId, qty: actualQty, cost: price, newStock: player.astraInventory[astraId] },
        profile: player
      });
    }

    // 7. Consume 1 Astra Charge on Fire
    if (req.method === "POST" && pathname === "/api/battle/consume-astra") {
      const body = await readJsonBody(req);
      const astraId = String(body.astraId || "");
      if (astraId === "normal") {
        return sendJson(res, 200, { ok: true, remaining: -1, profile: player });
      }
      const owned = Number(player.astraInventory[astraId] || 0);
      if (owned <= 0) {
        return sendJson(res, 400, { ok: false, error: `No ${astraId} charges left`, remaining: 0 });
      }
      player.astraInventory[astraId] = owned - 1;
      player.updatedAt = Date.now();
      saveDb();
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
        saveDb();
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
        saveDb();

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
      saveDb();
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
      saveDb();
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
      saveDb();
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
      saveDb();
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
      saveDb();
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
      saveDb();
      return sendJson(res, 200, { ok: true, astraId: spec.id, price: dealPrice, profile: player });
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
  const code = (urlObj.searchParams.get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").trim();
  const role = urlObj.searchParams.get("role") === "host" ? "host" : "join";

  if (code.length !== 5) {
    ws.close(1008, "Invalid 5-char room code");
    return;
  }

  let room = p2pRooms.get(code);
  if (!room) {
    room = { host: null, join: null, hostHero: "arjuna", joinHero: "karna", hostCustom: null, joinCustom: null, hostProto: 1, joinProto: 1, lastMatchEnd: null, createdAt: Date.now() };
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
        if (Number.isFinite(Number(msg.proto))) room.hostProto = Number(msg.proto);
      }
      if (role === "join") {
        if (msg.heroId) room.joinHero = msg.heroId;
        if (msg.customHero && typeof msg.customHero === "object") room.joinCustom = msg.customHero;
        if (Number.isFinite(Number(msg.proto))) room.joinProto = Number(msg.proto);
      }

      if (room.host && room.join && room.host.readyState === 1 && room.join.readyState === 1) {
        const hostPayload = { type: "matched", room: code, heroId: room.joinHero, proto: room.joinProto };
        if (room.joinCustom) hostPayload.customHero = room.joinCustom;
        const joinPayload = { type: "matched", room: code, heroId: room.hostHero, proto: room.hostProto };
        if (room.hostCustom) joinPayload.customHero = room.hostCustom;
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

wss.on("close", () => clearInterval(wsHeartbeat));

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[Kurukshetra API + P2P Relay] Running on http://0.0.0.0:${PORT} (WebSocket at /ws)`);
  console.log(`[Kurukshetra API] Campaign Stages: ${catalog.CAMPAIGN_LEVELS.length} | Shop Astras: ${catalog.ASTRA_SHOP.length}`);
});

function gracefulShutdown(signal) {
  console.log(`[Kurukshetra API] Received ${signal}, flushing DB and shutting down...`);
  clearInterval(wsHeartbeat);
  saveDb();
  wss.close(() => {
    server.close(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
