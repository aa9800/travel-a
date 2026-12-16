import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeTime } from "../src/modules/trips/tripNormalize.js";

test("normalizeTime keeps a real HH:MM and falls back for anything else", () => {
  assert.equal(normalizeTime(" 09:05 ", "10:00"), "09:05");
  assert.equal(normalizeTime("23:59", "10:00"), "23:59");
  assert.equal(normalizeTime("00:00", "10:00"), "00:00");
  // A clock time that does not exist is rejected like a malformed one (2026-12-16).
  for (const value of ["24:00", "99:99", "12:60", "9:30", "", null, 930]) {
    assert.equal(normalizeTime(value, "10:00"), "10:00", String(value));
  }
});
