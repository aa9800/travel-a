import assert from "node:assert/strict";
import { test } from "node:test";
import { findStopMissingReservationTime } from "./setupStopSchedule.ts";
import { getStopPin } from "./stopPin.ts";
import { isStopDayFixed, getStopDisplayDay } from "./stopDaySelection.ts";
import {
  getReservationTime,
  resolveManualStopTime,
  selectStopDayKeepingTime,
  selectStopTimeLock,
  toStopTimePayload,
} from "./stopTimeLock.ts";

const stop = { categoryKey: "restaurant" as const, time: "13:00", dayNumber: 2, dayLocked: 0 as const };

test("locking the time keeps the current time and also pins the day", () => {
  const locked = { ...stop, ...selectStopTimeLock(stop, true) };
  assert.deepEqual(selectStopTimeLock(stop, true), { timeLocked: 1, dayLocked: 1, dayNumber: 2, time: "13:00" });
  assert.equal(isStopDayFixed(locked), true);
  assert.equal(getStopDisplayDay(locked, 3), 2);
  assert.equal(getReservationTime(locked), "13:00");
  assert.deepEqual(toStopTimePayload(locked), { timeLocked: 1 });
});

test("locking an unplaced stop falls back to day 1 and a valid default time", () => {
  const auto = { categoryKey: "activity" as const, time: "자동 배정" };
  assert.deepEqual(selectStopTimeLock(auto, true), { timeLocked: 1, dayLocked: 1, dayNumber: 1, time: "10:00" });
});

test("unlocking the time keeps the day pin", () => {
  const locked = { ...stop, ...selectStopTimeLock(stop, true) };
  const released = { ...locked, ...selectStopTimeLock(locked, false) };
  assert.deepEqual(selectStopTimeLock(locked, false), { timeLocked: 0 });
  assert.equal(isStopDayFixed(released), true);
  assert.equal(getReservationTime(released), null);
  assert.deepEqual(toStopTimePayload(released), { timeLocked: 0 });
});

test("the automatic day chip also releases the time lock; a day chip keeps it", () => {
  const locked = { ...stop, ...selectStopTimeLock(stop, true) };
  const auto = { ...locked, ...selectStopDayKeepingTime(null) };
  assert.equal(auto.timeLocked, 0);
  assert.equal(auto.dayLocked, 0);
  assert.equal(isStopDayFixed(auto), false);
  const moved = { ...locked, ...selectStopDayKeepingTime(3) };
  assert.equal(moved.timeLocked, 1);
  assert.equal(moved.dayNumber, 3);
});

test("a malformed time is not shown as a reservation", () => {
  assert.equal(getReservationTime({ timeLocked: 1, time: "자동 배정" }), null);
  assert.equal(toStopTimePayload({}).timeLocked, 0);
});

test("a lodging's time lock left over from the form is never applied, checked or saved", () => {
  const lodging = { categoryKey: "lodging" as const, timeLocked: 1 as const, time: "", dayNumber: 1 };
  assert.equal(getReservationTime({ ...lodging, time: "09:00" }), null);
  assert.deepEqual(toStopTimePayload(lodging), { timeLocked: 0 });
  assert.equal(findStopMissingReservationTime([lodging]), undefined);
  assert.equal(getStopPin({ ...lodging, time: "09:00", dayLocked: 1 })?.kind, "day");
  // Switching back to a visit keeps the lock the user set.
  assert.deepEqual(toStopTimePayload({ ...lodging, categoryKey: "food" as const }), { timeLocked: 1 });
});

test("a manual time is kept only when its lock applies", () => {
  const manual = { visitTimeMode: "manual" as const, timeLocked: 1 as const, time: "09:00" };
  assert.equal(resolveManualStopTime(manual, "auto"), "09:00");
  assert.equal(resolveManualStopTime({ ...manual, categoryKey: "lodging" }, "auto"), "auto");
  assert.equal(resolveManualStopTime({ ...manual, visitTimeMode: "auto" as const }, "auto"), "auto");
  assert.equal(resolveManualStopTime({ ...manual, timeLocked: 0 as const }, "auto"), "auto");
});
