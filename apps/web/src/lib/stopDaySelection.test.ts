import assert from "node:assert/strict";
import { test } from "node:test";
import { getStopDisplayDay, selectStopDay, toStopDayPayload } from "./stopDaySelection.ts";

test("a day chip stores the chosen day and locks it", () => {
  const stop = { categoryKey: "activity" as const, ...selectStopDay(3) };
  assert.equal(getStopDisplayDay(stop, 3), 3);
  assert.deepEqual(toStopDayPayload(stop, 3), { dayNumber: 3, dayLocked: 1 });
});

test("the automatic chip clears the lock and waits for an assignment", () => {
  const stop = { categoryKey: "activity" as const, ...selectStopDay(3), ...selectStopDay(null) };
  assert.equal(getStopDisplayDay(stop, 3), undefined);
  assert.deepEqual(toStopDayPayload(stop, 3), { dayNumber: 1, dayLocked: 0 });
  assert.equal(getStopDisplayDay({ ...stop, dayNumber: 2 }, 3), 2);
});

test("shortening a trip leaves locks visible and clears obsolete automatic assignments", () => {
  assert.equal(getStopDisplayDay({ categoryKey: "activity", dayNumber: 3, dayLocked: 1 }, 2), 3);
  assert.equal(getStopDisplayDay({ categoryKey: "activity", dayNumber: 3, dayLocked: 0 }, 2), undefined);
  assert.equal(getStopDisplayDay({ categoryKey: "lodging", dayNumber: 3 }, 2), 3);
  assert.equal(getStopDisplayDay({ categoryKey: "lodging" }, 2), 1);
});
