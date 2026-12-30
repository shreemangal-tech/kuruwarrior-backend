"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isAllowedAdUnit } = require("../admob-ssv");

test("SSV matches configured full IDs and Google's numeric unit suffix only", () => {
  const units = ["ca-app-pub-2497753999039691/8172105535"];
  assert.equal(isAllowedAdUnit(units[0], units), true);
  assert.equal(isAllowedAdUnit("8172105535", units), true);
  assert.equal(isAllowedAdUnit("1854109195", units), false);
  assert.equal(isAllowedAdUnit("ca-app-pub-999/8172105535", units), false);
  assert.equal(isAllowedAdUnit("", units), false);
});
