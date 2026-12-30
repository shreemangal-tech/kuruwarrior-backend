"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("isolated HTTP guest auth, wallet integrity and room privacy", { timeout: 20000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kuru-backend-test-"));
  // No production database, credentials, or network mutations are used.
  const child = spawn(process.execPath, [path.join(__dirname, "../server.js")], {
    env: { ...process.env, PORT: "0", DATABASE_URL: "", DATA_DIR: dir, ADMOB_REWARDED_AD_UNIT_IDS: "",
      MIN_VERSION_CODE: "402", LATEST_VERSION_CODE: "402", LATEST_VERSION_NAME: "0.0.6" },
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
  const obsolete = await call("/api/app/version?versionCode=401");
  assert.equal(obsolete.status, 200);
  assert.equal(obsolete.body.updateRequired, true);
  assert.equal(obsolete.body.updateAvailable, true);
  assert.equal(obsolete.body.latestVersionName, "0.0.6");
  const current = await call("/api/app/version?versionCode=402");
  assert.equal(current.body.updateRequired, false);
  assert.equal(current.body.updateAvailable, false);
  assert.equal((await call("/api/app/version?versionCode=403")).body.updateRequired, false);
  const credentials = { deviceId: id, playerName: "Test Hero", installationCredential: "a".repeat(64) };
  const login = await call("/api/auth/guest", credentials);
  assert.equal(login.status, 200);
  assert.equal(login.body.profile.guestCredentialHash, undefined);
  assert.equal(login.body.profile.battleDeckAstraIds.length, 5);
  const token = login.body.token;
  assert.equal((await call("/api/auth/guest", { ...credentials, installationCredential: "b".repeat(64) })).status, 403);
  assert.equal((await call("/api/auth/guest", { deviceId: id })).status, 400);
  assert.equal((await call("/api/player/profile", null, null, { "X-Device-Id": id })).status, 401);
  assert.equal((await call("/api/auth/guest", credentials)).status, 200);
  const leaderboard = await call("/api/leaderboard");
  assert.equal(leaderboard.body.leaderboard[0].playerId, undefined);
  assert.equal(leaderboard.body.leaderboard[0].deviceId, undefined);
  assert.equal((await call("/api/rooms/stats")).body.rooms, undefined);
  await call("/api/player/sync", { coins: 5000000, gems: 100000, trophies: 50000, stageStars: { "24": 3 } }, token);
  const profile = (await call("/api/player/profile", null, token)).body.profile;
  assert.equal(profile.coins, login.body.profile.coins);
  assert.equal(profile.gems, login.body.profile.gems);
  assert.equal(profile.trophies, 0);
  for (const route of ["/api/battle/quick-duel", "/api/battle/matsya", "/api/campaign/complete", "/api/ads/reward"]) {
    assert.equal((await call(route, { victory: true, isRankedPvp: true, score: 25000 }, token)).status, 409);
  }
  assert.equal((await call("/api/ads/prepare", { placement: "bonus_gems" }, token)).status, 503);
  assert.equal((await call("/api/ads/ssv?signature=forged&key_id=1")).status, 503);
  const after = (await call("/api/player/profile", null, token)).body.profile;
  assert.equal(after.coins, profile.coins);
  assert.equal(after.gems, profile.gems);
  const claims = await Promise.all(Array.from({ length: 8 }, () => call("/api/daily/claim", {}, token)));
  assert.equal(claims.filter(result => result.status === 200).length, 1);
  assert.equal(claims.filter(result => result.status === 400).length, 7);
  const daily = claims.find(result => result.status === 200).body;
  const dailySpec = require("../data/catalog").DAILY_REWARDS[0];
  const astraSpec = require("../data/catalog").ASTRA_SHOP.find(astra => astra.id === dailySpec.astraId);
  const conversion = Math.max(50, Math.round(astraSpec.coinPrice * 0.5)) * dailySpec.qty;
  assert.equal(daily.dailyReward.astraId, null);
  assert.equal(daily.dailyReward.qty, 0);
  assert.equal(daily.dailyReward.convertedCoins, conversion);
  assert.equal(daily.profile.coins, profile.coins + dailySpec.coins + conversion);
  const chest = await call("/api/chest/buy-swarna", { gemCost: 1 }, token);
  assert.equal(chest.status, 200);
  assert.equal(chest.body.profile.gems, profile.gems + claims.find(result => result.status === 200).body.dailyReward.gems - 12);
  assert.equal(chest.body.profile.pendingSwarnaChests, 1);
  const opened = await call("/api/chest/open", {}, token);
  assert.equal(opened.body.profile.pendingSwarnaChests, 0);
  assert.equal(opened.body.chest.astraId, null);
  const WebSocket = require("ws");
  const host = new WebSocket(`ws://127.0.0.1:${port}/ws?room=ABCDE&role=host`);
  t.after(() => host.terminate());
  await new Promise((resolve, reject) => { host.once("open", resolve); host.once("error", reject); });
  const attacker = new WebSocket(`ws://127.0.0.1:${port}/ws?room=ABCDE&role=host`);
  const closed = await new Promise((resolve, reject) => { attacker.once("close", resolve); attacker.once("error", reject); });
  assert.equal(closed, 1008);
  assert.equal(host.readyState, WebSocket.OPEN);
  const stats = await call("/api/rooms/stats");
  assert.equal(stats.body.activeRooms, 1);
  assert.equal(JSON.stringify(stats.body).includes("ABCDE"), false);
  // Verified 30-stage health + server-issued matchToken progression + single-use replay rejection + hero stage lock
  const health = await call("/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.campaignLevels, 30);
  const lockedHero = await call("/api/shop/unlock-hero", { heroId: "bhishma", useGems: false }, token);
  assert.equal(lockedHero.status, 403);
  const lockedStageStart = await call("/api/match/start", { mode: "campaign", stage: 5 }, token);
  assert.equal(lockedStageStart.status, 403);
  const startRes = await call("/api/match/start", { mode: "campaign", stage: 1 }, token);
  assert.equal(startRes.status, 200);
  assert.ok(startRes.body.matchToken);
  const completeRes = await call("/api/campaign/complete", { matchToken: startRes.body.matchToken, stage: 1, victory: true, hpRatio: 0.9, headshots: 2, astrasInvoked: 3 }, token);
  assert.equal(completeRes.status, 200);
  assert.equal(completeRes.body.stars, 3);
  assert.equal(completeRes.body.profile.highestUnlockedStage, 2);
  assert.equal(completeRes.body.profile.activeMatchSessions, undefined);
  // Single-use replay must be rejected with 409
  const replayRes = await call("/api/campaign/complete", { matchToken: startRes.body.matchToken, stage: 1, victory: true, hpRatio: 0.9 }, token);
  assert.equal(replayRes.status, 409);

});
