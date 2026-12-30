"use strict";
const crypto = require("node:crypto");

const TOKEN_TTL_MS = 30 * 86400000;
function credentialHash(secret) {
  if (typeof secret !== "string" || !/^[a-f0-9]{64}$/.test(secret)) return null;
  return crypto.createHash("sha256").update(secret, "utf8").digest("hex");
}
function validCredential(player, secret) {
  const supplied = credentialHash(secret);
  return Boolean(supplied && typeof player.guestCredentialHash === "string" &&
    /^[a-f0-9]{64}$/.test(player.guestCredentialHash) &&
    crypto.timingSafeEqual(Buffer.from(supplied, "hex"), Buffer.from(player.guestCredentialHash, "hex")));
}
function publicJson(_key, value) {
  if (["guestCredentialHash", "offlineSnapshot", "pendingAdRewards", "adTransactions", "activeMatchSessions"].includes(_key)) return undefined;
  return value;
}
function publicLeaderboard(rows) {
  return rows.map(({ playerId, deviceId, ...row }) => row);
}
function occupiedRole(room, role) {
  return Boolean(room[role] && room[role].readyState === 1);
}
module.exports = { TOKEN_TTL_MS, credentialHash, validCredential, publicJson, publicLeaderboard, occupiedRole };
