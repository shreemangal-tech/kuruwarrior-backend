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
const security = require("./security");
const admobSsv = require("./admob-ssv");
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
      if (p2pRooms.size >= MAX_P2P_ROOMS) break;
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
      issueRoomSession(a.ws, room, "host");
      issueRoomSession(b.ws, room, "join");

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
  latestVersionCode: Math.max(1, Number(process.env.LATEST_VERSION_CODE || 496)),
  latestVersionName: String(process.env.LATEST_VERSION_NAME || "4.8.3").trim(),
  playStoreUrl: String(
    process.env.PLAY_STORE_URL || "https://play.google.com/store/apps/details?id=com.shreemangal.kuruwarriors"
  ).trim(),
  changelog: String(
    process.env.UPDATE_CHANGELOG || "V48.0: 5-Campaign 250-Stage Mahabharata Saga (C1 Bhishma 30, C2 Drona 35, C3 Karna 40, C4 Shalya 45, C5 Shatayuddha 100 Mahastra Trials), Cinematic EN/HI Story Dialogues & Mahastra Bestowals, Visible Main-Screen Yoddha Level & Armory Polish."
  ).trim(),
  maintenanceMode: String(process.env.MAINTENANCE_MODE || "false").toLowerCase() === "true",
  maintenanceMessage: String(
    process.env.MAINTENANCE_MESSAGE || "Kurukshetra servers are undergoing brief maintenance. Please check back shortly."
  ).trim()
};

const CORS_ORIGIN = String(process.env.CORS_ORIGIN || "*").trim() || "*";
const TRUST_PROXY = String(process.env.TRUST_PROXY || "true").toLowerCase() !== "false";
const MAX_P2P_ROOMS = Math.max(100, Number(process.env.MAX_P2P_ROOMS || 2000));
const MAX_MATCHMAKE_QUEUE = Math.max(100, Number(process.env.MAX_MATCHMAKE_QUEUE || 1000));
const MAX_WS_PER_IP = Math.max(4, Number(process.env.MAX_WS_PER_IP || 12));
const wsIpCounts = new Map();

function getClientIp(req) {
  if (TRUST_PROXY && req.headers["x-forwarded-for"]) {
    const parts = String(req.headers["x-forwarded-for"]).split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return String(req.socket?.remoteAddress || "unknown").trim();
}

function parseRequestUrl(req) {
  try {
    return new URL(req.url || "/", "http://localhost");
  } catch (_) {
    return null;
  }
}

function safeWsSend(ws, payload) {
  if (!ws || ws.readyState !== 1) return false;
  try {
    ws.send(typeof payload === "string" ? payload : JSON.stringify(payload));
    return true;
  } catch (_) {
    return false;
  }
}

function sanitizeCustomHeroPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  try {
    const encoded = JSON.stringify(raw);
    if (Buffer.byteLength(encoded, "utf8") > 4096) return null;
    return JSON.parse(encoded);
  } catch (_) {
    return null;
  }
}

// --- Lightweight Per-IP Sliding-Window Rate Limiter (180 req/min per IP on /api/*) ---
const rateBuckets = new Map();
function checkRateLimit(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  if (rateBuckets.size > 5000) {
    for (const [k, b] of rateBuckets.entries()) {
      if (now - b.windowStart >= 60000) rateBuckets.delete(k);
    }
    if (rateBuckets.size > 8000) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey !== undefined) rateBuckets.delete(oldestKey);
    }
  }
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.windowStart >= 60000) {
    bucket = { windowStart: now, count: 1 };
    rateBuckets.set(ip, bucket);
    return true;
  }
  bucket.count += 1;
  return bucket.count <= 180;
}

const STARTER_ASTRA_IDS = new Set(["agni", "varuna", "vayu", "parvata", "naga"]);
const ASTRA_MAP = Object.fromEntries(catalog.ASTRA_SHOP.map((a) => [a.id, a]));
const BOW_MAP = Object.fromEntries(catalog.CUSTOM_GEAR_BOWS.map((b) => [b.id, b]));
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
    battleDeckAstraIds: ["agni", "varuna", "vayu", "parvata", "naga"],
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
    updatedAt: Date.now()
  };
}

function normalizePlayer(p) {
  if (!p || typeof p !== "object") return p;
  const maxStage = catalog.CAMPAIGN_LEVELS.length;
  if (!p.stageStars || typeof p.stageStars !== "object") p.stageStars = {};
  if (!p.astraInventory || typeof p.astraInventory !== "object") p.astraInventory = { ...catalog.STARTER_INVENTORY };
  if (!Array.isArray(p.unlockedHeroes) || p.unlockedHeroes.length === 0) p.unlockedHeroes = ["arjuna"];
  if (!p.upgrades || typeof p.upgrades !== "object") p.upgrades = { bow_power: 0, ratha_armor: 0, tapas_regen: 0 };
  if (!Array.isArray(p.ownedCustomGear)) p.ownedCustomGear = [];
  if (!Array.isArray(p.battleDeckAstraIds) || p.battleDeckAstraIds.length === 0) {
    p.battleDeckAstraIds = ["agni", "varuna", "vayu", "parvata", "naga"];
  }
  if (!Array.isArray(p.claimedMissions)) p.claimedMissions = [];
  p.coins = Number.isFinite(Number(p.coins)) ? Math.max(0, Math.min(2147483647, Math.floor(Number(p.coins)))) : catalog.STARTER_COINS;
  p.gems = Number.isFinite(Number(p.gems)) ? Math.max(0, Math.min(2147483647, Math.floor(Number(p.gems)))) : catalog.STARTER_GEMS;
  p.xp = Number.isFinite(Number(p.xp)) ? Math.max(0, Math.min(2147483647, Math.floor(Number(p.xp)))) : 0;
  p.yoddhaRank = computeRankFromXp(p.xp);
  p.highestUnlockedStage = Number.isFinite(Number(p.highestUnlockedStage))
    ? Math.max(1, Math.min(maxStage, Math.floor(Number(p.highestUnlockedStage))))
    : 1;
  p.dailyStreak = Number.isFinite(Number(p.dailyStreak)) ? Math.max(0, Math.min(7, Math.floor(Number(p.dailyStreak)))) : 0;
  p.lastDailyClaimEpochDay = Number.isFinite(Number(p.lastDailyClaimEpochDay)) ? Math.floor(Number(p.lastDailyClaimEpochDay)) : -1;
  p.dailyDealEpochDay = Number.isFinite(Number(p.dailyDealEpochDay)) ? Math.floor(Number(p.dailyDealEpochDay)) : -1;
  p.pendingChests = Number.isFinite(Number(p.pendingChests)) ? Math.max(0, Math.floor(Number(p.pendingChests))) : 0;
  p.pendingSwarnaChests = Number.isFinite(Number(p.pendingSwarnaChests))
    ? Math.max(0, Math.min(p.pendingChests, Math.floor(Number(p.pendingSwarnaChests))))
    : 0;
  p.missionEpochDay = Number.isFinite(Number(p.missionEpochDay)) ? Math.floor(Number(p.missionEpochDay)) : -1;
  p.missionWins = Number.isFinite(Number(p.missionWins)) ? Math.max(0, Math.floor(Number(p.missionWins))) : 0;
  p.missionHeadshots = Number.isFinite(Number(p.missionHeadshots)) ? Math.max(0, Math.floor(Number(p.missionHeadshots))) : 0;
  p.missionAstras = Number.isFinite(Number(p.missionAstras)) ? Math.max(0, Math.floor(Number(p.missionAstras))) : 0;
  p.adRewardEpochDay = Number.isFinite(Number(p.adRewardEpochDay)) ? Math.floor(Number(p.adRewardEpochDay)) : -1;
  p.adRewardsToday = Number.isFinite(Number(p.adRewardsToday)) ? Math.max(0, Math.floor(Number(p.adRewardsToday))) : 0;
  p.gemAdRewardsToday = Number.isFinite(Number(p.gemAdRewardsToday)) ? Math.max(0, Math.floor(Number(p.gemAdRewardsToday))) : 0;
  p.lastCoinAdRewardAt = Number.isFinite(Number(p.lastCoinAdRewardAt))
    ? Math.max(0, Math.floor(Number(p.lastCoinAdRewardAt)))
    : (Number.isFinite(Number(p.lastAdRewardAt)) ? Math.max(0, Math.floor(Number(p.lastAdRewardAt))) : 0);
  p.tutorialCompleted = Boolean(p.tutorialCompleted);
  p.trophies = Number.isFinite(Number(p.trophies)) ? Math.max(0, Math.min(50000, Math.floor(Number(p.trophies)))) : 0;
  if (!p.astraLevels || typeof p.astraLevels !== "object") p.astraLevels = {};
  for (const [aid, lv] of Object.entries(p.astraLevels)) {
    const n = Number(lv);
    p.astraLevels[aid] = Number.isFinite(n) ? Math.max(1, Math.min(5, Math.floor(n))) : 1;
  }
  return p;
}

function isAstraUnlocked(player, spec) {
  const milestone = catalog.MAHASTRA_UNLOCK_STAGE[spec.id];
  if (milestone) return (player.stageStars[milestone] || 0) > 0 || player.highestUnlockedStage > milestone || (player.astraInventory[spec.id] || 0) > 0;
  return player.highestUnlockedStage >= spec.unlockLevel;
}

function computeRankFromXp(xp) {
  return Math.max(1, Math.floor(Math.sqrt(xp / 80)) + 1);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload, security.publicJson);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id"
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      totalBytes += buf.length;
      if (totalBytes > 256 * 1024) {
        settled = true;
        const err = new Error("Payload too large");
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8");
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
    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

async function authenticate(req) {
  const auth = req.headers["authorization"] || "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    const byTok = await dbStore.getPlayerByToken(token);
    if (byTok) return normalizePlayer(byTok);
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": CORS_ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id"
    });
    return res.end();
  }

  const urlObj = parseRequestUrl(req);
  if (!urlObj) return sendJson(res, 400, { ok: false, error: "Malformed request URL" });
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
      return sendJson(res, 200, { ok: true, activeRooms: p2pRooms.size });
    }

    // 2. Guest Auth / Device Login
    if (req.method === "POST" && pathname === "/api/auth/guest") {
      const body = await readJsonBody(req);
      const deviceId = String(body.deviceId || "").trim();
      if (!/^[A-Za-z0-9_-]{8,100}$/.test(deviceId) || !security.credentialHash(body.installationCredential)) {
        return sendJson(res, 400, { ok: false, error: "A valid installation credential and player ID are required" });
      }
      const playerName = String(body.playerName || "Yoddha").trim().slice(0, 24) || "Yoddha";
      const result = await dbStore.registerGuest(deviceId, playerName, body.installationCredential, createDefaultPlayer);
      if (!result) return sendJson(res, 403, { ok: false, error: "Legacy accounts require verified recovery; local progress remains available", code: "CREDENTIAL_REQUIRED" });
      const { player, isNew } = result;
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
        bows: catalog.CUSTOM_GEAR_BOWS,
        heroes: catalog.HERO_SHOP,
        upgrades: catalog.UPGRADE_SHOP,
        dailyRewards: catalog.DAILY_REWARDS,
        astraUpgradeCosts: catalog.ASTRA_UPGRADE_COSTS,
        normalUpgradeCosts: catalog.NORMAL_UPGRADE_COSTS
      });
    }

    // 4. Leaderboard (Indexed SQL query on PostgreSQL — instant at 1 Lakh+ users)
    if (req.method === "GET" && pathname === "/api/leaderboard") {
      const rows = await dbStore.getLeaderboard(20);
      return sendJson(res, 200, { ok: true, leaderboard: security.publicLeaderboard(rows) });
    }

    // Google calls this public endpoint; only Google's verified signature authorizes settlement.
    if (req.method === "GET" && pathname === "/api/ads/ssv") {
      const allowedUnits = String(process.env.ADMOB_REWARDED_AD_UNIT_IDS || "").split(",").map(x => x.trim()).filter(Boolean);
      if (!allowedUnits.length) return sendJson(res, 503, { ok: false, error: "SSV ad units are not configured" });
      let params;
      try { params = await admobSsv.verifyCallback(req.url); }
      catch (_) { return sendJson(res, 403, { ok: false, error: "SSV verification failed" }); }
      if (!admobSsv.isAllowedAdUnit(params.get("ad_unit"), allowedUnits)) return sendJson(res, 403, { ok: false, error: "Unknown ad unit" });
      const outcome = await dbStore.mutatePlayer(params.get("user_id"), locked => {
        const result = admobSsv.settleReward(locked, params);
        return { save: result.ok && !result.duplicate, result };
      });
      return sendJson(res, outcome?.status || 404, outcome || { ok: false });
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
      // Keep offline progress recoverable without trusting it as a wallet or ranked result.
      const outcome = await dbStore.mutatePlayer(player.playerId, (locked) => {
        locked.offlineSnapshot = body;
        if (typeof body.playerName === "string" && body.playerName.trim()) locked.playerName = body.playerName.trim().slice(0, 24);
        return { save: true, result: { ok: true, offlineBackupSaved: true, authoritative: false } };
      });
      return sendJson(res, 200, outcome);
    }

    // 5C. Quick Duel & Matsya Yantra Reward Sync
    if (req.method === "POST" && pathname === "/api/battle/quick-duel") {
      await readJsonBody(req);
      return sendJson(res, 409, { ok: false, code: "UNVERIFIED_OFFLINE_RESULT", error: "Offline results remain local until server match validation is available", authoritative: false });
    }

    if (req.method === "POST" && pathname === "/api/battle/matsya") {
      await readJsonBody(req);
      return sendJson(res, 409, { ok: false, code: "UNVERIFIED_OFFLINE_RESULT", error: "Offline results remain local until server match validation is available", authoritative: false });
    }

    if (req.method === "POST" && pathname === "/api/chest/buy-swarna") {
      const body = await readJsonBody(req);
      const outcome = await dbStore.mutatePlayer(player.playerId, async (player) => {
        normalizePlayer(player);
        const reply = (status, payload) => ({ save: status >= 200 && status < 300, result: { status, payload } });

      const gemCost = 12; // Server-owned price; ignore client pricing.
      if (player.gems < gemCost) {
        return reply(400, { ok: false, error: "Not enough Gems", profile: player });
      }
      player.gems -= gemCost;
      player.pendingChests = (player.pendingChests || 0) + 1;
      player.pendingSwarnaChests = (player.pendingSwarnaChests || 0) + 1;
      player.lastChestTier = "SWARNA";
      player.updatedAt = Date.now();

      return reply(200, { ok: true, profile: player });
      });
      return sendJson(res, outcome?.status || 404, outcome?.payload || { ok: false, error: "Player not found" });
    }

    // 6. Buy Astra Charge (qty = 1 or 3)
    if (req.method === "POST" && pathname === "/api/shop/buy-astra") {
      const body = await readJsonBody(req);
      const outcome = await dbStore.mutatePlayer(player.playerId, async (player) => {
        normalizePlayer(player);
        const reply = (status, payload) => ({ save: status >= 200 && status < 300, result: { status, payload } });

      const astraId = String(body.astraId || "");
      if (body.useGems !== undefined && typeof body.useGems !== "boolean") return reply(400, { ok: false, error: "useGems must be a boolean" });
      const useGems = body.useGems === true;
      const qty = useGems ? 1 : (Number(body.qty) === 3 ? 3 : 1);
      const spec = Object.prototype.hasOwnProperty.call(ASTRA_MAP, astraId) ? ASTRA_MAP[astraId] : null;
      if (!spec) return reply(404, { ok: false, error: "Unknown Astra" });

      // V47.19: All 28 Astras are finite consumables; Supreme Mahastras also support Divya Gems (useGems: true).
      if (!isAstraUnlocked(player, spec)) {
        return reply(403, {
          ok: false,
          error: `Unlocks at Campaign Level ${spec.unlockLevel}`
        });
      }

      const owned = Number(player.astraInventory[astraId] || 0);
      if (owned >= spec.maxCarry) {
        return reply(400, {
          ok: false,
          error: `Max carry reached (${owned}/${spec.maxCarry})`
        });
      }

      if (useGems) {
        if (!spec.gemPrice || spec.gemPrice <= 0) {
          return reply(400, { ok: false, error: `${spec.name} is purchased with Swarna Mudras.` });
        }
        if (player.gems < spec.gemPrice) {
          return reply(400, { ok: false, error: `Need ${spec.gemPrice} Divya Gems (have ${player.gems})` });
        }
        player.gems -= spec.gemPrice;
        player.astraInventory[astraId] = owned + 1;
        player.updatedAt = Date.now();
        return reply(200, {
          ok: true,
          bought: { astraId, qty: 1, gemCost: spec.gemPrice, newStock: player.astraInventory[astraId] },
          profile: player
        });
      }

      const actualQty = Math.min(qty, spec.maxCarry - owned);
      const price = actualQty === 3 ? spec.bundle3Price : spec.coinPrice * actualQty;
      if (player.coins < price) {
        return reply(400, {
          ok: false,
          error: `Need ${price} Swarna Mudras (have ${player.coins})`
        });
      }

      player.coins -= price;
      player.astraInventory[astraId] = owned + actualQty;
      player.updatedAt = Date.now();

      return reply(200, {
        ok: true,
        bought: { astraId, qty: actualQty, cost: price, newStock: player.astraInventory[astraId] },
        profile: player
      });
      });
      return sendJson(res, outcome?.status || 404, outcome?.payload || { ok: false, error: "Player not found" });
    }

    // 7. Consume 1 Astra Charge on Fire (V47.16+: Only "normal" Sadharan Baan is unlimited; all 28 Astras consume stock)
    if (req.method === "POST" && pathname === "/api/battle/consume-astra") {
      const body = await readJsonBody(req);
      const outcome = await dbStore.mutatePlayer(player.playerId, async (player) => {
        normalizePlayer(player);
        const reply = (status, payload) => ({ save: status >= 200 && status < 300, result: { status, payload } });

      const astraId = String(body.astraId || "");
      if (astraId === "normal") {
        return reply(200, { ok: true, astraId, remaining: -1, unlimited: true, profile: player });
      }
      if (!Object.prototype.hasOwnProperty.call(ASTRA_MAP, astraId)) {
        return reply(404, { ok: false, error: "Unknown Astra" });
      }
      const owned = Number(player.astraInventory[astraId] || 0);
      if (owned <= 0) {
        return reply(400, { ok: false, error: `No ${astraId} charges left — buy with Swarna Mudras`, remaining: 0 });
      }
      player.astraInventory[astraId] = owned - 1;
      player.updatedAt = Date.now();

      return reply(200, {
        ok: true,
        astraId,
        remaining: player.astraInventory[astraId],
        profile: player
      });
      });
      return sendJson(res, outcome?.status || 404, outcome?.payload || { ok: false, error: "Player not found" });
    }

    // 8. Complete Campaign Stage (Server-authoritative payout)
    if (req.method === "POST" && pathname === "/api/campaign/complete") {
      await readJsonBody(req);
      return sendJson(res, 409, { ok: false, code: "UNVERIFIED_OFFLINE_RESULT", error: "Offline results remain local until server match validation is available", authoritative: false });
    }

    // 9. Unlock Hero
    if (req.method === "POST" && pathname === "/api/shop/unlock-hero") {
      const body = await readJsonBody(req);
      const outcome = await dbStore.mutatePlayer(player.playerId, async (player) => {
        normalizePlayer(player);
        const reply = (status, payload) => ({ save: status >= 200 && status < 300, result: { status, payload } });

      const heroId = String(body.heroId || "");
      const spec = Object.prototype.hasOwnProperty.call(HERO_MAP, heroId) ? HERO_MAP[heroId] : null;
      if (!spec) return reply(404, { ok: false, error: "Unknown Hero" });
      if (player.unlockedHeroes.includes(heroId)) {
        return reply(200, { ok: true, alreadyUnlocked: true, profile: player });
      }
      if (body.useGems !== undefined && typeof body.useGems !== "boolean") return reply(400, { ok: false, error: "useGems must be a boolean" });
      const useGems = body.useGems === true;
      if (useGems) {
        if (player.gems < spec.gemPrice) {
          return reply(400, { ok: false, error: `Need ${spec.gemPrice} Divya Ratna` });
        }
        player.gems -= spec.gemPrice;
      } else {
        if (player.coins < spec.coinPrice) {
          return reply(400, { ok: false, error: `Need ${spec.coinPrice} Swarna Mudras` });
        }
        player.coins -= spec.coinPrice;
      }
      player.unlockedHeroes.push(heroId);
      player.updatedAt = Date.now();

      return reply(200, { ok: true, heroId, profile: player });
      });
      return sendJson(res, outcome?.status || 404, outcome?.payload || { ok: false, error: "Player not found" });
    }

    // 10. Permanent Yoddha Upgrade
    if (req.method === "POST" && pathname === "/api/shop/upgrade") {
      const body = await readJsonBody(req);
      const outcome = await dbStore.mutatePlayer(player.playerId, async (player) => {
        normalizePlayer(player);
        const reply = (status, payload) => ({ save: status >= 200 && status < 300, result: { status, payload } });

      const upgradeId = String(body.upgradeId || "");
      const spec = Object.prototype.hasOwnProperty.call(UPGRADE_MAP, upgradeId) ? UPGRADE_MAP[upgradeId] : null;
      if (!spec) return reply(404, { ok: false, error: "Unknown Upgrade" });
      const curLv = Number(player.upgrades[upgradeId] || 0);
      if (curLv >= spec.maxLevel) {
        return reply(400, { ok: false, error: "Already at max level" });
      }
      const cost = spec.baseCost + curLv * spec.stepCost;
      if (player.coins < cost) {
        return reply(400, { ok: false, error: `Need ${cost} Swarna Mudras` });
      }
      player.coins -= cost;
      player.upgrades[upgradeId] = curLv + 1;
      player.updatedAt = Date.now();

      return reply(200, { ok: true, upgradeId, newLevel: curLv + 1, cost, profile: player });
      });
      return sendJson(res, outcome?.status || 404, outcome?.payload || { ok: false, error: "Player not found" });
    }

    // 11. Daily Sankalp Claim
    if (req.method === "POST" && pathname === "/api/daily/claim") {
      const outcome = await dbStore.mutatePlayer(player.playerId, async (player) => {
        normalizePlayer(player);
        const reply = (status, payload) => ({ save: status >= 200 && status < 300, result: { status, payload } });

      const todayEpochDay = Math.floor(Date.now() / 86400000);
      if (player.lastDailyClaimEpochDay === todayEpochDay) {
        return reply(400, { ok: false, error: "Daily Sankalp already claimed today" });
      }
      const nextStreak =
        player.lastDailyClaimEpochDay === todayEpochDay - 1
          ? (player.dailyStreak % 7) + 1
          : 1;
      const reward = { ...catalog.DAILY_REWARDS[nextStreak - 1] };
      const rewardSpec = ASTRA_MAP[reward.astraId];
      player.dailyStreak = nextStreak;
      player.lastDailyClaimEpochDay = todayEpochDay;
      player.coins += reward.coins;
      player.gems += reward.gems;
      // V47.16+: All 28 Astras are finite consumables; grant actual stock (or coin overflow if at maxCarry).
      if (rewardSpec && isAstraUnlocked(player, rewardSpec)) {
        const cur = Number(player.astraInventory[reward.astraId] || 0);
        const cap = rewardSpec.maxCarry || 20;
        const addQty = Math.min(reward.qty, Math.max(0, cap - cur));
        player.astraInventory[reward.astraId] = cur + addQty;
        if (addQty < reward.qty) {
          const overflowCoins = Math.max(50, Math.round(rewardSpec.coinPrice * 0.5)) * (reward.qty - addQty);
          player.coins += overflowCoins;
          reward.convertedCoins = overflowCoins;
        }
      }
      player.updatedAt = Date.now();

      return reply(200, { ok: true, dailyReward: reward, profile: player });
      });
      return sendJson(res, outcome?.status || 404, outcome?.payload || { ok: false, error: "Player not found" });
    }

    // 12. Open Divya Peti (Mystery Chest)
    if (req.method === "POST" && pathname === "/api/chest/open") {
      const outcome = await dbStore.mutatePlayer(player.playerId, async (player) => {
        normalizePlayer(player);
        const reply = (status, payload) => ({ save: status >= 200 && status < 300, result: { status, payload } });

      if ((player.pendingChests || 0) <= 0) {
        return reply(400, { ok: false, error: "No Divya Peti available to open" });
      }
      const isSwarna = (player.pendingSwarnaChests || 0) > 0;
      if (isSwarna) player.pendingSwarnaChests -= 1;
      player.pendingChests -= 1;
      const coins = isSwarna ? (220 + Math.floor(Math.random() * 120)) : (130 + Math.floor(Math.random() * 75));
      const gems = isSwarna ? (5 + Math.floor(Math.random() * 4)) : (2 + Math.floor(Math.random() * 3));
      const pool = catalog.ASTRA_SHOP.filter((a) => isAstraUnlocked(player, a));
      const pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
      const qty = pick ? Math.min(isSwarna ? 2 : 1, Math.max(0, pick.maxCarry - (player.astraInventory[pick.id] || 0))) : 0;
      if (pick) player.astraInventory[pick.id] = (player.astraInventory[pick.id] || 0) + qty;
      player.coins += coins;
      player.gems += gems;
      player.updatedAt = Date.now();

      return reply(200, {
        ok: true,
        chest: { tier: isSwarna ? "SWARNA" : "BRONZE", coins, gems, astraId: pick?.id || null, astraName: pick?.name || null, qty },
        profile: player
      });
      });
      return sendJson(res, outcome?.status || 404, outcome?.payload || { ok: false, error: "Player not found" });
    }

    // 13. Claim Daily Mission Reward
    if (req.method === "POST" && pathname === "/api/missions/claim") {
      const body = await readJsonBody(req);
      const outcome = await dbStore.mutatePlayer(player.playerId, async (player) => {
        normalizePlayer(player);
        const reply = (status, payload) => ({ save: status >= 200 && status < 300, result: { status, payload } });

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
      const m = Object.prototype.hasOwnProperty.call(missions, missionId) ? missions[missionId] : null;
      if (!m) return reply(404, { ok: false, error: "Unknown mission" });
      player.claimedMissions = player.claimedMissions || [];
      if (player.claimedMissions.includes(missionId)) {
        return reply(400, { ok: false, error: "Mission already claimed today" });
      }
      if (m.have < m.need) {
        return reply(400, { ok: false, error: "Mission not yet completed" });
      }
      player.claimedMissions.push(missionId);
      player.coins += m.coins;
      player.gems += m.gems;
      player.updatedAt = Date.now();

      return reply(200, { ok: true, missionId, coins: m.coins, gems: m.gems, profile: player });
      });
      return sendJson(res, outcome?.status || 404, outcome?.payload || { ok: false, error: "Player not found" });
    }

    // 14. Buy Guru Drona's Daily 40% OFF Deal
    if (req.method === "POST" && pathname === "/api/shop/buy-daily-deal") {
      const outcome = await dbStore.mutatePlayer(player.playerId, async (player) => {
        normalizePlayer(player);
        const reply = (status, payload) => ({ save: status >= 200 && status < 300, result: { status, payload } });

      const todayDay = Math.floor(Date.now() / 86400000);
      if (player.dailyDealEpochDay === todayDay) {
        return reply(400, { ok: false, error: "Daily Deal already claimed today" });
      }
      const eligible = catalog.ASTRA_SHOP.filter((a) => isAstraUnlocked(player, a));
      if (!eligible.length) return reply(403, { ok: false, error: "No Astras eligible for daily deal" });
      const spec = eligible[todayDay % eligible.length] || catalog.ASTRA_SHOP[1];
      const owned = Number(player.astraInventory[spec.id] || 0);
      if (owned >= spec.maxCarry) {
        return reply(400, { ok: false, error: `Max carry reached for ${spec.name}` });
      }
      const dealPrice = Math.max(50, Math.round(spec.coinPrice * 0.60));
      if (player.coins < dealPrice) {
        return reply(400, { ok: false, error: `Need ${dealPrice} Coins` });
      }
      player.coins -= dealPrice;
      player.astraInventory[spec.id] = owned + 1;
      player.dailyDealEpochDay = todayDay;
      player.updatedAt = Date.now();

      return reply(200, { ok: true, astraId: spec.id, price: dealPrice, profile: player });
      });
      return sendJson(res, outcome?.status || 404, outcome?.payload || { ok: false, error: "Player not found" });
    }

    if (req.method === "POST" && pathname === "/api/ads/prepare") {
      if (!String(process.env.ADMOB_REWARDED_AD_UNIT_IDS || "").trim()) return sendJson(res, 503, { ok: false, code: "SSV_NOT_CONFIGURED" });
      const body = await readJsonBody(req);
      const placement = String(body.placement || "");
      if (!admobSsv.PLACEMENTS.has(placement)) return sendJson(res, 400, { ok: false, error: "Unknown placement" });
      const outcome = await dbStore.mutatePlayer(player.playerId, locked => {
        const now = Date.now();
        locked.pendingAdRewards = locked.pendingAdRewards || {};
        for (const [id, pending] of Object.entries(locked.pendingAdRewards)) if (now - pending.createdAt > 3600000) delete locked.pendingAdRewards[id];
        if (Object.keys(locked.pendingAdRewards).length >= 10) return { save: false, result: { status: 429, ok: false } };
        const nonce = crypto.randomBytes(24).toString("hex");
        locked.pendingAdRewards[nonce] = { placement, baseCoins: Math.max(0, Math.min(300, Math.floor(Number(body.baseCoins) || 0))), createdAt: now };
        return { save: true, result: { status: 200, ok: true, userId: locked.playerId, customData: nonce } };
      });
      return sendJson(res, outcome.status, outcome);
    }

    // 15. Google AdMob Rewarded Ad Credit (Atomic row-locked — Gameplay Points Only)
    if (req.method === "POST" && pathname === "/api/ads/reward") {
      await readJsonBody(req);
      return sendJson(res, 409, { ok: false, code: "SSV_REQUIRED", error: "Reward requires a verified AdMob callback", coinsEarned: 0, gemsEarned: 0 });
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

    // 17. Per-Arrow Level 1 -> Level 5 Upgrade (Normal Arrow + All 28 Astras, Gameplay Coins Only)
    if (req.method === "POST" && pathname === "/api/shop/upgrade-astra") {
      const body = await readJsonBody(req);
      const astraId = String(body.astraId || "").trim();
      const isNormal = astraId === "normal";
      const spec = isNormal
        ? { id: "normal", name: "Sadharan Baan", unlockLevel: 1 }
        : (Object.prototype.hasOwnProperty.call(ASTRA_MAP, astraId) ? ASTRA_MAP[astraId] : null);
      if (!spec) return sendJson(res, 404, { ok: false, error: "Unknown Astra" });
      const upgradeCosts = isNormal ? catalog.NORMAL_UPGRADE_COSTS : catalog.ASTRA_UPGRADE_COSTS;

      const outcome = await dbStore.mutatePlayer(player.playerId, (locked) => {
        normalizePlayer(locked);
        const unlocked = isNormal || isAstraUnlocked(locked, spec);
        if (!unlocked) {
          return { save: false, result: { status: 403, body: { ok: false, error: `Unlocks at Stage ${spec.unlockLevel}` } } };
        }
        const curLv = Math.max(1, Math.min(5, Number(locked.astraLevels[astraId] || 1)));
        if (curLv >= 5) {
          return { save: false, result: { status: 400, body: { ok: false, error: `${spec.name} is already at Lv 5 Divya Mastery` } } };
        }
        const cost = upgradeCosts[curLv - 1];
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

    // 18. V47.18 Unified Armory: Buy Bow / Custom Gear (auto-equips into customHero)
    if (req.method === "POST" && pathname === "/api/shop/buy-gear") {
      const body = await readJsonBody(req);
      const gearId = String(body.gearId || "").trim();
      const spec = Object.prototype.hasOwnProperty.call(BOW_MAP, gearId) ? BOW_MAP[gearId] : null;
      if (!spec) return sendJson(res, 404, { ok: false, error: "Unknown bow or gear item" });

      const outcome = await dbStore.mutatePlayer(player.playerId, (locked) => {
        normalizePlayer(locked);
        const alreadyOwned = spec.coinPrice <= 0 || locked.ownedCustomGear.includes(gearId);
        const effectiveLevel = Math.max(locked.yoddhaRank || 1, locked.highestUnlockedStage || 1);
        if (!alreadyOwned && effectiveLevel < spec.requiredLevel) {
          return { save: false, result: { status: 403, body: { ok: false, error: `Reach Level / Stage ${spec.requiredLevel} to unlock ${spec.name}` } } };
        }
        if (!alreadyOwned && locked.coins < spec.coinPrice) {
          return { save: false, result: { status: 400, body: { ok: false, error: `Need ${spec.coinPrice} Swarna Mudras (have ${locked.coins})` } } };
        }
        if (!alreadyOwned) {
          locked.coins -= spec.coinPrice;
          locked.ownedCustomGear.push(gearId);
        }
        locked.customHero = {
          ...(locked.customHero || { name: locked.playerName || "Yoddha", faceId: "partha_face", kavachId: "charm_kavach", arrowId: "sadharan_baan" }),
          bowId: spec.id,
          signatureDhanushId: spec.mappedDhanushId
        };
        if (!locked.unlockedHeroes.includes("custom_hero")) locked.unlockedHeroes.push("custom_hero");
        locked.updatedAt = Date.now();
        return {
          save: true,
          result: { status: 200, body: { ok: true, gearId: spec.id, equipped: true, cost: alreadyOwned ? 0 : spec.coinPrice, profile: locked } }
        };
      });
      if (!outcome) return sendJson(res, 404, { ok: false, error: "Player not found" });
      return sendJson(res, outcome.status, outcome.body);
    }

    // 19. V47.18 Unified Armory: 1-Tap Equip Owned Bow / Custom Gear
    if (req.method === "POST" && pathname === "/api/shop/equip-gear") {
      const body = await readJsonBody(req);
      const gearId = String(body.gearId || "").trim();
      const spec = Object.prototype.hasOwnProperty.call(BOW_MAP, gearId) ? BOW_MAP[gearId] : null;
      if (!spec) return sendJson(res, 404, { ok: false, error: "Unknown bow or gear item" });

      const outcome = await dbStore.mutatePlayer(player.playerId, (locked) => {
        normalizePlayer(locked);
        const isOwned = spec.coinPrice <= 0 || locked.ownedCustomGear.includes(gearId);
        if (!isOwned) {
          return { save: false, result: { status: 403, body: { ok: false, error: `Purchase ${spec.name} first (${spec.coinPrice} Swarna Mudras)` } } };
        }
        if (!locked.ownedCustomGear.includes(gearId)) locked.ownedCustomGear.push(gearId);
        locked.customHero = {
          ...(locked.customHero || { name: locked.playerName || "Yoddha", faceId: "partha_face", kavachId: "charm_kavach", arrowId: "sadharan_baan" }),
          bowId: spec.id,
          signatureDhanushId: spec.mappedDhanushId
        };
        if (!locked.unlockedHeroes.includes("custom_hero")) locked.unlockedHeroes.push("custom_hero");
        locked.updatedAt = Date.now();
        return {
          save: true,
          result: { status: 200, body: { ok: true, gearId: spec.id, signatureDhanushId: spec.mappedDhanushId, profile: locked } }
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
// Bounded payloads, activity-based liveness and token-protected 15s reconnect grace.
const RECONNECT_GRACE_MS = 15000;
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 128 * 1024 });

function issueRoomSession(ws, room, role) {
  room.reconnectTokens ||= {};
  room.reconnectTokens[role] ||= crypto.randomBytes(32).toString("hex");
  safeWsSend(ws, { type: "room_session", room: ws.roomCode, role, reconnectToken: room.reconnectTokens[role] });
}

function endRoom(code, room) {
  for (const role of ["host", "join"]) {
    clearRoomGraceTimer(room, role);
    const socket = room[role];
    if (socket) {
      socket._intentionalClose = true;
      safeWsSend(socket, { type: "disconnected", room: code });
      try { socket.close(1000, "Peer left"); } catch (_) {}
    }
  }
  if (p2pRooms.get(code) === room) p2pRooms.delete(code);
}

function ensureRoomTimers(room) {
  if (!room.graceTimers) room.graceTimers = { host: null, join: null };
  return room.graceTimers;
}

function clearRoomGraceTimer(room, role) {
  if (!room || !room.graceTimers || !room.graceTimers[role]) return;
  clearTimeout(room.graceTimers[role]);
  room.graceTimers[role] = null;
}

function hasPendingGrace(room) {
  return !!(room && room.graceTimers && (room.graceTimers.host || room.graceTimers.join));
}

function handleRoomSocketClose(ws, code, role) {
  const room = p2pRooms.get(code);
  if (ws._replaced || !room || room[role] !== ws) return;
  room[role] = null;
  if (ws._intentionalClose || room.lastMatchEnd) {
    const peer = role === "host" ? room.join : room.host;
    if (role === "host" && room.lastMatchEnd) safeWsSend(peer, room.lastMatchEnd);
    endRoom(code, room);
    return;
  }
  const peer = role === "host" ? room.join : room.host;
  if (peer?.readyState === 1 || hasPendingGrace(room)) {
    clearRoomGraceTimer(room, role);
    safeWsSend(peer, { type: "peer_reconnecting", room: code, graceSec: RECONNECT_GRACE_MS / 1000 });
    ensureRoomTimers(room)[role] = setTimeout(() => {
      if (p2pRooms.get(code) === room && room[role]?.readyState !== 1) endRoom(code, room);
    }, RECONNECT_GRACE_MS);
  } else {
    endRoom(code, room);
  }
}

wss.on("connection", (ws, req) => {
  ws.on("error", () => {});
  const clientIp = getClientIp(req);
  const ipCount = (wsIpCounts.get(clientIp) || 0) + 1;
  if (ipCount > MAX_WS_PER_IP) { ws.close(1008, "Too many connections"); return; }
  wsIpCounts.set(clientIp, ipCount);
  ws.once("close", () => {
    const remaining = (wsIpCounts.get(clientIp) || 1) - 1;
    if (remaining <= 0) wsIpCounts.delete(clientIp);
    else wsIpCounts.set(clientIp, remaining);
  });
  const urlObj = parseRequestUrl(req);
  if (!urlObj) { ws.close(1008, "Invalid URL"); return; }
  const wsMode = (urlObj.searchParams.get("mode") || "").toLowerCase();
  const reqLevel = Math.max(1, Math.min(99, parseInt(urlObj.searchParams.get("level") || "1", 10) || 1));

  if (wsMode === "matchmake") {
    if (matchmakingQueue.length >= MAX_MATCHMAKE_QUEUE) { ws.close(1013, "Queue full"); return; }
    ws.isAlive = true;
    ws.lastActivityAt = Date.now();
    ws.inMatchmake = true;
    ws.roomCode = "";
    ws.role = "";
    ws.on("pong", () => { ws.isAlive = true; ws.lastActivityAt = Date.now(); });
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
      ws.isAlive = true;
      ws.lastActivityAt = Date.now();
      const text = raw.toString();
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
      if (ws._replaced) return;
      if (msg.type === "ping") {
        if (ws.readyState === 1) ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
        return;
      }
      if (msg.type === "pong") return;
      if (msg.type === "leave") {
        ws._intentionalClose = true;
        try { ws.close(1000, "User left"); } catch (_) {}
        return;
      }
      if (ws.inMatchmake) {
        if (msg.type === "hello") {
          if (typeof msg.heroId === "string" && msg.heroId.length <= 32) entry.heroId = msg.heroId;
          const cleanHero = sanitizeCustomHeroPayload(msg.customHero);
          if (cleanHero) entry.customHero = cleanHero;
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

    ws.on("close", (closeCode, closeReason) => {
      const idx = matchmakingQueue.findIndex((e) => e.ws === ws);
      if (idx !== -1) matchmakingQueue.splice(idx, 1);
      const reasonStr = closeReason ? closeReason.toString() : "";
      if (closeCode === 1000 && (reasonStr === "User left" || reasonStr === "Disconnect" || reasonStr === "Intentional" || reasonStr === "Leaving room")) {
        ws._intentionalClose = true;
      }
      if (ws.roomCode && ws.role) {
        handleRoomSocketClose(ws, ws.roomCode, ws.role);
      }
    });
    return;
  }

  const code = (urlObj.searchParams.get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").trim();
  const role = urlObj.searchParams.get("role") === "host" ? "host" : "join";
  const isRejoin = urlObj.searchParams.get("rejoin") === "1" || urlObj.searchParams.get("rejoin") === "true";

  if (code.length !== 5) {
    ws.close(1008, "Invalid 5-char room code");
    return;
  }

  let room = p2pRooms.get(code);
  if (!room) {
    if (p2pRooms.size >= MAX_P2P_ROOMS) { ws.close(1013, "Server busy"); return; }
    if (isRejoin) {
      try { ws.send(JSON.stringify({ type: "disconnected", room: code, reason: "Room expired" })); } catch (_) {}
      ws.close(1000, "Room expired");
      return;
    }
    room = {
      host: null, join: null,
      hostHero: "arjuna", joinHero: "karna",
      hostCustom: null, joinCustom: null,
      hostDeck: null, joinDeck: null,
      hostProto: 1, joinProto: 1,
      lastMatchEnd: null,
      graceTimers: { host: null, join: null },
      createdAt: Date.now()
    };
    p2pRooms.set(code, room);
  }
  const timers = ensureRoomTimers(room);
  const wasInGrace = Boolean(timers[role]);

  const expectedToken = room.reconnectTokens?.[role];
  const suppliedToken = req.headers["x-room-reconnect-token"] || urlObj.searchParams.get("reconnectToken");
  if ((isRejoin || expectedToken) && (!expectedToken || suppliedToken !== expectedToken)) {
    ws.close(1008, "Reconnect token required");
    return;
  }

  // Occupied/reserved roles require their private reconnect token.
  if (!isRejoin && security.occupiedRole(room, role)) {
    try { ws.send(JSON.stringify({ type: "error", error: "Room is already full" })); } catch (_) {}
    ws.close(1008, "Room full");
    return;
  }
  clearRoomGraceTimer(room, role);
  if (room[role] && room[role] !== ws) {
    room[role]._replaced = true;
    try { room[role].close(1000, "Replaced by newer connection"); } catch (_) {}
  }
  room[role] = ws;
  ws.roomCode = code;
  ws.role = role;
  ws.isAlive = true;
  ws.lastActivityAt = Date.now();
  issueRoomSession(ws, room, role);

  ws.on("pong", () => { ws.isAlive = true; ws.lastActivityAt = Date.now(); });
  ws.on("error", () => {});

  ws.on("close", (closeCode, closeReason) => {
    const reasonStr = closeReason ? closeReason.toString() : "";
    if (closeCode === 1000 && (reasonStr === "User left" || reasonStr === "Disconnect" || reasonStr === "Intentional" || reasonStr === "Leaving room")) {
      ws._intentionalClose = true;
    }
    handleRoomSocketClose(ws, code, role);
  });

  // If this was a mid-match rejoin, notify both peers immediately so Host pushes fresh state_sync!
  if (isRejoin) {
    const peer = role === "host" ? room.join : room.host;
    if (peer && peer.readyState === 1) {
      try { peer.send(JSON.stringify({ type: "peer_reconnected", room: code })); } catch (_) {}
      try { ws.send(JSON.stringify({ type: "peer_reconnected", room: code })); } catch (_) {}
    } else if (!wasInGrace) {
      try { ws.send(JSON.stringify({ type: "disconnected", room: code })); } catch (_) {}
      try { ws.close(1000, "Peer already left"); } catch (_) {}
      return;
    }
  }

  ws.on("message", (raw) => {
    ws.isAlive = true;
    ws.lastActivityAt = Date.now();
    const text = raw.toString();
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;

    if (ws._replaced) return;
    if (msg.type === "ping") {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
      return;
    }
    if (msg.type === "pong") return;
    if (msg.type === "leave") {
      ws._intentionalClose = true;
      try { ws.close(1000, "User left"); } catch (_) {}
      return;
    }

    if (msg.type === "hello") {
      if (role === "host") {
        if (typeof msg.heroId === "string" && msg.heroId.length <= 32) room.hostHero = msg.heroId;
        const cleanHero = sanitizeCustomHeroPayload(msg.customHero);
        if (cleanHero) room.hostCustom = cleanHero;
        if (Array.isArray(msg.battleDeck)) room.hostDeck = msg.battleDeck.filter((x) => typeof x === "string").slice(0, 5);
        if (Number.isFinite(Number(msg.proto))) room.hostProto = Number(msg.proto);
      }
      if (role === "join") {
        if (typeof msg.heroId === "string" && msg.heroId.length <= 32) room.joinHero = msg.heroId;
        const cleanHero = sanitizeCustomHeroPayload(msg.customHero);
        if (cleanHero) room.joinCustom = cleanHero;
        if (Array.isArray(msg.battleDeck)) room.joinDeck = msg.battleDeck.filter((x) => typeof x === "string").slice(0, 5);
        if (Number.isFinite(Number(msg.proto))) room.joinProto = Number(msg.proto);
      }

      if (!room.matchedSent && room.host && room.join && room.host.readyState === 1 && room.join.readyState === 1) {
        room.matchedSent = true;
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

});

// Keep Railway/Render WebSocket connections alive & clean up dead sockets
// V48.2: Only terminate if BOTH no WS pong AND no JSON message arrived within the heartbeat interval
const wsHeartbeat = setInterval(() => {
  const now = Date.now();
  wss.clients.forEach((ws) => {
    const recentlyActive = ws.lastActivityAt && (now - ws.lastActivityAt) < 28000;
    if (ws.isAlive === false && !recentlyActive) return ws.terminate();
    ws.isAlive = false;
    try { ws.ping(); } catch (_) {}
  });
  for (const [code, r] of p2pRooms.entries()) {
    const hostLive = r.host && r.host.readyState === 1;
    const joinLive = r.join && r.join.readyState === 1;
    if (hasPendingGrace(r)) continue;
    if ((!hostLive && !joinLive) || (now - r.createdAt > 1800000 && (!hostLive || !joinLive))) {
      p2pRooms.delete(code);
    }
  }
}, 25000);

const mmSweep = setInterval(() => {
  if (matchmakingQueue.length >= 1) tryMatchmakeQueue();
}, 1000);

wss.on("close", () => { clearInterval(wsHeartbeat); clearInterval(mmSweep); });

server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.keepAliveTimeout = 65000;

async function startServer() {
  const storageMode = await dbStore.initDb();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[Kurukshetra API + P2P Relay] Running on http://0.0.0.0:${server.address().port} (WebSocket at /ws | Storage: ${storageMode} | Monetization: ${MONETIZATION_MODE})`);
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
