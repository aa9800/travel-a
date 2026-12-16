import assert from "node:assert/strict";
import { test } from "node:test";
import { isDayFixed, isLodgingCategoryKey, LODGING_CATEGORY_KEY } from "./stopRules.js";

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
