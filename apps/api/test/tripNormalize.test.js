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

test("a stored lodging time lock is ignored on read and dropped on save", async () => {
  const { resolveStopLocks, stopTimeLock } = await import("../src/modules/trips/tripRouteInputs.js");
  const { mapStop } = await import("../src/modules/trips/tripDetailView.js");
  assert.equal(stopTimeLock({ category_key: "lodging", time_locked: 1 }), 0);
  assert.equal(stopTimeLock({ category_key: "food", time_locked: 1 }), 1);
  assert.deepEqual(resolveStopLocks({ timeLocked: 1 }, null, "lodging"), { dayLocked: 0, timeLocked: 0 });
  assert.deepEqual(resolveStopLocks({}, { dayLocked: 0, timeLocked: 1 }, "food"), { dayLocked: 1, timeLocked: 1 });
  const row = mapStop({ id: 1, category_key: "lodging", day_locked: 1, time_locked: 1, map_x: 0, map_y: 0 });
  assert.equal(row.timeLocked, 0);
  assert.equal(row.dayLocked, 1);
});
