"use strict";
// Standard ECDSA verification following https://developers.google.com/admob/android/ssv
const crypto = require("node:crypto");
const KEY_URL = "https://www.gstatic.com/admob/reward/verifier-keys.json";
let keyCache = { expires: 0, keys: [] };
let keysInFlight = null;
async function googleKeys(forceRefresh = false) {
  if (!forceRefresh && Date.now() < keyCache.expires) return keyCache.keys;
  if (keysInFlight) return keysInFlight;
  keysInFlight = (async () => {
    const response = await fetch(KEY_URL, { signal: AbortSignal.timeout(10000), redirect: "error" });
    if (!response.ok) throw new Error("AdMob verification keys unavailable");
    const json = await response.json();
    if (!Array.isArray(json.keys)) throw new Error("Invalid AdMob key response");
    keyCache = { expires: Date.now() + 6 * 3600000, keys: json.keys };
    return keyCache.keys;
  })();
  try {
    return await keysInFlight;
  } finally {
    keysInFlight = null;
  }
}

async function verifyCallback(rawUrl, keysProvider = googleKeys) {
  // Verify the original encoded bytes, preserving ordering and percent encoding.
  const query = rawUrl.split("?")[1] || "";
  const marker = query.indexOf("&signature=");
  if (marker <= 0 || !/^&signature=[A-Za-z0-9_%=-]+&key_id=\d+$/.test(query.slice(marker))) throw new Error("Malformed SSV signature");
  const params = new URLSearchParams(query);
  for (const name of new Set(params.keys())) {
    if (params.getAll(name).length !== 1) throw new Error("Duplicate callback parameter");
  }
  let key = (await keysProvider()).find((candidate) => String(candidate.keyId) === params.get("key_id"));
  if (!key && keysProvider === googleKeys) key = (await googleKeys(true)).find(candidate => String(candidate.keyId) === params.get("key_id"));
  if (!key?.pem) throw new Error("Unknown AdMob verification key");
  const signature = Buffer.from(params.get("signature"), "base64url");
  if (!crypto.verify("sha256", Buffer.from(query.slice(0, marker), "utf8"), key.pem, signature)) throw new Error("Invalid SSV signature");
  return params;
}
const PLACEMENTS = new Set(["post_match_bonus", "double_match_coins", "campaign_revive", "upgrade_shortfall", "astra_refill", "bonus_gems"]);
function settleReward(player, params, now = Date.now()) {
  const nonce = params.get("custom_data");
  const transaction = params.get("transaction_id");
  if (!transaction || transaction.length > 200 || !/^[a-f0-9]{48}$/.test(nonce || "")) return { status: 400, ok: false };
  player.adTransactions = player.adTransactions || {};
  // Retain every transaction throughout its acceptance window; signed retries are harmless.
  for (const [id, at] of Object.entries(player.adTransactions)) if (now - at > 2 * 3600000) delete player.adTransactions[id];
  if (player.adTransactions[transaction]) return { status: 200, ok: true, duplicate: true };
  const timestamp = Number(params.get("timestamp"));
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > 3600000) return { status: 400, ok: false };
  const pending = player.pendingAdRewards?.[nonce];
  if (!pending || now - pending.createdAt > 3600000) return { status: 400, ok: false };
  const day = Math.floor(now / 86400000);
  if (player.adRewardEpochDay !== day) { player.adRewardEpochDay = day; player.adRewardsToday = 0; player.gemAdRewardsToday = 0; }
  if ((player.adRewardsToday || 0) >= 15 || (pending.placement === "bonus_gems" && (player.gemAdRewardsToday || 0) >= 3)) return { status: 429, ok: false };
  if (pending.placement !== "campaign_revive" && now - (player.lastCoinAdRewardAt || 0) < 25000) return { status: 429, ok: false };
  const coins = pending.placement === "campaign_revive" || pending.placement === "bonus_gems" ? 0 : pending.placement === "double_match_coins" ? Math.max(100, Math.min(300, pending.baseCoins)) : (pending.placement === "upgrade_shortfall" || pending.placement === "astra_refill") ? 120 : 100;
  const gems = pending.placement === "bonus_gems" ? 2 : 0;
  player.coins = Math.min(2147483647, (Number(player.coins) || 0) + coins);
  player.gems = Math.min(2147483647, (Number(player.gems) || 0) + gems);
  player.adRewardsToday = (player.adRewardsToday || 0) + 1;
  if (gems) player.gemAdRewardsToday = (player.gemAdRewardsToday || 0) + 1;
  if (pending.placement !== "campaign_revive") player.lastCoinAdRewardAt = now;
  player.adTransactions[transaction] = now;
  delete player.pendingAdRewards[nonce];
  return { status: 200, ok: true, coinsEarned: coins, gemsEarned: gems, reviveGranted: pending.placement === "campaign_revive" };
}
function isAllowedAdUnit(value, configuredUnits) {
  const received = String(value || "");
  return configuredUnits.some((unit) => {
    const configured = String(unit).trim();
    if (received === configured && received.length > 0) return true;
    const fullId = /^ca-app-pub-\d+\/(\d+)$/.exec(configured);
    return Boolean(fullId && received === fullId[1]);
  });
}

module.exports = { verifyCallback, settleReward, PLACEMENTS, isAllowedAdUnit };
