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

test("ad settlement is exactly once, bounded daily and revive bypasses coin cooldown", () => {
  const now = Date.now();
  const nonce = "c".repeat(48);
  const player = { coins: 10, gems: 0, pendingAdRewards: { [nonce]: { placement: "upgrade_shortfall", createdAt: now } } };
  const params = new URLSearchParams({ custom_data: nonce, transaction_id: "event1", timestamp: String(now) });
  assert.equal(ssv.settleReward(player, params, now).ok, true);
  assert.equal(player.coins, 110);
  assert.equal(ssv.settleReward(player, params, now).duplicate, true);
  assert.equal(player.coins, 110);
  player.pendingAdRewards[nonce] = { placement: "campaign_revive", createdAt: now };
  params.set("transaction_id", "event2");
  assert.equal(ssv.settleReward(player, params, now).reviveGranted, true);
  player.adRewardsToday = 15;
  player.pendingAdRewards[nonce] = { placement: "upgrade_shortfall", createdAt: now };
  params.set("transaction_id", "event3");
  assert.equal(ssv.settleReward(player, params, now).status, 429);
  assert.equal(player.coins, 110);
});

test("stale and unprepared SSV claims grant zero", () => {
  const player = { coins: 10, gems: 0 };
  const params = new URLSearchParams({ custom_data: "d".repeat(48), transaction_id: "event", timestamp: String(Date.now()) });
  assert.equal(ssv.settleReward(player, params).ok, false);
  assert.equal(player.coins, 10);
});

test("Server catalog integrity (30 stages, 28 Astras), Dockerfile completeness, and Android parity when present", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const catalog = require("../data/catalog");
  assert.equal(catalog.CAMPAIGN_LEVELS.length, 30);
  assert.equal(catalog.CAMPAIGN_LEVELS[29].level, 30);
  assert.equal(catalog.CAMPAIGN_LEVELS[29].act, 5);
  assert.equal(catalog.ASTRA_SHOP.length, 28);
  const dockerfile = fs.readFileSync(path.join(__dirname, "../Dockerfile"), "utf8");
  for (const requiredFile of ["db.js", "server.js", "security.js", "admob-ssv.js", "schema.sql", "package-lock.json"]) {
    assert.ok(dockerfile.includes(requiredFile), `Dockerfile must copy ${requiredFile}`);
  }
  const androidPath = process.env.ANDROID_ECONOMY_MODELS_PATH ||
    path.join(__dirname, "../../app/src/main/java/com/shreemangal/kuruwarriors/economy/EconomyModels.kt");
  if (fs.existsSync(androidPath)) {
    const kotlin = fs.readFileSync(androidPath, "utf8");
    const rows = [...kotlin.matchAll(/AstraShopSpec\("([^"\n]+)",\s*"([^"\n]+)",\s*"([^"\n]+)",\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)\)/g)].map(m => ({ id:m[1], name:m[2], tier:m[3], unlockLevel:+m[4], coinPrice:+m[5], bundle3Price:+m[6], maxCarry:+m[7] }));
    assert.equal(rows.length, 28);
    assert.deepEqual(catalog.ASTRA_SHOP, rows);
  }
});
