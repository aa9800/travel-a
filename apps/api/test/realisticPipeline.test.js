import "./helpers/testEnv.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { installFakeDb } from "./helpers/fakeDb.js";
import { env } from "../src/config/env.js";
import { getTripDetail } from "../src/modules/trips/trips.repository.js";
import {
  optimizeTripRoute,
  reorderTrip,
  reorderTripRoute,
  toMatrixMode,
  toSchedulerDay,
} from "../src/modules/trips/realisticPipeline.js";

const DAYS = [
  { id: 101, day_number: 1, date: "2026-12-13" },
  { id: 102, day_number: 2, date: "2026-12-14" },
];
const START = { name: "출발점", lat: 37.55, lng: 126.98 };

function makeStop(id, day = DAYS[0], overrides = {}) {
  return {
    id,
    trip_day_id: day.id,
    day_number: day.day_number,
    place_id: id + 100,
    name: `장소 ${id}`,
    category_key: "view",
    transport_type: "walk",
    lat: START.lat,
    lng: START.lng + (id - 200) * 0.001,
    arrival_time: "08:00:00",
    leave_time: "08:30:00",
    stay_minutes: 30,
    ...overrides,
  };
}

function setUp(t, { theme = {}, stops = [makeStop(201)], estimate = true, handle } = {}) {
  const savedMatrix = process.env.TRIPFLOW_MATRIX;
  const savedFetch = globalThis.fetch;
  const savedKakao = env.kakao.restApiKey;
  const savedGoogle = env.googleMaps.serverApiKey;
  t.after(() => {
    if (savedMatrix === undefined) delete process.env.TRIPFLOW_MATRIX;
    else process.env.TRIPFLOW_MATRIX = savedMatrix;
    globalThis.fetch = savedFetch;
    env.kakao.restApiKey = savedKakao;
    env.googleMaps.serverApiKey = savedGoogle;
  });

  if (estimate) process.env.TRIPFLOW_MATRIX = "estimate";
  else delete process.env.TRIPFLOW_MATRIX;
  env.kakao.restApiKey = "";
  env.googleMaps.serverApiKey = "";
  const fetchCalls = [];
  globalThis.fetch = async (url) => {
    fetchCalls.push(url);
    return {
      ok: true,
      json: async () => ({ code: "Ok", durations: [[0, 420], [540, 0]], distances: [[0, 310], [410, 0]] }),
    };
  };

  const calls = installFakeDb((sql, params) => {
    const result = handle?.(sql, params);
    if (result) return result;
    if (/FROM trips/.test(sql)) {
      return [[{
        id: 99,
        days: 2,
        start_date: DAYS[0].date,
        end_date: DAYS[1].date,
        theme_json: { startPoint: START, ...theme },
      }]];
    }
    if (/FROM trip_days/.test(sql)) return [DAYS];
    if (/FROM trip_stops ts/.test(sql)) return [stops];
  });
  return { calls, fetchCalls };
}

function analysisPayload(call) {
  return JSON.parse(call.params[6]);
}

test("realistic pipeline maps stored transport types and public-transit variants", () => {
  const mappings = {
    walk: "walk",
    subway: "transit",
    bus: "transit",
    transit: "transit",
    public_transit: "transit",
    car: "car",
    taxi: "car",
  };
  for (const [stored, expected] of Object.entries(mappings)) {
    assert.equal(toMatrixMode(stored), expected, stored);
  }
  assert.equal(toMatrixMode(), "walk");
});

test("realistic pipeline calculates Monday-based weekdays from MySQL calendar dates", () => {
  assert.deepEqual(toSchedulerDay("2026-12-14", 600, 1200), {
    date: "2026-12-14", weekday: 0, startMinute: 600, endMinute: 1200,
  });
  assert.equal(toSchedulerDay("2026-12-13", 600, 1200).weekday, 6);
  assert.equal(toSchedulerDay(new Date(2026, 11, 18), 600, 1200).weekday, 4);
  assert.throws(() => toSchedulerDay(undefined, 600, 1200), /trip_days.date/);
});

test("realistic pipeline saves reassigned dates, visits, unplaced stops and briefing in one transaction", async (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  const sundayStop = makeStop(202, DAYS[0], { category_key: "lodging" });
  const { calls, fetchCalls } = setUp(t, {
    theme: { startTime: "11:00", endTime: "14:00", lunchTime: "12:10", dinnerTime: "13:30" },
    stops: [
      makeStop(201, DAYS[0], { stay_minutes: 0 }),
      sundayStop,
      makeStop(203),
      makeStop(204, DAYS[0], { lat: 0, lng: 0 }),
      makeStop(205, DAYS[1], { stay_minutes: 0 }),
    ],
    handle(sql) {
      if (/LEFT JOIN place_profiles/.test(sql)) {
        return [[
          { id: 301, category_key: "view", hours_known: 1, typical_stay_minutes: 35 },
          { id: 302, category_key: "lodging", hours_known: 0, typical_stay_minutes: 90 },
          { id: 303, category_key: "view", hours_known: 1 },
          { id: 305, category_key: "restaurant", meal_fit: "lunch", hours_known: 1 },
        ]];
      }
      if (/FROM place_opening_hours/.test(sql)) {
        return [[
          { place_id: 301, weekday: 0, open_minute: 675, close_minute: 715 },
          { place_id: 305, weekday: 0, open_minute: 735, close_minute: 795 },
        ]];
      }
      if (/SELECT id\s+FROM trip_analyses/.test(sql)) return [[{ id: 900 }]];
      if (/WHERE id = \?\s+LIMIT 1/.test(sql) && /FROM trip_analyses/.test(sql)) {
        const insert = calls.find(({ sql }) => /INSERT INTO trip_analyses/.test(sql));
        return [[{ total_travel_minutes: insert.params[3], warning_json: insert.params[6] }]];
      }
      if (/td.day_number < \?/.test(sql)) return [[sundayStop]];
      if (/td.day_number = \?/.test(sql)) return [[]];
    },
  });

  assert.equal(await optimizeTripRoute(5, 99), true);
  assert.equal(warnings.mock.callCount(), 0);
  assert.deepEqual(fetchCalls, []);
  assert.ok(!calls.some(({ sql }) => /travel_time_cache|DELETE FROM trip_stops/.test(sql)));

  const begin = calls.findIndex(({ sql }) => sql === "BEGIN");
  const commit = calls.findIndex(({ sql }) => sql === "COMMIT");
  assert.deepEqual(calls.slice(begin, commit + 1).filter(({ sql }) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql))
    .map(({ sql }) => sql), ["BEGIN", "COMMIT"]);
  const writeCalls = calls.slice(begin + 1, commit);
  const reassign = writeCalls.filter(({ sql }) => /SET trip_day_id = \?/.test(sql));
  assert.deepEqual(reassign.map(({ params }) => params), [[102, 201]]);

  const visits = writeCalls.filter(({ sql }) => /arrival_time = \?/.test(sql));
  const visitById = new Map(visits.map(({ params }) => [params.at(-1), params.slice(0, 5)]));
  // The day-1 lodging is where that night is spent: an arrival, not a timed visit (2026-12-15).
  assert.deepEqual(visitById.get(202), [1, "11:03:00", "11:03:00", 3, 0.18]);
  assert.deepEqual(visitById.get(201), [1, "11:15:00", "11:50:00", 3, 0.09]);
  assert.deepEqual(visitById.get(205), [2, "12:15:00", "13:15:00", 5, 0.35]);

  const unrouted = writeCalls.filter(({ sql }) => /travel_minutes_from_prev = 0/.test(sql));
  assert.deepEqual(unrouted.map(({ params }) => [params.at(-1), params[0]]), [[203, 2], [204, 3]]);

  const analysis = writeCalls.find(({ sql }) => /INSERT INTO trip_analyses/.test(sql));
  const payload = analysisPayload(analysis);
  assert.deepEqual(payload.warnings.find(({ kind }) => kind === "unscheduled").stopIds, ["203", "204"]);
  assert.ok(payload.warnings.some(({ kind, noteKind, stopId }) =>
    kind === "briefing" && noteKind === "meal" && stopId === "205"));
  assert.deepEqual(payload.routeSegmentsByDay["2"].map(({ id, travelMinutes }) => [id, travelMinutes]), [
    ["start-201", 3],
    ["201-205", 5],
  ]);
  assert.equal(analysis.params[3], 11);

  const detail = await getTripDetail(5, 99, 2);
  assert.equal(detail.tripConfig.startPoint.name, sundayStop.name);
  // Day 2 starts at the lodging of night 1, and says so.
  assert.equal(detail.tripConfig.startPoint.kind, "lodging");
  assert.match(calls.find(({ sql }) => /td.day_number < \?/.test(sql)).sql, /ORDER BY \(ts\.category_key = 'lodging'\) DESC/);
  assert.deepEqual(detail.insights, []);
  assert.ok(detail.briefingNotes.every(({ kind, day }) => kind === "briefing" && day === 2));
  assert.deepEqual(detail.briefingNotes.find(({ noteKind }) => noteKind === "meal")?.details, {
    placeName: "장소 205", meal: "lunch", time: "12:15",
  });
  assert.deepEqual(detail.briefingNotes.find(({ noteKind }) => noteKind === "closed_day")?.details, {
    placeName: "장소 201", closedWeekdays: [6],
  });
  assert.deepEqual(detail.unscheduled.stopNames, ["장소 203", "장소 204"]);
  assert.deepEqual(calls.find(({ sql }) => /td.day_number < \?/.test(sql)).params, [99, 2, "203", "204"]);
});

test("the default pipeline sends the start point and stop to OSRM and persists its leg", async (t) => {
  const { calls, fetchCalls } = setUp(t, { estimate: false });
  assert.equal(await optimizeTripRoute(5, 99), true);
  assert.equal(fetchCalls.length, 1);
  assert.match(fetchCalls[0], /\/walking\/126\.98000,37\.55000;126\.98100,37\.55000\?/);
  const visit = calls.find(({ sql }) => /arrival_time = \?/.test(sql));
  assert.deepEqual(visit.params.slice(0, 5), [1, "10:07:00", "10:37:00", 7, 0.31]);
  assert.ok(calls.some(({ sql }) => /INSERT INTO travel_time_cache/.test(sql)));
});

test("a locked stop stays on its selected day while an automatic stop can move", async (t) => {
  const { calls } = setUp(t, {
    stops: [makeStop(201, DAYS[1], { day_locked: 1 }), makeStop(202, DAYS[1], { day_locked: 0 })],
  });

  assert.equal(await optimizeTripRoute(5, 99), true);
  assert.ok(calls.some(({ sql }) => /ts\.day_locked/.test(sql) && /FROM trip_stops ts/.test(sql)));
  const reassign = calls.filter(({ sql }) => /SET trip_day_id = \?/.test(sql));
  assert.deepEqual(reassign.map(({ params }) => params), [[101, 202]]);
  const analysis = calls.find(({ sql }) => /INSERT INTO trip_analyses/.test(sql));
  assert.ok(!analysisPayload(analysis).warnings.some(({ kind }) => kind === "unscheduled"));
});

test("a locked stop open only on a different day is reported as unscheduled", async (t) => {
  const { calls } = setUp(t, {
    stops: [makeStop(201, DAYS[0], { day_locked: 1 }), makeStop(202)],
    handle(sql) {
      if (/LEFT JOIN place_profiles/.test(sql)) {
        return [[{ id: 301, category_key: "view", hours_known: 1 }]];
      }
      if (/FROM place_opening_hours/.test(sql)) {
        return [[{ place_id: 301, weekday: 0, open_minute: 600, close_minute: 900 }]];
      }
    },
  });

  assert.equal(await optimizeTripRoute(5, 99), true);
  const analysis = calls.find(({ sql }) => /INSERT INTO trip_analyses/.test(sql));
  const unscheduled = analysisPayload(analysis).warnings.find(({ kind }) => kind === "unscheduled");
  assert.deepEqual(unscheduled?.stopIds, ["201"]);
  assert.deepEqual(unscheduled?.stopNames, ["장소 201"]);
  assert.ok(calls.some(({ sql, params }) => /travel_minutes_from_prev = 0/.test(sql) && params.at(-1) === 201));
  assert.ok(!calls.some(({ sql, params }) => /SET trip_day_id = \?/.test(sql) && params.at(-1) === 201));
});

test("a failing optimisation rolls back and raises its error instead of falling back", async (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  const { calls } = setUp(t, {
    handle(sql) {
      if (/INSERT INTO trip_analyses/.test(sql)) throw new Error("forced analysis insert failure");
    },
  });

  await assert.rejects(optimizeTripRoute(5, 99), /forced analysis insert failure/);
  assert.equal(warnings.mock.callCount(), 0);
  assert.deepEqual(calls.map(({ sql }) => sql).filter((sql) => /^(BEGIN|ROLLBACK|COMMIT)$/.test(sql)), [
    "BEGIN", "ROLLBACK",
  ]);
  assert.equal(calls.filter(({ sql }) => /INSERT INTO trip_analyses/.test(sql)).length, 1);
});

test("a failing reorder rolls back and raises its error instead of falling back", async (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  const { calls } = setUp(t, {
    stops: [makeStop(201), makeStop(202)],
    handle(sql) {
      if (/LEFT JOIN place_profiles/.test(sql)) throw new Error("forced profile failure");
    },
  });

  await assert.rejects(reorderTrip(5, 99, 1, ["202", "201"]), /forced profile failure/);
  assert.equal(warnings.mock.callCount(), 0);
  assert.deepEqual(calls.map(({ sql }) => sql).filter((sql) => /^(BEGIN|ROLLBACK|COMMIT)$/.test(sql)), [
    "BEGIN", "ROLLBACK",
  ]);
  assert.ok(!calls.some(({ sql }) => /INSERT INTO trip_analyses|UPDATE trip_stops/.test(sql)));
});

test("planner reorder persists the exact card order with fresh briefing and unplaced stops", async (t) => {
  const { calls } = setUp(t, {
    stops: [
      makeStop(201),
      makeStop(202, DAYS[0], { lat: 0, lng: 0 }),
      makeStop(203),
      makeStop(204, DAYS[1]),
      makeStop(205),
      makeStop(206),
    ],
    handle(sql) {
      if (/SELECT id\s+FROM trip_analyses/.test(sql)) return [[{ id: 50 }]];
      if (/SELECT .*warning_json/.test(sql)) return [[{ warning_json: { warnings: [
        { kind: "unscheduled", stopIds: ["202", "204", "206", "deleted"] },
        { kind: "briefing", day: 1, message: "stale briefing" },
      ] } }]];
      if (/LEFT JOIN place_profiles/.test(sql)) {
        return [[{ id: 305, category_key: "view", hours_known: 1 }]];
      }
    },
  });

  assert.equal(await reorderTripRoute(5, 99, 1, ["203", "202", "201", "205", "206"]), true);
  const updates = calls.filter(({ sql }) => /SET\s+stop_order = \?/.test(sql));
  assert.deepEqual(updates.map(({ params }) => [params.at(-1), params[0]]), [
    [203, 1], [202, 2], [201, 3], [205, 4], [206, 5], [204, 1],
  ]);
  const analysis = analysisPayload(calls.find(({ sql }) => /INSERT INTO trip_analyses/.test(sql)));
  assert.deepEqual(analysis.routeSegmentsByDay["1"].map(({ id }) => id), ["start-203", "203-201", "201-206"]);
  assert.deepEqual(analysis.warnings.find(({ kind }) => kind === "unscheduled")?.stopIds, ["202", "205", "204"]);
  assert.ok(analysis.warnings.some(({ kind, day, noteKind }) => kind === "briefing" && day === 1 && noteKind === "walk"));
  assert.ok(!analysis.warnings.some(({ message }) => message === "stale briefing"));
});

test("planner reorder rejects a stale stop list without writing route data", async (t) => {
  const { calls } = setUp(t);

  await assert.rejects(reorderTripRoute(5, 99, 1, ["missing"]), { status: 409 });
  assert.ok(calls.some(({ sql }) => sql === "ROLLBACK"));
  assert.ok(!calls.some(({ sql }) => /INSERT INTO trip_analyses|UPDATE trip_stops|^COMMIT$/.test(sql)));
});

test("the reorder route entry passes a stale stop list on as 409", async (t) => {
  const { calls } = setUp(t);

  await assert.rejects(reorderTrip(5, 99, 1, ["missing"]), { status: 409 });
  assert.ok(calls.some(({ sql }) => sql === "ROLLBACK"));
  assert.ok(!calls.some(({ sql }) => /INSERT INTO trip_analyses|UPDATE trip_stops|^COMMIT$/.test(sql)));
});

test("a time-locked stop keeps its day and its reserved arrival time", async (t) => {
  const { calls } = setUp(t, {
    stops: [
      makeStop(201, DAYS[1], { time_locked: 1, arrival_time: "14:00:00", stay_minutes: 60 }),
      makeStop(202, DAYS[1]),
      makeStop(203, DAYS[0]),
    ],
  });

  assert.equal(await optimizeTripRoute(5, 99), true);
  assert.ok(calls.some(({ sql }) => /ts\.time_locked/.test(sql) && /FROM trip_stops ts/.test(sql)));
  assert.ok(!calls.some(({ sql, params }) => /SET trip_day_id = \?/.test(sql) && params.at(-1) === 201));
  const update = calls.find(({ sql, params }) => /arrival_time = /.test(sql) && /stop_order = \?/.test(sql) && params.at(-1) === 201);
  assert.equal(update.params[1], "14:00:00");
  // The scheduler already honours the reservation, so its computed time is written as is.
  assert.doesNotMatch(update.sql, /IF\(time_locked/);
});

test("a reorder with a missing, empty or duplicated stop list is rejected before any transaction", async (t) => {
  const { calls } = setUp(t);
  for (const stopIds of [null, ["201", "201"], ["201", ""]]) {
    await assert.rejects(reorderTrip(5, 99, 1, stopIds), { status: 409 });
  }
  assert.deepEqual(calls, []);
});

test("only the trip stop's own category makes a lodging, not the place profile", async (t) => {
  const { calls } = setUp(t, {
    stops: [makeStop(201, DAYS[0], { day_locked: 1 }), makeStop(202, DAYS[0])],
    handle(sql) {
      if (/LEFT JOIN place_profiles/.test(sql)) {
        return [[{ id: 301, category_key: "lodging", hours_known: 0, typical_stay_minutes: 30 }]];
      }
    },
  });
  assert.equal(await optimizeTripRoute(5, 99), true);
  const visit = calls.find(({ sql, params }) => /arrival_time = \?/.test(sql) && params.at(-1) === 201);
  assert.notEqual(visit.params[1], visit.params[2]);
});

test("a reorder picks the night's lodging from the new order", async (t) => {
  const lodging = { category_key: "lodging" };
  const { calls } = setUp(t, {
    stops: [makeStop(201), makeStop(202, DAYS[0], lodging), makeStop(203, DAYS[0], lodging)],
  });
  assert.equal(await reorderTripRoute(5, 99, 1, ["203", "201", "202"]), true);
  const updates = calls.filter(({ sql }) => /SET\s+stop_order = \?/.test(sql));
  assert.deepEqual(updates.map(({ params }) => [params.at(-1), params[0]]), [[203, 1], [201, 2], [202, 3]]);
  const night = updates.find(({ params }) => params.at(-1) === 202);
  assert.equal(night.params[1], night.params[2]);
});

test("a middle day that carries the night's lodging walks back to it, and the detail reads that from the saved result", async (t) => {
  const days = [...DAYS, { id: 103, day_number: 3, date: "2026-12-15" }];
  const lodging = makeStop(202, DAYS[0], { category_key: "lodging", name: "숙소", day_locked: 1, lng: 126.982 });
  const stops = [
    makeStop(201, DAYS[0], { day_locked: 1 }),
    lodging,
    makeStop(203, DAYS[1], { day_locked: 1, lng: 126.985 }),
    makeStop(204, days[2], { day_locked: 1, trip_day_id: 103, day_number: 3, lng: 126.986 }),
  ];
  const { calls } = setUp(t, {
    stops,
    handle: (sql, params) => {
      if (/FROM trips/.test(sql)) {
        return [[{ id: 99, days: 3, status: "optimized", start_date: days[0].date, end_date: days[2].date,
          theme_json: { startPoint: START } }]];
      }
      if (/FROM trip_days/.test(sql)) return [days];
      if (/SELECT id\s+FROM trip_analyses/.test(sql)) return [[{ id: 900 }]];
      if (/WHERE id = \?\s+LIMIT 1/.test(sql) && /FROM trip_analyses/.test(sql)) {
        const insert = calls.findLast(({ sql }) => /INSERT INTO trip_analyses/.test(sql));
        return [[{ total_travel_minutes: insert.params[3], warning_json: insert.params[6] }]];
      }
      if (/td.day_number < \?/.test(sql)) return [[lodging]];
      if (/td.day_number = \?/.test(sql)) return [stops.filter(({ day_number }) => day_number === params[1])];
    },
  });

  assert.equal(await optimizeTripRoute(5, 99), true);
  const payload = analysisPayload(calls.findLast(({ sql }) => /INSERT INTO trip_analyses/.test(sql)));
  // Day 2 walks back to night 1's lodging: the leg is drawn and counted like any other.
  assert.deepEqual(payload.routeSegmentsByDay["2"].map(({ id }) => id), ["start-203", "203-return-202"]);
  assert.ok(payload.routeSegmentsByDay["2"][1].travelMinutes > 0);
  assert.equal(payload.returnLodgingByDay["2"].name, "숙소");
  // Day 1 ends at its own lodging as a stop, and the last day goes nowhere.
  assert.equal(payload.returnLodgingByDay["1"], undefined);
  assert.equal(payload.returnLodgingByDay["3"], undefined);

  const middle = await getTripDetail(5, 99, 2);
  assert.deepEqual(
    { name: middle.tripConfig.endPoint?.name, kind: middle.tripConfig.endPoint?.kind },
    { name: "숙소", kind: "lodging" },
  );
  assert.ok(middle.routeSegments.some(({ id }) => id === "203-return-202"));
  assert.equal((await getTripDetail(5, 99, 3)).tripConfig.endPoint, null);
});

test("without a saved scheduler result the detail names no lodging to return to", async (t) => {
  const lodging = makeStop(202, DAYS[0], { category_key: "lodging", name: "숙소" });
  setUp(t, {
    handle: (sql) => {
      if (/FROM trips/.test(sql)) {
        return [[{ id: 99, days: 3, status: "draft", start_date: DAYS[0].date, end_date: "2026-12-15",
          theme_json: { startPoint: START } }]];
      }
      if (/FROM trip_days/.test(sql)) return [[...DAYS, { id: 103, day_number: 3, date: "2026-12-15" }]];
      if (/td.day_number < \?/.test(sql)) return [[lodging]];
      if (/td.day_number = \?/.test(sql)) return [[makeStop(203, DAYS[1])]];
    },
  });
  const detail = await getTripDetail(5, 99, 2);
  assert.equal(detail.tripConfig.startPoint.kind, "lodging");
  assert.equal(detail.tripConfig.endPoint, null);
});

test("a reservation outside the day window is kept by stretching the day; a lodging's time lock does not apply", async (t) => {
  // User decision 2026-12-16: 08:30 is before the 10:00 day start, so day 1 starts at 08:30. A night
  // lodging is not a timed visit, so its time is the computed arrival.
  const { calls } = setUp(t, {
    stops: [
      makeStop(201, DAYS[0], { day_locked: 1, time_locked: 1, arrival_time: "08:30:00", leave_time: "09:00:00" }),
      makeStop(202, DAYS[0], { day_locked: 1 }),
      makeStop(203, DAYS[0], { category_key: "lodging", day_locked: 1, time_locked: 1, arrival_time: "23:00:00", leave_time: "23:00:00" }),
    ],
  });
  assert.equal(await optimizeTripRoute(5, 99), true);
  const update = (id) => calls.find(({ sql, params }) =>
    /stop_order = \?/.test(sql) && /travel_minutes_from_prev = \?/.test(sql) && params.at(-1) === id);
  for (const id of [201, 202, 203]) {
    const call = update(id);
    assert.ok(call, `stop ${id} is saved as a routed stop`);
    assert.equal((call.sql.match(/\?/g) ?? []).length, call.params.length, `stop ${id} parameters`);
  }
  assert.deepEqual(update(201).params.slice(0, 3), [1, "08:30:00", "09:00:00"]);
  // The night lodging is saved at its computed arrival, after the last visit leaves.
  assert.notEqual(update(203).params[1], "23:00:00");
  assert.equal(update(203).params[1], update(203).params[2]);
  assert.ok(update(203).params[1] >= update(202).params[2]);
  const payload = analysisPayload(calls.findLast(({ sql }) => /INSERT INTO trip_analyses/.test(sql)));
  assert.ok(!payload.warnings.some(({ noteKind }) => noteKind === "fixed_time_ignored"));
});

test("a stop at (0,0) is kept out of the route and the distance (moved from the legacy optimizer tests)", async (t) => {
  const { calls } = setUp(t, {
    stops: [makeStop(201), makeStop(202, DAYS[0], { lat: 0, lng: 0 })],
  });
  assert.equal(await optimizeTripRoute(5, 99), true);
  const analysis = calls.findLast(({ sql }) => /INSERT INTO trip_analyses/.test(sql));
  // Only start → 201 (about 0.1 km) counts; a (0,0) leg would add thousands of kilometres.
  assert.ok(analysis.params[2] > 0 && analysis.params[2] < 1, `distance ${analysis.params[2]}`);
  const payload = analysisPayload(analysis);
  assert.deepEqual(payload.warnings.find(({ kind }) => kind === "unscheduled")?.stopIds, ["202"]);
  assert.ok(Object.values(payload.routeSegmentsByDay).flat().every(({ id }) => !id.includes("202")));
});
