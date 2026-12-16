import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PREFS, LUNCH_WINDOW, OVERTIME_HARD_LIMIT_MINUTES, W_MEAL_TOO_SOON } from "./constants.js";
import { W_BAR_BEFORE_EVENING, mealFitFor, mealWaitStart, scheduleOrderedTrip, scheduleTrip } from "./index.js";
import { buildMealSlots, inWindow, mealWindow } from "./meals.js";
import { buildModel } from "./model.js";
import { evaluateDay } from "./objective.js";
import { createRandom } from "./random.js";
import { simulateDay } from "./simulate.js";

function day(weekday = 0, startMinute = 600, endMinute = 1260) {
  return { date: `2027-01-0${4 + weekday}`, weekday, startMinute, endMinute };
}

function profile(openingHours, mealFit = []) {
  return { hoursKnown: true, openingHours, mealFit };
}

function inputFor(stops, options = {}) {
  const {
    days = [day()],
    startPoint = null,
    mode = "walk",
    prefs = {},
    leg = () => 0,
    walked,
  } = options;
  const ids = stops.map(({ id }) => String(id));
  if (startPoint) ids.unshift("start");
  const table = (value) => ids.map((from) => ids.map((to) => (from === to ? 0 : value(from, to))));
  return {
    days,
    startPoint,
    mode,
    stops: stops.map((stop) => ({
      lat: 37.5,
      lng: 127,
      categoryKey: "attraction",
      profile: null,
      stayMinutes: 30,
      ...stop,
    })),
    matrix: {
      ids,
      minutes: table(leg),
      km: table((from, to) => leg(from, to) / 12),
      ...(walked && { walkKm: table(walked) }),
    },
    prefs: { seed: 1, ...prefs },
  };
}

function assertPartition(input, result) {
  const ids = result.days
    .flatMap(({ stops }) => stops.map(({ id }) => id))
    .concat(result.unscheduled);
  assert.deepEqual(ids.slice().sort(), input.stops.map(({ id }) => id).sort());
  assert.equal(new Set(ids).size, ids.length);
}

function assertReplay(input, result) {
  const { matrix } = input;
  const { lunchMinute, dinnerMinute } = { ...DEFAULT_PREFS, ...input.prefs };
  const lunchWindow = mealWindow(lunchMinute, LUNCH_WINDOW);
  const walked = matrix.walkKm ?? (input.mode === "walk" ? matrix.km : null);
  const byId = new Map(input.stops.map((stop) => [stop.id, stop]));
  let previous = input.startPoint ? matrix.ids.indexOf("start") : -1;
  let totalTravel = 0;
  let totalWalk = 0;
  result.days.forEach(({ stops }, dayIndex) => {
    const { startMinute, endMinute, weekday } = input.days[dayIndex];
    let clock = startMinute;
    let dailyWalk = 0;
    let hasLunch = false;
    for (const [position, visit] of stops.entries()) {
      const stop = byId.get(visit.id);
      const index = matrix.ids.indexOf(String(visit.id));
      const travel = matrix.minutes[previous]?.[index] ?? 0;
      const km = matrix.km[previous]?.[index] ?? 0;
      const stay = stop.stayMinutes ?? 60;
      const reach = clock + travel;
      const possibleStarts = [];
      const intervals = stop.profile?.hoursKnown ? [] : null;
      if (stop.profile?.hoursKnown) {
        for (const hours of stop.profile.openingHours) {
          const previousWeekday = (weekday + 6) % 7;
          if (hours.weekday !== weekday && hours.weekday !== previousWeekday) continue;
          const offset = hours.weekday === previousWeekday ? -1440 : 0;
          const open = hours.open + offset;
          const start = Math.max(reach, open);
          const close = hours.close + offset;
          intervals.push({ open, close });
          if (start < close && start + stay <= close && start - reach <= 60)
            possibleStarts.push(start);
        }
      } else {
        possibleStarts.push(reach);
      }
      const canServe = (meal) => mealFitFor(stop.profile?.mealFit, stop.categoryKey, meal);
      const canTakeDinnerBreak =
        position > 0 && position === stops.length - 1 && (hasLunch || reach >= lunchWindow.end);
      const mealStart = mealWaitStart(
        reach,
        stay,
        intervals,
        endMinute,
        canServe("lunch") ? lunchMinute : null,
        canServe("dinner") ? dinnerMinute : null,
        canTakeDinnerBreak,
      );
      assert.equal(visit.travelMinutesFromPrev, travel);
      assert.equal(visit.kmFromPrev, km);
      assert.equal(visit.arrive, mealStart ?? Math.min(...possibleStarts));
      assert.equal(visit.depart, visit.arrive + stay);
      assert.ok(visit.depart <= endMinute);
      if (stop.fixedDay) assert.equal(dayIndex + 1, stop.fixedDay);
      const fitsLunch = canServe("lunch") || stop.profile?.mealFit?.includes("brunch");
      if (fitsLunch && inWindow(visit.arrive, lunchWindow)) hasLunch = true;
      totalTravel += travel;
      dailyWalk += walked?.[previous]?.[index] ?? 0;
      clock = visit.depart;
      previous = index;
    }
    assert.ok(dailyWalk <= (input.prefs.maxWalkKmPerDay ?? (input.mode === "walk" ? 8 : 5)) + 1e-9);
    totalWalk += dailyWalk;
  });
  assert.equal(result.score.travelMinutes, totalTravel);
  assert.equal(result.score.walkKm, totalWalk);
}

test("waits up to 60 minutes for a stop that fits before closing", () => {
  const input = inputFor([
    { id: "museum", stayMinutes: null, profile: profile([{ weekday: 0, open: 660, close: 720 }]) },
    { id: "gallery", profile: profile([{ weekday: 0, open: 720, close: 780 }]) },
  ]);
  const result = scheduleTrip(input);
  assert.deepEqual(
    result.days[0].stops.map(({ id, arrive, depart }) => [id, arrive, depart]),
    [
      ["museum", 660, 720],
      ["gallery", 720, 750],
    ],
  );
  assert.equal(result.score.closedVisits, 0);
  assert.equal(
    result.notes.some(({ kind, stopId }) => kind === "wait" && stopId === "museum"),
    true,
  );
  assertPartition(input, result);
});

test("moves a stop to an open day and respects a conflicting fixed day", () => {
  const input = inputFor(
    [
      { id: "museum", profile: profile([{ weekday: 1, open: 600, close: 1200 }]) },
      { id: "fixed", fixedDay: 1, profile: profile([{ weekday: 1, open: 600, close: 1200 }]) },
    ],
    { days: [day(0), day(1)] },
  );
  const result = scheduleTrip(input);
  assert.deepEqual(
    result.days.map(({ stops }) => stops.map(({ id }) => id)),
    [[], ["museum"]],
  );
  assert.deepEqual(result.unscheduled, ["fixed"]);
  assert.ok(
    result.notes.some(
      ({ kind, day, stopId }) => kind === "closed_day" && day === 2 && stopId === "museum",
    ),
  );
  assertPartition(input, result);
});

test("uses the previous weekday's overnight opening and treats unknown hours as open", () => {
  const input = inputFor(
    [
      { id: "night", profile: profile([{ weekday: 6, open: 1320, close: 1500 }]) },
      { id: "unknown", profile: { hoursKnown: false, openingHours: [] } },
    ],
    { days: [day(0, 30, 150)] },
  );
  const result = scheduleTrip(input);
  assert.deepEqual(
    result.days[0].stops.map(({ id, arrive, depart }) => [id, arrive, depart]),
    [
      ["night", 30, 60],
      ["unknown", 60, 90],
    ],
  );
  assert.equal(result.score.closedVisits, 0);
});

test("replays directional start and carry-over legs across an empty day without adding a return leg", () => {
  const input = inputFor(
    [
      { id: 1, fixedDay: 1 },
      { id: 2, fixedDay: 3 },
    ],
    {
      days: [day(0), day(1), day(2)],
      startPoint: { lat: 37.5, lng: 127 },
      leg: (from, to) =>
        from === "start" && to === "1" ? 12 : from === "1" && to === "2" ? 24 : 99,
    },
  );
  const result = scheduleTrip(input);
  assert.deepEqual(
    result.days.map(({ stops }) => stops),
    [
      [{ id: 1, arrive: 612, depart: 642, travelMinutesFromPrev: 12, kmFromPrev: 1 }],
      [],
      [{ id: 2, arrive: 624, depart: 654, travelMinutesFromPrev: 24, kmFromPrev: 2 }],
    ],
  );
  assert.equal(result.score.travelMinutes, 36);
  assert.equal(result.score.walkKm, 3);
  assertPartition(input, result);
});

test("places lunch and dinner near preferences, with an afternoon cafe and separated restaurants", () => {
  const input = inputFor([
    { id: "museum", stayMinutes: 120 },
    { id: "garden", stayMinutes: 145 },
    { id: "market", stayMinutes: 190 },
    { id: "lunch", categoryKey: "restaurant", stayMinutes: 45 },
    { id: "dinner", categoryKey: "restaurant", stayMinutes: 45, profile: { mealFit: ["dinner"] } },
    { id: "cafe", categoryKey: "cafe", stayMinutes: 10 },
  ]);
  const result = scheduleTrip(input);
  const stops = result.days[0].stops;
  const lunch = stops.findIndex(({ id }) => id === "lunch");
  const dinner = stops.findIndex(({ id }) => id === "dinner");
  const cafe = stops.findIndex(({ id }) => id === "cafe");
  assert.equal(result.score.mealHits, 2);
  assert.equal(result.score.mealMisses, 0);
  assert.ok(Math.abs(stops[lunch].arrive - 720) <= 15);
  assert.ok(Math.abs(stops[dinner].arrive - 1110) <= 15);
  assert.ok(dinner - lunch > 1);
  assert.ok(cafe > lunch + 1 && cafe < dinner);
  assert.ok(Math.abs(stops[cafe].arrive - 915) <= 30);
  assert.deepEqual(
    result.notes.filter(({ kind }) => kind === "meal").map(({ stopId }) => stopId),
    ["lunch", "dinner"],
  );
  assert.deepEqual(result.unscheduled, []);
  assertPartition(input, result);
});

test("a bar-only profile does not satisfy lunch or dinner even in the restaurant category", () => {
  const input = inputFor(
    [
      { id: "lunch-bar", categoryKey: "restaurant", profile: { mealFit: ["bar"] }, fixedDay: 1 },
      { id: "dinner-bar", categoryKey: "restaurant", profile: { mealFit: ["bar"] }, fixedDay: 2 },
    ],
    { days: [day(0, 720, 780), day(1, 1110, 1170)] },
  );
  const result = scheduleTrip(input);
  assert.equal(result.score.mealHits, 0);
  assert.equal(result.score.mealMisses, 2);
  assert.deepEqual(result.unscheduled, []);
});

test("overlapping meal windows match a flexible stop to dinner when another only fits lunch", () => {
  const input = inputFor(
    [
      {
        id: "flexible",
        stayMinutes: 10,
        profile: profile([{ weekday: 0, open: 720, close: 730 }], ["lunch", "dinner"]),
      },
      {
        id: "lunch-only",
        stayMinutes: 10,
        profile: profile([{ weekday: 0, open: 740, close: 750 }], ["lunch"]),
      },
    ],
    { days: [day(0, 690, 810)], prefs: { lunchMinute: 720, dinnerMinute: 750 } },
  );
  const result = scheduleTrip(input);
  assert.equal(result.score.mealHits, 2);
  assert.deepEqual(
    result.notes.filter(({ kind }) => kind === "meal").map(({ stopId }) => stopId),
    ["lunch-only", "flexible"],
  );
});

test("balances two walking days with lunches, a dinner and an evening bar", (t) => {
  const weekdays = [0, 1];
  const hours = (open, close, openDays = weekdays) =>
    openDays.map((weekday) => ({ weekday, open, close }));
  const attractions = ["museum", "gallery", "palace", "park", "shrine", "market"];
  const stops = [
    ...attractions.map((id) => ({ id, stayMinutes: 72, profile: profile(hours(600, 1080)) })),
    ...[
      ["noodles", hours(660, 900), ["lunch"]],
      ["tuesday-lunch", hours(660, 900, [1]), ["lunch"]],
      ["dinner", hours(720, 1260), ["dinner"]],
      ["brewery", hours(720, 1260), ["dinner", "bar"]],
    ].map(([id, openingHours, mealFit]) => ({
      id,
      categoryKey: "restaurant",
      stayMinutes: 60,
      profile: profile(openingHours, mealFit),
    })),
  ];
  // Local coordinates in walking minutes at a constant speed.
  const points = new Map([
    ["museum", [0, 0]],
    ["gallery", [3, 2]],
    ["palace", [8, 1]],
    ["park", [8, 12]],
    ["shrine", [12, 8]],
    ["market", [15, 12]],
    ["noodles", [2, 5]],
    ["tuesday-lunch", [11, 11]],
    ["dinner", [5, 4]],
    ["brewery", [14, 9]],
  ]);
  const input = inputFor(stops, {
    days: weekdays.map((weekday) => day(weekday)),
    prefs: { lunchMinute: 720, dinnerMinute: 1080 },
    leg(from, to) {
      const [x1, y1] = points.get(from);
      const [x2, y2] = points.get(to);
      return Math.round(Math.hypot(x1 - x2, y1 - y2));
    },
  });
  const result = scheduleTrip(input);
  const [monday, tuesday] = result.days.map(({ stops }) => stops);
  const visits = [...monday, ...tuesday];
  assert.deepEqual(result.unscheduled, []);
  assertPartition(input, result);
  assertReplay(input, result);
  const dinner = visits.find(({ id }) => id === "dinner").arrive;
  const bar = visits.find(({ id }) => id === "brewery").arrive;
  const lunches = result.notes
    .filter(({ kind, message }) => kind === "meal" && message.includes("일차 점심:"))
    .map(({ day, stopId }) => [day, stopId]);
  assert.deepEqual(
    {
      lunches,
      balanced: Math.abs(monday.length - tuesday.length) <= 2,
      dinnerInWindow: dinner >= 1050 && dinner <= 1170,
      barAfterFive: bar >= 1020,
    },
    {
      lunches: [[1, "noodles"], [2, "tuesday-lunch"]],
      balanced: true,
      dinnerInWindow: true,
      barAfterFive: true,
    },
    `visits per day: ${monday.length}/${tuesday.length}, dinner: ${dinner}, bar: ${bar}`,
  );
  for (const [, id] of lunches) {
    const { arrive } = visits.find((visit) => visit.id === id);
    assert.ok(arrive >= 690 && arrive <= 810, `${id} starts at minute ${arrive}`);
  }
  t.diagnostic(`visits per day: ${monday.length}/${tuesday.length}, dinner: ${dinner}, bar: ${bar}`);
});

test("avoids a long wait at the first restaurant and fits four meal stops into two walking days", (t) => {
  // Synthetic opening hours and walking times model the two-day Jongno itinerary.
  const days = [day(0, 600, 1230), day(1, 600, 1230)];
  const places = [
    ["sujebi", [14, 10], 60, 690, 1230, "restaurant", ["lunch"]],
    ["museum", [20, 16], 114, 600, 1080, "attraction"],
    ["palace", [4, 12], 63, 540, 1080, "attraction"],
    ["cafe", [6, 14], 67, 600, 1140, "cafe"],
    ["taproom", [20, 11], 60, 1020, 1260, "restaurant", ["dinner", "bar"]],
    ["craft-museum", [5, 21], 32, 600, 1080, "attraction"],
    ["residence", [17, 7], 33, 540, 1080, "attraction"],
    ["yujin", [4, 12], 60, 660, 1200, "restaurant", ["lunch", "dinner"]],
    ["gallery", [16, 14], 44, 600, 1080, "attraction"],
    ["noodles", [0, 11], 60, 660, 1200, "restaurant", ["lunch", "dinner"]],
  ];
  const stops = places.map(([id, , stayMinutes, open, close, categoryKey, mealFit]) => ({
    id,
    categoryKey,
    stayMinutes,
    profile: profile(days.map(({ weekday }) => ({ weekday, open, close })), mealFit),
  }));
  const points = new Map(places.map(([id, point]) => [id, point]));
  const input = inputFor(stops, {
    days,
    prefs: { dinnerMinute: 1080 },
    leg(from, to) {
      const [x1, y1] = points.get(from);
      const [x2, y2] = points.get(to);
      return Math.round(Math.hypot(x1 - x2, y1 - y2));
    },
  });
  const result = scheduleTrip(input);
  assert.deepEqual(result.unscheduled, []);
  assertPartition(input, result);
  assertReplay(input, result);

  const mealIds = new Set(
    stops.filter(({ categoryKey }) => categoryKey === "restaurant").map(({ id }) => id),
  );
  const longFirstWaits = [];
  const offTimeMeals = [];
  result.days.forEach(({ stops }, dayIndex) => {
    const first = stops[0];
    const firstWait = first.arrive - days[dayIndex].startMinute - first.travelMinutesFromPrev;
    if (mealIds.has(first.id) && firstWait > 30) longFirstWaits.push([first.id, firstWait]);
    for (const { id, arrive } of stops) {
      if (!mealIds.has(id)) continue;
      const lunch = arrive >= 690 && arrive <= 810;
      const dinner = arrive >= 1050 && arrive <= 1170;
      if (!lunch && !dinner) offTimeMeals.push([id, arrive]);
    }
  });
  const [firstCount, secondCount] = result.days.map(({ stops }) => stops.length);
  assert.deepEqual(
    { longFirstWaits, offTimeMeals, balanced: Math.abs(firstCount - secondCount) <= 2 },
    { longFirstWaits: [], offTimeMeals: [], balanced: true },
  );
  assert.equal(result.score.mealHits, 4);
  t.diagnostic(`visits per day: ${firstCount}/${secondCount}, meal slots filled: ${result.score.mealHits}`);
});

test("can leave an afternoon break when only lunch and dinner fit on the same day", () => {
  const input = inputFor(
    [
      { id: "lunch", categoryKey: "restaurant", profile: { mealFit: ["lunch"] } },
      { id: "dinner", categoryKey: "restaurant", profile: { mealFit: ["dinner"] } },
    ],
    { days: [day(0, 720)] },
  );
  const result = scheduleTrip(input);
  assert.deepEqual(result.unscheduled, []);
  assert.deepEqual(result.days[0].stops.map(({ id, arrive }) => [id, arrive]), [
    ["lunch", 720],
    ["dinner", 1050],
  ]);
  assert.equal(result.score.mealHits, 2);
  assertReplay(input, result);
});

test("fits lunch on a short detour but takes the direct route when the detour is long", () => {
  const stops = [
    { id: "museum", stayMinutes: 80 },
    { id: "lunch", categoryKey: "restaurant", profile: { mealFit: ["lunch"] } },
  ];
  for (const [lunchFirstLeg, travelMinutes, mealHits] of [[20, 20, 1], [45, 5, 0]]) {
    const input = inputFor(stops, {
      days: [day(0, 740)],
      leg: (from) => from === "lunch" ? lunchFirstLeg : 5,
    });
    const result = scheduleTrip(input);
    assert.deepEqual(result.unscheduled, []);
    assert.equal(result.score.travelMinutes, travelMinutes);
    assert.equal(result.score.mealHits, mealHits);
  }
});

test("penalizes a second meal less than four hours after lunch even with sightseeing in between", () => {
  function costFor(stayMinutes) {
    const input = inputFor(
      [
        { id: "lunch", categoryKey: "restaurant" },
        { id: "museum", stayMinutes },
        { id: "restaurant", categoryKey: "restaurant", profile: { mealFit: ["lunch"] } },
      ],
      { days: [day(0, 720)] },
    );
    const model = buildModel(input);
    const sim = simulateDay(model, 0, [0, 1, 2], -1);
    return evaluateDay(model, sim, buildMealSlots(model)[0]).cost;
  }

  // The first meal takes 30 minutes. The next one starts 239 or 240 minutes after lunch.
  assert.equal(costFor(209) - costFor(210), W_MEAL_TOO_SOON);
});

test("waits 90 minutes for a dinner window, including when the restaurant opens at its start", () => {
  const input = inputFor(
    [{ id: "dinner", profile: profile([{ weekday: 0, open: 1050, close: 1140 }], ["dinner"]) }],
    { days: [day(0, 960)], prefs: { dinnerMinute: 1080 } },
  );
  const result = scheduleTrip(input);
  assert.deepEqual(result.days[0].stops.map(({ arrive, depart }) => [arrive, depart]), [
    [1050, 1080],
  ]);
  assert.equal(
    result.notes.find(({ kind }) => kind === "wait")?.message,
    "dinner 식사 시간(17:30)까지 90분 대기",
  );
  assert.deepEqual(result.notes.find(({ kind }) => kind === "wait")?.details, {
    placeName: "dinner", time: "17:30", minutes: 90, reason: "dinner",
  });
});

test("meal waiting uses the scorecard tags, the raw arrival and the available visit interval", () => {
  assert.equal(mealFitFor([], "restaurant", "lunch"), true);
  assert.equal(mealFitFor(["brunch"], "restaurant", "lunch"), false);
  assert.equal(mealFitFor(["bar"], "restaurant", "dinner"), false);
  assert.equal(mealFitFor(["dinner", "bar"], "restaurant", "dinner"), true);
  assert.equal(mealWaitStart(600, 30, null, 1260, 720, null), 690);
  assert.equal(mealWaitStart(959, 30, null, 1260, null, 1080), null);
  assert.equal(mealWaitStart(1050, 30, null, 1260, null, 1080), null);
  assert.equal(mealWaitStart(960, 30, null, 1079, null, 1080), null);
  assert.equal(mealWaitStart(960, 30, [{ open: 1000, close: 1079 }], 1260, null, 1080), null);
});

test("charges the daytime bar penalty up to but excluding 17:00", () => {
  const stops = [{ id: "bar", profile: { mealFit: ["bar"] } }];
  const before = scheduleTrip(inputFor(stops, { days: [day(0, 1019)] }));
  const at = scheduleTrip(inputFor(stops, { days: [day(0, 1020)] }));
  assert.deepEqual(before.unscheduled, []);
  assert.deepEqual(at.unscheduled, []);
  assert.equal(before.score.total - at.score.total, W_BAR_BEFORE_EVENING);
});

test("uses walkKm for transit, keeps routes above the soft cap with a note and falls back by mode", () => {
  const stops = [{ id: "A" }, { id: "B" }, { id: "C" }];
  const options = {
    mode: "transit",
    leg: () => 24,
    walked: (a, b) => (a === "B" || b === "B" ? 5 : 1),
    prefs: { maxWalkKmPerDay: 1.5 },
  };
  const input = inputFor(stops, options);
  const transit = scheduleTrip(input);
  assert.deepEqual(transit.unscheduled, []);
  // B is visited first or last so only one 5 km leg is walked.
  const order = transit.days[0].stops.map(({ id }) => id);
  assert.ok(order[0] === "B" || order.at(-1) === "B", order.join(","));
  assert.equal(transit.score.walkKm, 6);
  assert.equal(transit.score.travelMinutes, 48);
  assert.deepEqual(transit.notes.find(({ kind }) => kind === "walk_over")?.details,
    { km: 6, capKm: 1.5, suggestTransit: false });
  assertPartition(input, transit);

  const walk = scheduleTrip(inputFor(stops, { ...options, mode: "walk", walked: undefined }));
  assert.deepEqual(walk.unscheduled, []);
  assert.equal(walk.score.walkKm, 4);
  assert.equal(walk.notes.find(({ kind }) => kind === "walk_over")?.details.suggestTransit, true);
  const car = scheduleTrip(inputFor(stops, { ...options, mode: "car", walked: undefined }));
  assert.deepEqual(car.unscheduled, []);
  assert.equal(car.score.walkKm, 0);
  assert.equal(car.notes.some(({ kind }) => kind === "walk_over"), false);
});

test("redistributes visits to keep every day under the walking and end-time limits", () => {
  const input = inputFor([{ id: "A" }, { id: "B" }, { id: "C" }], {
    days: [day(0, 600, 690), day(1, 600, 690)],
    leg: () => 18,
    prefs: { maxWalkKmPerDay: 2 },
  });
  const result = scheduleTrip(input);
  assert.deepEqual(result.unscheduled, []);
  assert.deepEqual(result.days.map(({ stops }) => stops.length).sort(), [1, 2]);
  assertReplay(input, result);
});

test("returns impossible stops in input order and can return an empty itinerary", () => {
  const input = inputFor(
    [
      { id: "long", stayMinutes: 500 },
      { id: "closed", profile: profile([]) },
      { id: "too-early", profile: profile([{ weekday: 0, open: 661, close: 720 }]) },
      { id: "too-short", profile: profile([{ weekday: 0, open: 600, close: 629 }]) },
    ],
    { days: [day(0, 600, 720)] },
  );
  const result = scheduleTrip(input);
  assert.deepEqual(result.unscheduled, ["long", "closed", "too-early", "too-short"]);
  assert.deepEqual(result.days, [{ startId: null, stops: [] }]);
  assert.equal(result.score.closedVisits, 0);
  assert.equal(result.score.overtimeMinutes, 0);
  assertPartition(input, result);
  assert.deepEqual(scheduleTrip(inputFor([])).days, [{ startId: null, stops: [] }]);
});

function syntheticTrip(seed) {
  const random = createRandom(seed);
  const stops = Array.from({ length: 20 }, (_, index) => {
    const categoryKey = index < 7 ? "restaurant" : index < 10 ? "cafe" : "attraction";
    const stayMinutes = 25 + random.int(56);
    const openingHours = Array.from({ length: 3 }, (_, weekday) => ({
      weekday,
      open: categoryKey === "restaurant" ? 650 + random.int(40) : 540 + random.int(100),
      close: 1030 + random.int(260),
    })).filter(() => random.int(5) > 0);
    return {
      id: `p${index}`,
      categoryKey,
      stayMinutes,
      profile: index % 4 ? profile(openingHours) : null,
      ...(index % 9 === 0 && { fixedDay: 1 + random.int(3) }),
    };
  });
  const ids = ["start", ...stops.map(({ id }) => id)];
  const pairs = new Map(
    ids.map((from) => [from, new Map(ids.map((to) => [to, 2 + random.int(44)]))]),
  );
  return inputFor(stops, {
    days: [day(0), day(1), day(2)],
    mode: "transit",
    startPoint: seed % 2 ? { lat: 37.5, lng: 127 } : null,
    leg: (from, to) => pairs.get(from).get(to),
    walked: (from, to) => pairs.get(from).get(to) / 35,
    prefs: { seed },
  });
}

test("same seed and input produce identical results without mutating the input", () => {
  const input = syntheticTrip(1);
  const copy = structuredClone(input);
  const first = scheduleTrip(input);
  const second = scheduleTrip(input);
  assert.deepEqual(first, second);
  assert.deepEqual(input, copy);
  assertPartition(input, first);
});

test("20 stops × 3 days stay within 300 ms across development seeds 1–50", (t) => {
  const durations = [];
  for (let seed = 1; seed <= 50; seed += 1) {
    const input = syntheticTrip(seed);
    const before = performance.now();
    const result = scheduleTrip(input);
    durations.push(performance.now() - before);
    assertPartition(input, result);
    assertReplay(input, result);
    assert.equal(result.score.closedVisits, 0, `seed ${seed}`);
    assert.equal(result.score.overtimeMinutes, 0, `seed ${seed}`);
  }
  durations.sort((a, b) => a - b);
  const median = (durations[24] + durations[25]) / 2;
  const max = durations[49];
  t.diagnostic(`n=50 median=${median.toFixed(2)} ms max=${max.toFixed(2)} ms`);
  assert.ok(max <= 300, `max=${max.toFixed(2)} ms`);
});

test("keeps a stop and runs late instead of dropping it when the overrun is within the hard limit", () => {
  const input = inputFor([{ id: "A", stayMinutes: 60 }, { id: "B", stayMinutes: 60 }], {
    days: [day(0, 600, 700)],
    leg: () => 10,
  });
  const result = scheduleTrip(input);
  assert.deepEqual(result.unscheduled, []);
  assert.ok(result.score.overtimeMinutes > 0 && result.score.overtimeMinutes <= OVERTIME_HARD_LIMIT_MINUTES);
  const note = result.notes.find(({ kind }) => kind === "overtime");
  assert.equal(note?.day, 1);
  assert.equal(note.details.minutes, result.score.overtimeMinutes);
  assert.equal(note.details.endTime, "12:10");
  assertPartition(input, result);
});

test("still leaves a stop out when it would run past the hard overtime limit", () => {
  const input = inputFor([{ id: "A", stayMinutes: 60 }, { id: "B", stayMinutes: 60 }], {
    days: [day(0, 600, 660)],
    leg: () => 40,
  });
  const result = scheduleTrip(input);
  assert.equal(result.unscheduled.length, 1);
  assert.ok(result.score.overtimeMinutes <= OVERTIME_HARD_LIMIT_MINUTES);
});

test("walk mode keeps stops over the walking cap and suggests transit", () => {
  const input = inputFor([{ id: "A" }, { id: "B" }, { id: "C" }], {
    leg: () => 24,
    prefs: { maxWalkKmPerDay: 3 },
  });
  const result = scheduleTrip(input);
  assert.deepEqual(result.unscheduled, []);
  const note = result.notes.find(({ kind }) => kind === "walk_over");
  assert.equal(note?.day, 1);
  assert.equal(note.details.capKm, 3);
  assert.equal(note.details.suggestTransit, true);
  assert.ok(note.details.km > 3);
});

test("an ordered schedule keeps the requested order but never places a pinned stop on another day", () => {
  const input = inputFor([{ id: 1 }, { id: "pinned", fixedDay: 2 }, { id: 3 }], {
    days: [day(0), day(1)],
    leg: () => 5,
  });
  const result = scheduleOrderedTrip(input, [[3, "pinned", 1], []]);
  assert.deepEqual(result.days[0].stops.map(({ id }) => id), [3, 1]);
  assert.ok(!result.days[0].stops.some(({ id }) => id === "pinned"));
  assert.deepEqual(result.unscheduled, ["pinned"]);
});

test("a reservation is visited exactly at its time on its day and other stops fill the gaps", () => {
  const stops = [
    { id: "a", stayMinutes: 60 },
    { id: "b", stayMinutes: 60 },
    { id: "booked", stayMinutes: 90, fixedDay: 2, fixedStartMinute: 780 },
    { id: "c", stayMinutes: 60 },
    { id: "d", stayMinutes: 60 },
  ];
  const result = scheduleTrip(inputFor(stops, { days: [day(0), day(1)], leg: () => 10 }));
  assert.deepEqual(result.unscheduled, []);
  assert.ok(!result.days[0].stops.some(({ id }) => id === "booked"));
  const booked = result.days[1].stops.find(({ id }) => id === "booked");
  assert.equal(booked.arrive, 780);
  // Something is scheduled before the 13:00 reservation instead of waiting from 10:00.
  assert.ok(result.days[1].stops[0].id !== "booked");
});

test("a reservation that cannot be reached in time is left out instead of moved", () => {
  const stops = [
    { id: "first", stayMinutes: 60, fixedDay: 1, fixedStartMinute: 600 },
    { id: "far", stayMinutes: 60, fixedDay: 1, fixedStartMinute: 670 },
  ];
  // "first" ends at 11:00 and every leg takes 30 minutes, so 11:10 cannot be made. (The day itself
  // starts early enough to reach "first" from the start point.)
  const result = scheduleTrip(inputFor(stops, { startPoint: { id: "start" }, leg: () => 30 }));
  assert.deepEqual(result.unscheduled, ["far"]);
  assert.equal(result.days[0].stops[0].arrive, 600);
});

test("a reservation outside the day window widens that day instead of being ignored", () => {
  // User decision 2026-12-16: a reservation outranks the day window it falls outside.
  const early = scheduleTrip(inputFor([
    { id: "breakfast", stayMinutes: 40, fixedDay: 1, fixedStartMinute: 510 },
    { id: "museum", stayMinutes: 60 },
  ], { days: [day(0, 600, 1200), day(1, 600, 1200)] }));
  assert.deepEqual(early.unscheduled, []);
  assert.equal(early.days[0].stops[0].id, "breakfast");
  assert.equal(early.days[0].stops[0].arrive, 510);
  assert.ok(!early.notes.some((note) => note.kind === "fixed_time_ignored" || note.kind === "wait"));

  const late = scheduleTrip(inputFor([{ id: "show", stayMinutes: 90, fixedDay: 1, fixedStartMinute: 1260 }], {
    days: [day(0, 600, 1200)],
  }));
  assert.deepEqual(late.unscheduled, []);
  assert.equal(late.days[0].stops[0].arrive, 1260);
  assert.ok(!late.notes.some((note) => note.kind === "fixed_time_ignored" || note.kind === "overtime"));
});

test("a reservation may run past the day end, must respect opening hours, and an unusable one is noted on its day", () => {
  const late = scheduleTrip(inputFor([{ id: "dinner", stayMinutes: 60, fixedDay: 1, fixedStartMinute: 1170 }], {
    days: [day(0, 600, 1200)],
  }));
  assert.deepEqual(late.unscheduled, []);
  assert.equal(late.days[0].stops[0].arrive, 1170);

  const closed = scheduleTrip(inputFor([
    { id: "opens-noon", stayMinutes: 60, fixedDay: 1, fixedStartMinute: 660, profile: profile([{ weekday: 0, open: 720, close: 1080 }]) },
  ]));
  assert.deepEqual(closed.unscheduled, ["opens-noon"]);

  // A start that is not a minute of the day cannot be applied: it is ignored with a note on its day.
  const ignored = scheduleTrip(inputFor([{ id: "x", name: "X", fixedDay: 2, fixedStartMinute: 1500 }], {
    days: [day(0), day(1)],
  }));
  const note = ignored.notes.find((item) => item.kind === "fixed_time_ignored");
  assert.equal(note.day, 2);
  assert.deepEqual(note.details, { placeName: "X", time: "25:00" });
  // Without a fixed day there is no day to stretch either.
  const dayless = scheduleTrip(inputFor([{ id: "y", fixedStartMinute: 1300 }]));
  assert.ok(dayless.notes.some((item) => item.kind === "fixed_time_ignored" && item.stopId === "y"));
});

test("each day ends at the night's lodging and the next day starts there", () => {
  const far = new Set(["H-B", "B-H", "H-C", "C-H"]);
  const input = inputFor(
    [
      { id: "A" },
      { id: "B" },
      { id: "C" },
      { id: "D" },
      { id: "H", categoryKey: "lodging", fixedDay: 1 },
    ],
    { days: [day(0), day(1), day(2)], leg: (from, to) => (far.has(`${from}-${to}`) ? 40 : 10) },
  );
  const result = scheduleTrip(input);
  const [first, second, third] = result.days;
  // The lodging is the last stop of its own night, reached after the day's visits, and not a visit.
  const lastOfDay1 = first.stops.at(-1);
  assert.equal(lastOfDay1.id, "H");
  assert.equal(lastOfDay1.arrive, lastOfDay1.depart);
  assert.equal(lastOfDay1.arrive, first.stops.at(-2).depart + lastOfDay1.travelMinutesFromPrev);
  assert.ok(result.days.every(({ stops }, index) => index === 0 || stops.every(({ id }) => id !== "H")));
  // Day 2 starts at the lodging; day 3 too (a second night at the same place).
  assert.equal(second.startId, "H");
  assert.equal(third.startId, "H");
  for (const { stops } of [second, third]) {
    if (stops.length === 0) continue;
    const expected = far.has(`H-${stops[0].id}`) ? 40 : 10;
    assert.equal(stops[0].travelMinutesFromPrev, expected);
  }
  // Travel includes the way back to the lodging on night 2; the last day does not go back.
  const legTo = (from) => (far.has(`${from}-H`) ? 40 : 10);
  const returns = [second]
    .filter(({ stops }) => stops.length > 0)
    .reduce((sum, { stops }) => sum + legTo(stops.at(-1).id), 0);
  const legs = result.days.flatMap(({ stops }) => stops).reduce((sum, stop) => sum + stop.travelMinutesFromPrev, 0);
  assert.equal(result.score.travelMinutes, legs + returns);
  assert.deepEqual(result.unscheduled, []);
});

test("without lodging a day still starts where the previous day ended", () => {
  const input = inputFor([{ id: "A" }, { id: "B" }], { days: [day(0), day(1)], leg: () => 10 });
  const result = scheduleTrip(input);
  assert.equal(result.days[1].startId, null);
});

test("a manual order keeps the night's lodging last", () => {
  const input = inputFor(
    [{ id: "A" }, { id: "B" }, { id: "H", categoryKey: "lodging", fixedDay: 1 }],
    { leg: () => 10 },
  );
  const result = scheduleOrderedTrip(input, [["A", "H", "B"]]);
  assert.deepEqual(result.days[0].stops.map(({ id }) => id), ["A", "B", "H"]);
  assert.equal(result.days[0].stops[2].arrive, result.days[0].stops[1].depart + 10);
});

test("the last day does not go back to a lodging booked for earlier nights", () => {
  const input = inputFor(
    [{ id: "A" }, { id: "B" }, { id: "H", categoryKey: "lodging", fixedDay: 1 }],
    { days: [day(0), day(1)], leg: () => 10 },
  );
  const model = buildModel(input);
  assert.equal(model.nights[0].id, "H");
  assert.equal(model.nights[1], null);
});

test("the way back to the lodging is walked but is not overtime", () => {
  const input = inputFor(
    [{ id: "A", stayMinutes: 60 }, { id: "H", categoryKey: "lodging", fixedDay: 1 }],
    { days: [day(0, 600, 660)], leg: () => 12 },
  );
  const result = scheduleTrip(input);
  assert.deepEqual(result.days[0].stops.map(({ id }) => id), ["A", "H"]);
  assert.equal(result.score.overtimeMinutes, 0);
  assert.equal(result.score.walkKm, 1);
  assert.equal(result.days[0].stops[1].arrive, 672);
});

test("with two lodgings on a day only the last one is that night's lodging", () => {
  const input = inputFor(
    [
      { id: "H1", categoryKey: "lodging", fixedDay: 1, stayMinutes: 30 },
      { id: "A" },
      { id: "H2", categoryKey: "lodging", fixedDay: 1 },
    ],
    { days: [day(0), day(1)], leg: () => 10 },
  );
  const result = scheduleTrip(input);
  const stops = result.days[0].stops;
  assert.equal(stops.at(-1).id, "H2");
  const first = stops.find(({ id }) => id === "H1");
  assert.equal(first.depart - first.arrive, 30);
  assert.equal(result.days[1].startId, "H2");
});

test("a stretched day leaves just in time for its earliest reservation", () => {
  // No start point: the first visit is reached without travel, so the day starts at 08:30 itself.
  const noStart = scheduleTrip(inputFor([
    { id: "breakfast", stayMinutes: 40, fixedDay: 1, fixedStartMinute: 510 },
  ], { days: [day(0, 600, 1200)], leg: () => 25 }));
  assert.equal(noStart.days[0].stops[0].arrive, 510);
  assert.ok(!noStart.notes.some((note) => note.kind === "wait"));

  // A later, far reservation does not pull the start earlier than the first one needs.
  const two = scheduleTrip(inputFor([
    { id: "near", stayMinutes: 60, fixedDay: 1, fixedStartMinute: 540 },
    { id: "far", stayMinutes: 60, fixedDay: 1, fixedStartMinute: 900 },
  ], {
    days: [day(0, 600, 1200)],
    startPoint: { id: "start" },
    leg: (from, to) => (from === "start" && to === "far" ? 400 : 10),
  }));
  assert.deepEqual(two.unscheduled, []);
  assert.deepEqual(two.days[0].stops.map(({ id, arrive }) => [id, arrive]), [["near", 540], ["far", 900]]);
  assert.ok(!two.notes.some((note) => note.kind === "wait" && note.stopId === "near"));
});

test("a reservation that cannot happen does not stretch the day, and one past midnight is not overtime", () => {
  // Closed at 08:00, so it is left out and the other stop keeps the 10:00 start.
  const closed = scheduleTrip(inputFor([
    { id: "closed", fixedDay: 1, fixedStartMinute: 480, profile: profile([{ weekday: 0, open: 720, close: 1080 }]) },
    { id: "museum", stayMinutes: 60 },
  ], { days: [day(0, 600, 1200)] }));
  assert.deepEqual(closed.unscheduled, ["closed"]);
  assert.ok(closed.days[0].stops[0].arrive >= 600);

  const late = scheduleTrip(inputFor([{ id: "club", stayMinutes: 90, fixedDay: 1, fixedStartMinute: 1410 }], {
    days: [day(0, 600, 1200)],
  }));
  assert.deepEqual(late.unscheduled, []);
  assert.equal(late.days[0].stops[0].arrive, 1410);
  assert.ok(!late.notes.some((note) => note.kind === "overtime"));
});
