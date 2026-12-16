import assert from "node:assert/strict";
import { test } from "node:test";
import { effectiveTimeLock, isDayFixed, isLodgingCategoryKey, LODGING_CATEGORY_KEY } from "./stopRules.js";

test("only the lodging category key is a lodging", () => {
  assert.equal(LODGING_CATEGORY_KEY, "lodging");
  assert.equal(isLodgingCategoryKey("lodging"), true);
  assert.equal(isLodgingCategoryKey("cafe"), false);
  assert.equal(isLodgingCategoryKey(undefined), false);
});

test("a day is fixed for a lodging, a day pin or a reserved time", () => {
  assert.equal(isDayFixed("lodging", 0, 0), true);
  assert.equal(isDayFixed("cafe", 1, 0), true);
  assert.equal(isDayFixed("cafe", 0, 1), true);
  assert.equal(isDayFixed("cafe", 0, 0), false);
  assert.equal(isDayFixed("cafe", undefined, undefined), false);
});

test("a lodging never carries a reserved time; other stops keep their flag", () => {
  assert.equal(effectiveTimeLock("lodging", 1), 0);
  assert.equal(effectiveTimeLock("food", 1), 1);
  assert.equal(effectiveTimeLock("food", 0), 0);
  assert.equal(effectiveTimeLock(undefined, 1), 1);
});
