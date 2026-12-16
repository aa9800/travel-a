import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyStopSchedule,
  findStopMissingReservationTime,
  stopDayChange,
  stopTimeLockChange,
} from "./setupStopSchedule.ts";

const base = { categoryKey: "activity" as const, time: "11:30" };
const stops = [
  { ...base, id: "a", dayNumber: 1, dayLocked: 1 as const, stopOrder: 1 },
  { ...base, id: "b", dayNumber: 2, dayLocked: 1 as const, stopOrder: 1 },
  { ...base, id: "c", dayNumber: 2, dayLocked: 1 as const, stopOrder: 2 },
];

test("[auto] releases the time lock and the manual time mode together", () => {
  assert.deepEqual(stopDayChange(null), { dayNumber: undefined, dayLocked: 0, timeLocked: 0, visitTimeMode: "auto" });
});

test("picking a day leaves the time lock and the time mode as they are", () => {
  assert.deepEqual(stopDayChange(2), { dayNumber: 2, dayLocked: 1 });
});

test("locking a time switches to manual mode, unlocking back to auto, and the day pin stays", () => {
  assert.deepEqual(stopTimeLockChange(stops[0], true), {
    timeLocked: 1, dayLocked: 1, dayNumber: 1, time: "11:30", visitTimeMode: "manual",
  });
  assert.deepEqual(stopTimeLockChange(stops[0], false), { timeLocked: 0, visitTimeMode: "auto" });
});

test("moving a stop to another day puts it last in that day and marks travel pending", () => {
  const next = applyStopSchedule(stops, "a", stopDayChange(2), 3);
  assert.deepEqual(next.find((stop) => stop.id === "a"), {
    ...stops[0], dayNumber: 2, dayLocked: 1, stopOrder: 3, travelPending: true,
  });
  assert.equal(next[1], stops[1]);
});

test("a change that keeps the day keeps the order and travel state", () => {
  const next = applyStopSchedule(stops, "b", stopTimeLockChange(stops[1], true), 3);
  assert.deepEqual(next[1], { ...stops[1], timeLocked: 1, time: "11:30", visitTimeMode: "manual" });
});

test("a time-locked stop without a valid HH:MM time is reported before saving", () => {
  assert.equal(findStopMissingReservationTime(stops), undefined);
  assert.equal(findStopMissingReservationTime([{ ...stops[0], timeLocked: 1, time: "11:30" }]), undefined);
  const empty = { ...stops[1], timeLocked: 1 as const, time: "" };
  assert.equal(findStopMissingReservationTime([stops[0], empty]), empty);
  assert.equal(findStopMissingReservationTime([{ ...stops[0], time: "" }]), undefined);
});
