"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const security = require("../security");
const ssv = require("../admob-ssv");

test("installation credentials, private fields and occupied roles", () => {
  const secret = "a".repeat(64);
  const player = { guestCredentialHash: security.credentialHash(secret) };
  assert.equal(security.validCredential(player, secret), true);
  assert.equal(security.validCredential(player, "b".repeat(64)), false);
  assert.equal(security.validCredential({}, secret), false);
  assert.equal(security.credentialHash("device-id"), null);
  assert.equal(JSON.stringify(player, security.publicJson), "{}");
  assert.deepEqual(security.publicLeaderboard([{ playerId: "private", deviceId: "private", playerName: "Hero" }]), [{ playerName: "Hero" }]);
  assert.equal(security.occupiedRole({ host: { readyState: 1 }, join: null }, "host"), true);
});

test("SSV uses the original signed bytes and rejects tampering and duplicate parameters", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const keys = async () => [{ keyId: 7, pem: publicKey.export({ type: "spki", format: "pem" }) }];
  const raw = "ad_unit=unit&custom_data=hello%20world&transaction_id=abc";
  const signature = crypto.sign("sha256", Buffer.from(raw), privateKey).toString("base64url");
  const url = "/api/ads/ssv?" + raw + "&signature=" + signature + "&key_id=7";
  assert.equal((await ssv.verifyCallback(url, keys)).get("transaction_id"), "abc");
  await assert.rejects(ssv.verifyCallback(url.replace("hello", "other"), keys));
  await assert.rejects(ssv.verifyCallback(url.replace("transaction_id=abc", "transaction_id=abc&transaction_id=def"), keys));
});

test("ad settlement is exactly once (+120 shortfall/refill), bounded daily and revive bypasses coin cooldown", () => {
  const now = Date.now();
  const nonce = "c".repeat(48);
  assert.equal(ssv.PLACEMENTS.has("astra_refill"), true);
  const player = { coins: 10, gems: 0, pendingAdRewards: { [nonce]: { placement: "upgrade_shortfall", createdAt: now } } };
  const params = new URLSearchParams({ custom_data: nonce, transaction_id: "event1", timestamp: String(now) });
  assert.equal(ssv.settleReward(player, params, now).ok, true);
  assert.equal(player.coins, 130); // V47.17+: +120 Swarna Mudras
  assert.equal(ssv.settleReward(player, params, now).duplicate, true);
  assert.equal(player.coins, 130);
  const nonceRefill = "e".repeat(48);
  player.pendingAdRewards[nonceRefill] = { placement: "astra_refill", createdAt: now + 30000 };
  const paramsRefill = new URLSearchParams({ custom_data: nonceRefill, transaction_id: "event_refill", timestamp: String(now + 30000) });
  assert.equal(ssv.settleReward(player, paramsRefill, now + 30000).coinsEarned, 120);
  assert.equal(player.coins, 250);
  player.pendingAdRewards[nonce] = { placement: "campaign_revive", createdAt: now + 30000 };
  params.set("transaction_id", "event2");
  params.set("timestamp", String(now + 30000));
  assert.equal(ssv.settleReward(player, params, now + 30000).reviveGranted, true);
  player.adRewardsToday = 15;
  player.pendingAdRewards[nonce] = { placement: "upgrade_shortfall", createdAt: now + 30000 };
  params.set("transaction_id", "event3");
  assert.equal(ssv.settleReward(player, params, now + 30000).status, 429);
  assert.equal(player.coins, 250);
});

test("stale and unprepared SSV claims grant zero", () => {
  const player = { coins: 10, gems: 0 };
  const params = new URLSearchParams({ custom_data: "d".repeat(48), transaction_id: "event", timestamp: String(Date.now()) });
  assert.equal(ssv.settleReward(player, params).ok, false);
  assert.equal(player.coins, 10);
});

test("Android and server Astra & Bow catalogs have matching prices and effective campaign unlocks", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const candidates = [
    path.join(__dirname, "../../app/src/main/java/com/shreemangal/kuruwarriors/economy/EconomyModels.kt"),
    "/tmp/kuruwarrior/v43/app/src/main/java/com/shreemangal/kuruwarriors/economy/EconomyModels.kt"
  ];
  const ktPath = candidates.find(p => fs.existsSync(p));
  if (!ktPath) return; // Skip cross-repo parity check when deployed standalone on Railway
  const kotlin = fs.readFileSync(ktPath, "utf8");
  const rows = [...kotlin.matchAll(/AstraShopSpec\("([^"\n]+)",\s*"([^"\n]+)",\s*"([^"\n]+)",\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*(\d+))?\)/g)].map(m => ({ id:m[1], name:m[2], tier:m[3], unlockLevel:+m[4], coinPrice:+m[5], bundle3Price:+m[6], maxCarry:+m[7], gemPrice:m[8] ? +m[8] : 0 }));
  assert.equal(rows.length, 28);
  const milestones = require("../data/catalog").MAHASTRA_UNLOCK_STAGE;
  assert.deepEqual(require("../data/catalog").ASTRA_SHOP, rows.map(row => ({ ...row, unlockLevel: milestones[row.id] || row.unlockLevel })));
  assert.equal(require("../data/catalog").CUSTOM_GEAR_BOWS.length, 10);
  assert.deepEqual(Object.keys(require("../data/catalog").STARTER_INVENTORY).sort(), ["agni", "naga", "parvata", "varuna", "vayu"]);
});
