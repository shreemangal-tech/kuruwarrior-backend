"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("isolated HTTP guest auth, V4.8.3 finite Astra/Normal/Bow economy, wallet integrity and room privacy", { timeout: 20000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kuru-backend-test-"));
  const child = spawn(process.execPath, [path.join(__dirname, "../server.js")], {
    env: { ...process.env, PORT: "0", DATABASE_URL: "", DATA_DIR: dir, ADMOB_REWARDED_AD_UNIT_IDS: "" },
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true
  });
  t.after(() => { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", data => { output += data; const match = output.match(/http:\/\/0\.0\.0\.0:(\d+)/); if (match) resolve(Number(match[1])); });
    child.once("error", reject);
    child.once("exit", code => reject(new Error("Local backend exited " + code)));
  });
  const call = async (route, body, token, extraHeaders = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}), ...extraHeaders },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: response.status, body: await response.json() };
  };
  const id = "local-test-player";
  const credentials = { deviceId: id, playerName: "Test Hero", installationCredential: "a".repeat(64) };
  const login = await call("/api/auth/guest", credentials);
  assert.equal(login.status, 200);
  assert.equal(login.body.profile.guestCredentialHash, undefined);
  assert.equal(login.body.profile.battleDeckAstraIds.length, 5);
  // V47.16+: Starter-5 Astras start with 5 charges; non-starter Astras start at 0
  assert.equal(login.body.profile.astraInventory.agni, 5);
  assert.equal(login.body.profile.astraInventory.naga, 5);
  assert.equal(login.body.profile.astraInventory.garuda || 0, 0);
  const token = login.body.token;
  assert.equal((await call("/api/auth/guest", { ...credentials, installationCredential: "b".repeat(64) })).status, 403);
  assert.equal((await call("/api/auth/guest", { deviceId: id })).status, 400);
  assert.equal((await call("/api/player/profile", null, null, { "X-Device-Id": id })).status, 401);
  assert.equal((await call("/api/auth/guest", credentials)).status, 200);

  // V4.8.3 Catalog & Version checks
  const ver = await call("/api/app/version?versionCode=487");
  assert.equal(ver.body.latestVersionCode, 496);
  assert.equal(ver.body.latestVersionName, "4.8.3");
  const cat = await call("/api/shop/catalog");
  assert.equal(cat.body.astras.length, 28);
  assert.equal(cat.body.bows.length, 10);

  // V47.16+: Finite Astra buy & consume + Normal Arrow upgrade
  assert.equal((await call("/api/battle/consume-astra", { astraId: "garuda" }, token)).status, 400); // 0 stock
  const consumedAgni = await call("/api/battle/consume-astra", { astraId: "agni" }, token);
  assert.equal(consumedAgni.status, 200);
  assert.equal(consumedAgni.body.remaining, 4);
  const consumedNormal = await call("/api/battle/consume-astra", { astraId: "normal" }, token);
  assert.equal(consumedNormal.status, 200);
  assert.equal(consumedNormal.body.unlimited, true);
  const boughtParjanya = await call("/api/shop/buy-astra", { astraId: "parjanya", qty: 1 }, token);
  assert.equal(boughtParjanya.status, 200);
  assert.equal(boughtParjanya.body.bought.cost, 90);
  assert.equal(boughtParjanya.body.bought.newStock, 1);
  const upgradedNormal = await call("/api/shop/upgrade-astra", { astraId: "normal" }, token);
  assert.equal(upgradedNormal.status, 200);
  assert.equal(upgradedNormal.body.newLevel, 2);
  assert.equal(upgradedNormal.body.cost, 100);

  // V4.8.3: 1-tap bow equip
  const equipBow = await call("/api/shop/equip-gear", { gearId: "shringa_bow" }, token);
  assert.equal(equipBow.status, 200);
  assert.equal(equipBow.body.profile.customHero.bowId, "shringa_bow");
  assert.equal(equipBow.body.profile.customHero.signatureDhanushId, "sharnga");
  assert.equal((await call("/api/shop/equip-gear", { gearId: "pinaka" }, token)).status, 403); // Not owned

  const leaderboard = await call("/api/leaderboard");
  assert.equal(leaderboard.body.leaderboard[0].playerId, undefined);
  assert.equal(leaderboard.body.leaderboard[0].deviceId, undefined);
  assert.equal((await call("/api/rooms/stats")).body.rooms, undefined);
  await call("/api/player/sync", { coins: 5000000, gems: 100000, trophies: 50000, stageStars: { "24": 3 } }, token);
  const profile = (await call("/api/player/profile", null, token)).body.profile;
  assert.equal(profile.coins, 350 - 90 - 100);
  // V47.19: Brahmandastra requires 50,000 coins or 80 Divya Gems (rejected for new player)
  assert.equal((await call("/api/shop/buy-astra", { astraId: "brahmanda", qty: 1 }, token)).status, 403);
  assert.equal((await call("/api/shop/buy-astra", { astraId: "brahmanda", useGems: true }, token)).status, 403);
  // V47.19: Yamadandastra costs 15 Divya Gems (verified on fresh guest with 15 starter gems)
  const guest2 = await call("/api/auth/guest", { deviceId: "dev_v4719_gem_test_0001", playerName: "GemTester", installationCredential: "c".repeat(64) });
  assert.equal(guest2.status, 200);
  const gemBuy = await call("/api/shop/buy-astra", { astraId: "yama", useGems: true }, guest2.body.token);
  assert.equal(gemBuy.status, 200);
  assert.equal(gemBuy.body.bought.gemCost, 15);
  assert.equal(gemBuy.body.profile.astraInventory.yama, 1);
  assert.equal(profile.trophies, 0);
  for (const route of ["/api/battle/quick-duel", "/api/battle/matsya", "/api/campaign/complete", "/api/ads/reward"]) {
    assert.equal((await call(route, { victory: true, isRankedPvp: true, score: 25000 }, token)).status, 409);
  }
  assert.equal((await call("/api/ads/prepare", { placement: "astra_refill" }, token)).status, 503);
  assert.equal((await call("/api/ads/ssv?signature=forged&key_id=1")).status, 503);

  // Unrecognized IDs and wrong boolean types must not corrupt the wallet.
  for (const badId of ["constructor", "__proto__", "toString"]) {
    for (const [route, field] of [["buy-astra", "astraId"], ["unlock-hero", "heroId"], ["upgrade", "upgradeId"]]) {
      assert.equal((await call("/api/shop/" + route, { [field]: badId }, token)).status, 404);
    }
    assert.equal((await call("/api/missions/claim", { missionId: badId }, token)).status, 404);
  }
  assert.equal((await call("/api/shop/buy-astra", { astraId: "agni", useGems: "false" }, token)).status, 400);
  assert.equal((await call("/api/player/profile", null, token)).body.profile.coins, profile.coins);

  // Daily Claim grants actual finite Agni Astra stock
  const claims = await Promise.all(Array.from({ length: 8 }, () => call("/api/daily/claim", {}, token)));
  assert.equal(claims.filter(result => result.status === 200).length, 1);
  assert.equal(claims.filter(result => result.status === 400).length, 7);
  const daily = claims.find(result => result.status === 200).body;
  const dailySpec = require("../data/catalog").DAILY_REWARDS[0];
  assert.equal(daily.dailyReward.astraId, dailySpec.astraId);
  assert.equal(daily.profile.astraInventory.agni, 4 + dailySpec.qty);
  assert.equal(daily.profile.coins, profile.coins + dailySpec.coins);

  const chest = await call("/api/chest/buy-swarna", { gemCost: 1 }, token);
  assert.equal(chest.status, 200);
  assert.equal(chest.body.profile.pendingSwarnaChests, 1);
  const opened = await call("/api/chest/open", {}, token);
  assert.equal(opened.body.profile.pendingSwarnaChests, 0);
  assert.ok(opened.body.chest.astraId !== null); // Drops an unlocked finite Astra

  const WebSocket = require("ws");
  const host = new WebSocket(`ws://127.0.0.1:${port}/ws?room=ABCDE&role=host`);
  t.after(() => host.terminate());
  await new Promise((resolve, reject) => { host.once("open", resolve); host.once("error", reject); });
  // Malformed JSON values must not crash either relay message handler.
  const pingAfterInvalid = socket => new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.on("message", raw => {
      const message = JSON.parse(raw.toString());
      if (message.type === "pong") resolve();
    });
    for (const value of ["null", "[]", "42", "true", "not-json"]) socket.send(value);
    socket.send(JSON.stringify({ type: "ping" }));
  });
  await pingAfterInvalid(host);
  const queued = new WebSocket(`ws://127.0.0.1:${port}/ws?mode=matchmake`);
  t.after(() => queued.terminate());
  await new Promise((resolve, reject) => { queued.once("open", resolve); queued.once("error", reject); });
  await pingAfterInvalid(queued);
  assert.equal((await call("/health")).status, 200);
  const attacker = new WebSocket(`ws://127.0.0.1:${port}/ws?room=ABCDE&role=host`);
  const closed = await new Promise((resolve, reject) => { attacker.once("close", resolve); attacker.once("error", reject); });
  assert.equal(closed, 1008);
  assert.equal(host.readyState, WebSocket.OPEN);
  const stats = await call("/api/rooms/stats");
  assert.equal(stats.body.activeRooms, 1);
  assert.equal(JSON.stringify(stats.body).includes("ABCDE"), false);
});
