"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("JSON transactions roll back declined/failed writes and recover their player lock", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kuru-db-test-"));
  process.env.DATA_DIR = dir;
  process.env.DATABASE_URL = "";
  const db = require("../db");
  t.after(async () => {
    await db.closeDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await db.initDb();
  await db.savePlayer({ playerId: "transaction-test", coins: 100, inventory: { agni: 5 } });
  await db.mutatePlayer("transaction-test", player => {
    player.coins = 0;
    player.inventory.agni = 0;
    return { save: false, result: "declined" };
  });
  assert.equal((await db.getPlayerById("transaction-test")).coins, 100);
  assert.equal((await db.getPlayerById("transaction-test")).inventory.agni, 5);

  await assert.rejects(db.mutatePlayer("transaction-test", player => {
    player.coins = 0;
    throw new Error("mutation failed");
  }), /mutation failed/);
  assert.equal((await db.getPlayerById("transaction-test")).coins, 100);

  await Promise.all(Array.from({ length: 8 }, () => db.mutatePlayer("transaction-test", async player => {
    await new Promise(resolve => setImmediate(resolve));
    player.coins -= 1;
    return { save: true, result: player.coins };
  })));
  assert.equal((await db.getPlayerById("transaction-test")).coins, 92);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "db.json"), "utf8"));
  assert.equal(saved.players["transaction-test"].coins, 92);
});
