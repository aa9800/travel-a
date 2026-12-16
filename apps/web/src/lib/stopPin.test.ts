import assert from "node:assert/strict";
import { test } from "node:test";
import { getStopPin, getTimeOptions, joinTime, splitTime } from "./stopPin.ts";

const stop = { categoryKey: "restaurant" as const, time: "18:00", dayNumber: 2, dayLocked: 0 as const };

test("a free stop shows no pin", () => {
  assert.equal(getStopPin(stop), null);
});

test("a day-pinned stop shows its day", () => {
  assert.deepEqual(getStopPin({ ...stop, dayLocked: 1 }), { kind: "day", day: 2 });
});

test("lodging counts as day-pinned and falls back to day 1", () => {
  assert.deepEqual(getStopPin({ ...stop, categoryKey: "lodging", dayNumber: undefined }), { kind: "day", day: 1 });
});

test("a reservation wins over the day pin and carries the time once", () => {
  assert.deepEqual(getStopPin({ ...stop, dayLocked: 1, timeLocked: 1 }), { kind: "time", day: 2, time: "18:00" });
});

test("a time lock without a valid HH:MM falls back to the day pin", () => {
  assert.deepEqual(getStopPin({ ...stop, time: "", timeLocked: 1 }), { kind: "day", day: 2 });
});

test("time options are 24-hour, 5-minute steps, and keep an off-step current minute", () => {
  const { hours, minutes } = getTimeOptions("09:07");
  assert.equal(hours.length, 24);
  assert.equal(hours[0], "00");
  assert.equal(hours[23], "23");
  assert.deepEqual(minutes.slice(0, 3), ["00", "05", "07"]);
  assert.equal(minutes.length, 13);
  assert.equal(getTimeOptions("09:05").minutes.length, 12);
  assert.equal(getTimeOptions(null).minutes.length, 12);
});

test("split and join HH:MM", () => {
  assert.deepEqual(splitTime("18:30"), { hour: "18", minute: "30" });
  assert.deepEqual(splitTime(null), { hour: "", minute: "" });
  assert.equal(joinTime("07", "05"), "07:05");
});
