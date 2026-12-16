import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlannerStop } from "@travel/shared";
import type { PlannerRouteSegment } from "@/lib/tripsApi";
import { buildRouteBriefing, buildServerBriefingLines, dropRepeatedWalkNotes, getStartKind, narrowUnscheduledToStops } from "./routeBriefing.ts";

const stop = (id: string, travelMinutes: number, distanceKm: number) =>
  ({ id, name: id, travelMinutes, distanceKm }) as PlannerStop;

const segment = (label: string, travelMinutes: number, distanceKm: number) =>
  ({ id: label, label, mode: "car", travelMinutes, distanceKm, path: [] }) as PlannerRouteSegment;

test("sums the day's segments and picks the longest leg by time", () => {
  const briefing = buildRouteBriefing({
    stops: [stop("A", 0, 0), stop("B", 0, 0)],
    routeSegments: [segment("S → A", 20, 8.5), segment("A → B", 55, 31.2)],
    startPoint: { name: "Hotel", address: "", lat: 1, lng: 1 },
    startKind: "carryOver",
  });

  assert.equal(briefing.stopCount, 2);
  assert.equal(briefing.travel?.minutes, 75);
  assert.ok(Math.abs((briefing.travel?.distanceKm ?? 0) - 39.7) < 1e-9);
  assert.deepEqual(briefing.longestLeg, { label: "A → B", distanceKm: 31.2, minutes: 55 });
  assert.deepEqual(briefing.start, { name: "Hotel", kind: "carryOver" });
});

test("falls back to stop legs and skips the longest leg without segments", () => {
  const briefing = buildRouteBriefing({
    stops: [stop("A", 10, 2), stop("B", 30, 5)],
    routeSegments: [],
    startPoint: null,
    startKind: "start",
  });

  assert.deepEqual(briefing.travel, { distanceKm: 7, minutes: 40 });
  assert.equal(briefing.longestLeg, null);
  assert.equal(briefing.start, null);
});

test("does not name a longest leg when only one leg exists", () => {
  const briefing = buildRouteBriefing({
    stops: [stop("A", 0, 0)],
    routeSegments: [segment("S → A", 20, 8)],
    startPoint: { name: "Hotel", address: "", lat: 1, lng: 1 },
    startKind: "start",
  });

  assert.equal(briefing.longestLeg, null);
});

test("reports no travel when every leg is zero", () => {
  const briefing = buildRouteBriefing({
    stops: [stop("A", 0, 0)],
    routeSegments: [],
    startPoint: null,
    startKind: "start",
  });

  assert.equal(briefing.travel, null);
});

test("builds localized briefing lines from scheduler fields", () => {
  const line = { kind: "briefing" as const, day: 2, message: "기존 설명" };
  const notes = [
    { ...line, noteKind: "meal", details: { placeName: "Bistro", meal: "dinner", time: "17:30" } },
    { ...line, noteKind: "meal_missing", details: { count: 1 } },
    { ...line, noteKind: "wait", details: { placeName: "Bistro", reason: "dinner", time: "17:30", minutes: 169 } },
    { ...line, noteKind: "closed_day", details: { placeName: "Museum", closedWeekdays: [0, 6] } },
    { ...line, noteKind: "walk", details: { km: 2.56 } },
    { ...line, noteKind: "wait", details: { placeName: "Gallery", reason: "opening", time: "12:00", minutes: 32 } },
  ] as const;
  const unscheduled = { kind: "unscheduled" as const, stopIds: ["a", "b"], stopNames: ["A", "B"], message: "미배정" };

  assert.deepEqual(buildServerBriefingLines(notes, unscheduled, "en"), [
    { key: "planner.briefing.meal", params: { name: "Bistro", meal: "Dinner", time: "17:30" } },
    { key: "planner.briefing.mealMissing", params: { count: 1 } },
    { key: "planner.briefing.waitMeal", params: { name: "Bistro", meal: "dinner", time: "17:30", duration: "2 h 49 min" } },
    { key: "planner.briefing.closedDay", params: { name: "Museum", weekdays: "Monday and Sunday", day: 2 } },
    { key: "planner.briefing.walk", params: { km: "2.6" } },
    { key: "planner.briefing.waitOpening", params: { name: "Gallery", time: "12:00", duration: "32 min" } },
    { key: "planner.briefing.unscheduled", params: { names: "A and B" } },
  ]);
  const korean = buildServerBriefingLines(notes, unscheduled, "ko");
  assert.deepEqual(korean[2], { key: "planner.briefing.waitMeal", params: { name: "Bistro", meal: "저녁", time: "17:30", duration: "2시간 49분" } });
  assert.deepEqual(korean[3], { key: "planner.briefing.closedDay", params: { name: "Museum", weekdays: "월요일 및 일요일", day: 2 } });
});

test("retains a legacy briefing message and gives a count when unscheduled names are absent", () => {
  assert.deepEqual(buildServerBriefingLines(
    [{ kind: "briefing", day: 1, noteKind: "walk", message: "1일차 도보 합계 1.0km" }],
    { kind: "unscheduled", stopIds: ["a"], message: "미배정" },
    "ko",
  ), [
    { text: "1일차 도보 합계 1.0km" },
    { key: "planner.briefing.unscheduledCount", params: { count: 1 } },
  ]);
});

test("builds overtime and walking-cap lines, suggesting transit only when asked", () => {
  const line = { kind: "briefing" as const, day: 1, message: "기존 설명" };
  const notes = [
    { ...line, noteKind: "overtime", details: { endTime: "21:40", minutes: 40 } },
    { ...line, noteKind: "walk_over", details: { km: 9.24, capKm: 8, suggestTransit: true } },
    { ...line, noteKind: "walk_over", details: { km: 6.04, capKm: 5, suggestTransit: false } },
  ] as const;
  assert.deepEqual(buildServerBriefingLines(notes, null, "ko"), [
    { key: "planner.briefing.overtime", params: { time: "21:40", duration: "40분" } },
    { key: "planner.briefing.walkOverTransit", params: { km: "9.2", cap: "8.0" } },
    { key: "planner.briefing.walkOver", params: { km: "6.0", cap: "5.0" } },
  ]);
});

test("counts only placed stops and falls back to their legs", () => {
  const briefing = buildRouteBriefing({
    stops: [stop("A", 10, 2), stop("late", 99, 9), stop("B", 30, 5)],
    routeSegments: [],
    startPoint: null,
    startKind: "start",
    unscheduledIds: ["late"],
  });

  assert.equal(briefing.stopCount, 2);
  assert.deepEqual(briefing.travel, { distanceKm: 7, minutes: 40 });
});

test("narrows the trip-wide unscheduled list to the selected day's stops", () => {
  const unscheduled = {
    kind: "unscheduled" as const,
    stopIds: ["1", "2", "3"],
    stopNames: ["One", "Two", "Three"],
    message: "m",
  };
  const day = [stop("1", 0, 0), stop("5", 0, 0), stop("3", 0, 0)];

  assert.deepEqual(narrowUnscheduledToStops(unscheduled, day), {
    ...unscheduled, stopIds: ["1", "3"], stopNames: ["One", "Three"],
  });
  assert.equal(narrowUnscheduledToStops(unscheduled, [stop("9", 0, 0)]), null);
  assert.equal(narrowUnscheduledToStops(null, day), null);
  assert.deepEqual(
    narrowUnscheduledToStops({ ...unscheduled, stopNames: undefined }, day)?.stopNames,
    undefined,
  );
});

test("builds a reservation wait line instead of reading a missing meal key", () => {
  const note = {
    kind: "briefing" as const, day: 2, message: "기존 설명", noteKind: "wait" as const,
    details: { placeName: "Bistro", reason: "reservation" as const, time: "13:00", minutes: 45 },
  };
  assert.deepEqual(buildServerBriefingLines([note], null, "en"), [
    { key: "planner.briefing.waitReservation", params: { name: "Bistro", time: "13:00", duration: "45 min" } },
  ]);
  assert.deepEqual(buildServerBriefingLines([note], null, "ko"), [
    { key: "planner.briefing.waitReservation", params: { name: "Bistro", time: "13:00", duration: "45분" } },
  ]);
});

test("names the stop and time when a reservation time lock was not applied", () => {
  const note = {
    kind: "briefing" as const,
    day: 2,
    stopId: "x",
    message: "기존 설명",
    noteKind: "fixed_time_ignored" as const,
    details: { placeName: "Bistro", time: "23:30" },
  };
  assert.deepEqual(buildServerBriefingLines([note], null, "ko"), [
    { key: "planner.briefing.fixedTimeIgnored", params: { name: "Bistro", time: "23:30" } },
  ]);
});

test("a day starts at the previous night's lodging, else where the previous day ended", () => {
  const point = { name: "Hotel", address: "", lat: 1, lng: 1 };
  assert.equal(getStartKind(1, { ...point, kind: "lodging" }), "start");
  assert.equal(getStartKind(2, { ...point, kind: "lodging" }), "lodging");
  assert.equal(getStartKind(2, { ...point, kind: "carryOver" }), "carryOver");
  assert.equal(getStartKind(2, point), "start");
  assert.equal(getStartKind(2, null), "start");
});

test("names the lodging the day ends at, only when the server gives one", () => {
  const base = { stops: [stop("A", 5, 1)], routeSegments: [], startPoint: null, startKind: "lodging" as const };
  assert.deepEqual(
    buildRouteBriefing({ ...base, endPoint: { name: "Inn", address: "", lat: 1, lng: 1, kind: "lodging" } }).end,
    { name: "Inn" },
  );
  assert.equal(buildRouteBriefing(base).end, null);
});

test("a day with no visits has nothing to brief, not even its start point", () => {
  const briefing = buildRouteBriefing({
    stops: [],
    routeSegments: [],
    startPoint: { name: "Hotel", address: "", lat: 1, lng: 1 },
    startKind: "start",
  });

  assert.equal(briefing.start, null);
  assert.equal(briefing.end, null);
});

test("drops the walking total only when it repeats the day's whole travel distance", () => {
  const walk = (km: number) => ({ kind: "briefing" as const, day: 1, message: "", noteKind: "walk" as const, details: { km } });
  const meal = { kind: "briefing" as const, day: 1, message: "", noteKind: "meal_missing" as const, details: { count: 1 } };
  const notes = [walk(6.08), meal];
  // An all-walking day: the walk total is the travel total shown one line above.
  assert.deepEqual(dropRepeatedWalkNotes(notes, { distanceKm: 6.1, minutes: 74 }), [meal]);
  // A driving day with a short walk keeps it, and so does a day without travel figures.
  assert.deepEqual(dropRepeatedWalkNotes(notes, { distanceKm: 18.4, minutes: 50 }), notes);
  assert.deepEqual(dropRepeatedWalkNotes(notes, null), notes);
});
