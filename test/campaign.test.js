"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const catalog = require("../data/catalog");
const exported = require("../data/campaign-levels.json");

test("campaign export contains all 250 stages, five arcs and correct Mahastra milestones", () => {
  const stages = catalog.CAMPAIGN_LEVELS;
  assert.equal(stages.length, 250);
  assert.deepEqual(stages.map(s => s.level), Array.from({ length: 250 }, (_, i) => i + 1));
  assert.deepEqual([1, 2, 3, 4, 5].map(act => stages.filter(s => s.act === act).length), [30, 35, 40, 45, 100]);
  for (const [id, stage] of Object.entries(catalog.MAHASTRA_UNLOCK_STAGE)) {
    assert.equal(stages[stage - 1].bonusAstraId, id);
    assert.equal(stages[stage - 1].isBoss, true);
    assert.equal(stages.find(s => s.bonusAstraId === id).level, stage);
  }
  const astraIds = new Set(catalog.ASTRA_SHOP.map(a => a.id));
  for (const stage of stages) {
    assert.ok(stage.bonusAstraId === null || astraIds.has(stage.bonusAstraId));
    for (const field of ["firstClearCoins", "replayCoins", "firstClearGems", "xpReward", "bonusAstraQty"]) {
      assert.ok(Number.isInteger(stage[field]) && stage[field] >= 0, `Invalid ${field} at stage ${stage.level}`);
    }
  }
});

test("campaign export is current with the Android campaign source", t => {
  const sourcePath = path.join(__dirname, "../../app/src/main/java/com/shreemangal/kuruwarriors/data/CampaignSagaCatalog.kt");
  if (!fs.existsSync(sourcePath)) return t.skip("Android repository is not available in this checkout");
  const source = fs.readFileSync(sourcePath, "utf8").replace(/\r\n/g, "\n");
  const digest = crypto.createHash("sha256").update(source).digest("hex");
  assert.equal(exported.sourceSha256, digest, "Run scripts/export-android-campaign.ps1 to refresh the campaign export");
});
