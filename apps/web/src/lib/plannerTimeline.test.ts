import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlannerStop } from "@travel/shared";
import type { PlannerRouteSegment } from "@/lib/tripsApi";
import { buildTimelineLegs, getVisitStops, type TimelineStop } from "./plannerTimeline.ts";

const stop = (id: string, time: string, fields: Partial<TimelineStop> = {}) =>
  ({ id, time, stayMinutes: 60, travelMinutes: 0, ...fields }) as PlannerStop;

const segment = (id: string, mode: string, travelMinutes = 10): PlannerRouteSegment =>
  ({ id, mode, travelMinutes, label: id, distanceKm: 0, path: [] });

test("subtracts travel from the gap after departure and links the next stop's dinner wait", () => {
  const [leg] = buildTimelineLegs(
    [stop("a", "13:00", { departureTime: "14:20" }), stop("b", "17:19", { travelMinutes: 5 })],
    [segment("a-b", "walk")],
    [{ kind: "briefing", noteKind: "wait", day: 1, stopId: "b", message: "대기", details: { placeName: "B", time: "17:19", minutes: 169, reason: "dinner" } }],
  );
  assert.deepEqual(leg.freeTime, { minutes: 169, meal: "dinner" });
});

test("uses the next stop's incoming travel without a segment and requires more than 30 minutes", () => {
  const start = stop("a", "12:00", { travelMinutes: 40 });
  const [exact] = buildTimelineLegs([start, stop("b", "13:37", { travelMinutes: 7 })], []);
  const [over] = buildTimelineLegs([start, stop("b", "13:38", { travelMinutes: 7 })], []);
  assert.equal(exact.freeTime, null);
  assert.deepEqual(over.freeTime, { minutes: 31 });
});

test("ignores unplaced stops and invalid or backwards times", () => {
  const start = stop("a", "12:00");
  const [unplaced] = buildTimelineLegs([start, stop("b", "16:00")], [], [], ["b"]);
  const [invalid] = buildTimelineLegs([start, stop("b", "14:90")], []);
  const [backwards] = buildTimelineLegs([start, stop("b", "01:00")], []);
  assert.equal(unplaced.freeTime, null);
  assert.equal(invalid.freeTime, null);
  assert.equal(backwards.freeTime, null);
});

test("shows parking only for a car arrival followed by a walk from the same stop", () => {
  const stops = [stop("a", "12:00"), stop("b", "13:10"), stop("c", "14:20")];
  const walking = buildTimelineLegs(stops, [segment("a-b", "walk"), segment("b-c", "walk")]);
  const car = buildTimelineLegs(stops, [segment("a-b", "car"), segment("b-c", "walk")]);
  const bus = buildTimelineLegs(stops, [segment("start-a", "bus"), segment("a-b", "walk")]);
  const anchoredCar = buildTimelineLegs(stops, [segment("start-a", "car"), segment("a-b", "walk")]);
  assert.deepEqual(walking.map(({ parkAndWalk }) => parkAndWalk), [false, false, false]);
  assert.deepEqual(car.map(({ parkAndWalk }) => parkAndWalk), [false, true, false]);
  assert.equal(bus[0].parkAndWalk, false);
  assert.equal(anchoredCar[0].parkAndWalk, true);
  assert.equal(anchoredCar[1].segment, undefined);
});

test("uses the stored meal label for a legacy meal wait and keeps an opening wait generic", () => {
  const stops = [stop("a", "12:00"), stop("b", "17:30")];
  const note = { kind: "briefing" as const, day: 1, stopId: "b" };
  const meal = { ...note, noteKind: "meal" as const, message: "1일차 저녁: B 17:30" };
  const [legacy] = buildTimelineLegs(stops, [], [meal, { ...note, noteKind: "wait", message: "B 식사 시간(17:30)까지 270분 대기" }]);
  const [opening] = buildTimelineLegs(stops, [], [meal, { ...note, noteKind: "wait", message: "B 개점(17:30)까지 270분 대기" }]);
  assert.deepEqual(legacy.freeTime, { minutes: 270, meal: "dinner" });
  assert.deepEqual(opening.freeTime, { minutes: 270 });
});

test("places incoming travel times between the correct visit cards, skipping unplaced stops", () => {
  const stops = [
    stop("a", "10:00", { travelMinutes: 0 }),
    stop("b", "11:08", { travelMinutes: 8 }),
    stop("unplaced", "10:00"),
    stop("c", "12:23", { travelMinutes: 15 }),
  ];
  const legs = buildTimelineLegs(stops, [], [], ["unplaced"]);
  assert.deepEqual(legs.slice(0, 3).map(({ travelMinutes }) => travelMinutes), [8, 15, null]);
});

test("does not show a leg to a stop whose travel is not calculated yet", () => {
  const stops = [
    stop("a", "10:00", { travelMinutes: 0 }),
    stop("new", "자동 배정", { travelMinutes: 0, travelPending: true }),
  ];
  assert.equal(buildTimelineLegs(stops, [])[0].travelMinutes, null);
  assert.equal(buildTimelineLegs(stops, [segment("a-new", "car", 12)])[0].travelMinutes, 12);
});

test("lists only the placed stops as visits", () => {
  const stops = [stop("a", "10:00"), stop("x", "10:00"), stop("b", "11:00")];
  assert.deepEqual(getVisitStops(stops, ["x"]).map(({ id }) => id), ["a", "b"]);
});
