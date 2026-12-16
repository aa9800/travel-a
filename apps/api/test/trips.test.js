import "./helpers/testEnv.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { installFakeDb } from "./helpers/fakeDb.js";

const { getTripDetail, createTripStop, updateTrip, updateTripStop } = await import("../src/modules/trips/trips.repository.js");

const tripRow = {
  id: 9,
  user_id: 42,
  title: "Trip",
  destination: "서울",
  start_date: "2026-01-01",
  end_date: "2026-01-01",
  days: 1,
  theme_json: null,
  status: "draft",
  featured_saved: 0,
};

test("review8: getTripDetail returns each stop's placeId", async () => {
  installFakeDb((sql) => {
    if (/FROM trips\s+WHERE id = \? AND user_id = \?/.test(sql)) {
      return [[tripRow]];
    }
    if (/FROM trip_days\s+WHERE trip_id = \?/.test(sql)) {
      return [[{ id: 11, day_number: 1, date: "2026-01-01" }]];
    }
    if (/FROM trip_stops ts/.test(sql) && /td\.day_number = \?/.test(sql)) {
      // Like MySQL, a column is only in the row when the query selects it.
      const row = {
        id: 300, trip_day_id: 11, day_number: 1, name: "Stop", stop_order: 1, arrival_time: "10:00:00",
        transport_type: "walk", travel_minutes_from_prev: 0, distance_km_from_prev: 0, congestion_score: 0,
        category_label: "c", category_key: "activity", stay_minutes: 60, map_x: 0, map_y: 0, is_forked: 0,
        address: "", lat: 1, lng: 2, provider: "internal", provider_place_id: null, phone: null,
        website_url: null, provider_url: null, opening_hours_json: null,
      };
      const selectList = sql.slice(0, sql.indexOf("FROM trip_stops"));
      if (/\bts\.place_id\b/.test(selectList)) {
        row.place_id = 555;
      }
      if (/\bts\.leave_time\b/.test(selectList)) {
        row.leave_time = "11:10:00";
      }
      return [[row]];
    }
    return [[]];
  });

  const detail = await getTripDetail(42, "9", 1);

  assert.equal(detail.stops.length, 1);
  assert.equal(detail.stops[0].placeId, "555");
  assert.equal(detail.stops[0].departureTime, "11:10");
});

function installTripForNewStop() {
  return installFakeDb((sql) => {
    if (/FROM trips\s+WHERE id = \? AND user_id = \?/.test(sql)) {
      return [[tripRow]];
    }
    if (/FROM trip_days\s+WHERE trip_id = \? AND day_number = \?/.test(sql)) {
      return [[{ id: 11 }]];
    }
    return [[]];
  });
}

test("review5: createTripStop stores a URL over 255 chars as null instead of a truncated link", async () => {
  const longUrl = `https://example.com/${"a".repeat(300)}`;
  const calls = installTripForNewStop();

  await createTripStop(42, "9", { name: "Cafe", dayNumber: 1, websiteUrl: longUrl, providerUrl: longUrl });

  const insert = calls.find((c) => /INSERT INTO places/.test(c.sql));
  assert.ok(!insert.params.some((value) => typeof value === "string" && value.startsWith("https://example.com/")));
});

test("review5: createTripStop keeps a URL of exactly 255 chars", async () => {
  const url = `https://example.com/${"a".repeat(255 - "https://example.com/".length)}`;
  const calls = installTripForNewStop();

  await createTripStop(42, "9", { name: "Cafe", dayNumber: 1, websiteUrl: url });

  const insert = calls.find((c) => /INSERT INTO places/.test(c.sql));
  assert.ok(insert.params.includes(url));
});

test("stop creation stores explicit locks and defaults older requests to automatic", async () => {
  const calls = installTripForNewStop();
  await createTripStop(42, "9", { name: "Cafe", dayNumber: 1, dayLocked: 1 });
  await createTripStop(42, "9", { name: "Museum", dayNumber: 1 });

  const inserts = calls.filter(({ sql }) => /INSERT INTO trip_stops/.test(sql));
  assert.ok(inserts.every(({ sql }) => /day_locked,\s*time_locked\s*\)/.test(sql)));
  assert.deepEqual(inserts.map(({ params }) => params.at(-2)), [1, 0]);
  assert.deepEqual(inserts.map(({ params }) => params.at(-1)), [0, 0]);
});

test("stop updates and detail reads round-trip the day lock", async () => {
  let dayLocked = 0;
  const day = { id: 11, day_number: 1, date: "2026-01-01" };
  const stop = { id: 300, trip_day_id: 11, place_id: 555, day_number: 1, name: "Cafe", stop_order: 1 };
  installFakeDb((sql, params) => {
    if (/FROM trips\s+WHERE id = \? AND user_id = \?/.test(sql)) return [[tripRow]];
    if (/FROM trip_days\s+WHERE trip_id = \?/.test(sql)) return [[day]];
    if (/WHERE ts.id = \? AND td.trip_id = \?/.test(sql)) {
      return [[{ ...stop, day_locked: /ts\.day_locked/.test(sql) ? dayLocked : undefined }]];
    }
    if (/UPDATE trip_stops/.test(sql) && /day_locked = \?/.test(sql)) dayLocked = params.at(-3);
    if (/FROM trip_stops ts/.test(sql) && /td\.day_number = \?/.test(sql)) {
      return [[{ ...stop, day_locked: /ts\.day_locked/.test(sql) ? dayLocked : undefined }]];
    }
  });

  for (const [payload, expected] of [[{ dayLocked: 1 }, 1], [{ dayLocked: 0 }, 0], [{ dayLocked: 1 }, 1], [{}, 1], [{ name: "Cafe" }, 1], [{ dayLocked: 0 }, 0], [{}, 0]]) {
    assert.equal(await updateTripStop(42, "9", "300", payload), true);
    const detail = await getTripDetail(42, "9", 1);
    assert.equal(detail.stops[0].dayLocked, expected);
  }
});

test("a time lock keeps the reserved time, pins the day, and survives updates that omit it", async () => {
  const state = { dayLocked: 0, timeLocked: 0, time: "10:00" };
  const day = { id: 11, day_number: 1, date: "2026-01-01" };
  const stop = { id: 300, trip_day_id: 11, place_id: 555, day_number: 1, name: "Cafe", stop_order: 1 };
  const row = (sql) => ({
    ...stop,
    arrival_time: `${state.time}:00`,
    day_locked: /ts\.day_locked/.test(sql) ? state.dayLocked : undefined,
    time_locked: /ts\.time_locked/.test(sql) ? state.timeLocked : undefined,
  });
  installFakeDb((sql, params) => {
    if (/FROM trips\s+WHERE id = \? AND user_id = \?/.test(sql)) return [[tripRow]];
    if (/FROM trip_days\s+WHERE trip_id = \?/.test(sql)) return [[day]];
    if (/WHERE ts.id = \? AND td.trip_id = \?/.test(sql)) return [[row(sql)]];
    if (/UPDATE trip_stops/.test(sql) && /time_locked = \?/.test(sql)) {
      state.time = String(params[2]).slice(0, 5);
      state.dayLocked = params.at(-3);
      state.timeLocked = params.at(-2);
    }
    if (/FROM trip_stops ts/.test(sql) && /td\.day_number = \?/.test(sql)) return [[row(sql)]];
  });

  for (const [payload, expected] of [
    [{ timeLocked: 1, time: "13:00" }, { timeLocked: 1, dayLocked: 1, time: "13:00" }],
    [{ name: "Cafe" }, { timeLocked: 1, dayLocked: 1, time: "13:00" }],
    [{ timeLocked: 1, dayLocked: 0 }, { timeLocked: 1, dayLocked: 1, time: "13:00" }],
    [{ timeLocked: 0 }, { timeLocked: 0, dayLocked: 1, time: "13:00" }],
  ]) {
    assert.equal(await updateTripStop(42, "9", "300", payload), true);
    const detail = await getTripDetail(42, "9", 1);
    assert.deepEqual(
      { timeLocked: detail.stops[0].timeLocked, dayLocked: detail.stops[0].dayLocked, time: detail.stops[0].time },
      expected,
    );
  }
});

function installTripForReplacement({ failSecondInsert = false } = {}) {
  let inserts = 0;
  return installFakeDb((sql) => {
    if (/FROM trips\s+WHERE id = \? AND user_id = \?/.test(sql)) {
      return [[{ ...tripRow, start_date: "2027-01-04" }]];
    }
    if (/FROM trip_days\s+WHERE trip_id = \?/.test(sql)) {
      return [[{ id: 11, day_number: 1 }]];
    }
    if (/INSERT INTO trip_stops/.test(sql) && ++inserts === 2 && failSecondInsert) {
      throw new Error("second stop insert failed");
    }
  });
}

const replacementStops = [
  { name: "Museum", dayNumber: 1 },
  { name: "Cafe", dayNumber: 1 },
];

test("trip update saves dates and replaces stops in one transaction", async () => {
  for (const [startDate, expectedDate] of [
    [undefined, "2027-01-04"],
    ["", "2027-01-04"],
    ["2027-01-05", "2027-01-05"],
  ]) {
    const calls = installTripForReplacement();
    assert.equal(await updateTrip(42, "9", { startDate, stops: replacementStops }), true);
    const tripUpdate = calls.find(({ sql }) => /UPDATE trips\s+SET\s+title/.test(sql));
    const dayUpdate = calls.find(({ sql }) => /UPDATE trip_days/.test(sql));
    assert.equal(tripUpdate.params[2], expectedDate);
    assert.equal(dayUpdate.params[0], expectedDate);
    assert.deepEqual(calls.filter(({ sql }) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)).map(({ sql }) => sql), [
      "BEGIN", "COMMIT",
    ]);
    const begin = calls.findIndex(({ sql }) => sql === "BEGIN");
    const commit = calls.findIndex(({ sql }) => sql === "COMMIT");
    const writes = calls.slice(begin + 1, commit);
    assert.ok(writes.some(({ sql }) => /DELETE.*\b(?:trip_stops|ts)\b/.test(sql)));
    assert.deepEqual(writes.filter(({ sql }) => /INSERT INTO places/.test(sql)).map(({ params }) => params[1]), [
      "Museum", "Cafe",
    ]);
    assert.deepEqual(writes.filter(({ sql }) => /INSERT INTO trip_stops/.test(sql)).map(({ params }) => params[3]), [1, 2]);
  }
});

test("trip update rolls back the metadata and place replacement if a later stop fails", async () => {
  const calls = installTripForReplacement({ failSecondInsert: true });
  await assert.rejects(updateTrip(42, "9", { title: "Changed", stops: replacementStops }), /second stop insert failed/);
  assert.deepEqual(calls.filter(({ sql }) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)).map(({ sql }) => sql), [
    "BEGIN", "ROLLBACK",
  ]);
  assert.ok(calls.some(({ sql }) => /UPDATE trips\s+SET\s+title/.test(sql)));
  assert.equal(calls.filter(({ sql }) => /INSERT INTO trip_stops/.test(sql)).length, 2);
});

test("trip replacement retains the place record for an unchanged location", async () => {
  const calls = installFakeDb((sql) => {
    if (/FROM trips\s+WHERE/.test(sql)) return [[tripRow]];
    if (/FROM trip_days\s+WHERE/.test(sql)) return [[{ id: 11, day_number: 1 }]];
    if (/SELECT ts.id AS stopId/.test(sql)) {
      return [[{
        stopId: 300, id: 555, name: "Museum", categoryKey: "attraction", lat: "37.5", lng: "127.0",
        openingHours: '["Monday 10:00-12:00"]',
      }]];
    }
    if (/AS usage_count/.test(sql)) return [[{ usage_count: 1 }]];
  });

  assert.equal(await updateTrip(42, "9", { startDate: "2027-01-04", stops: [{
    id: "300", name: "Museum", categoryKey: "attraction", lat: 37.5, lng: 127,
    openingHours: ["Monday 10:00-12:00"], stayMinutes: 30,
  }] }), true);
  assert.equal(calls.find(({ sql }) => /INSERT INTO trip_stops/.test(sql)).params[2], 555);
  assert.ok(!calls.some(({ sql }) => /INSERT INTO places|DELETE FROM places/.test(sql)));
});

test("a bulk stop save keeps each stop's day, reserved time and pins when the payload omits them", async () => {
  const calls = installFakeDb((sql) => {
    if (/FROM trips\s+WHERE id = \? AND user_id = \?/.test(sql)) return [[{ ...tripRow, start_date: "2027-01-04", days: 2 }]];
    if (/FROM trip_days\s+WHERE trip_id = \?/.test(sql)) return [[{ id: 11, day_number: 1 }, { id: 12, day_number: 2 }]];
    if (/ts\.id AS stopId/.test(sql)) {
      return [[
        { stopId: 300, id: 900, name: "Bistro", dayNumber: 2, dayLocked: 1, timeLocked: 1, arrivalTime: "18:00:00" },
        { stopId: 301, id: 901, name: "Cafe", dayNumber: 1, dayLocked: 1, timeLocked: 0, arrivalTime: "11:00:00" },
      ]];
    }
  });
  const stops = [
    { id: "300", name: "Bistro" },
    { id: "301", name: "Cafe", dayNumber: 1, dayLocked: 0, time: "15:00" },
    { name: "New", dayNumber: 1 },
  ];
  assert.equal(await updateTrip(42, "9", { days: 2, stops }), true);
  const inserts = calls.filter(({ sql }) => /INSERT INTO trip_stops/.test(sql));
  assert.deepEqual(
    inserts.map(({ params }) => [params[1], params[4], params.at(-2), params.at(-1)]),
    [[12, "18:00:00", 1, 1], [11, "15:00:00", 0, 0], [11, "10:00:00", 0, 0]],
  );
});

test("a draft's map totals cover every day, not just the selected one", async () => {
  const totalsQueries = [];
  installFakeDb((sql, params) => {
    if (/FROM trips\s+WHERE id = \? AND user_id = \?/.test(sql)) return [[{ ...tripRow, days: 2 }]];
    if (/FROM trip_days\s+WHERE trip_id = \?/.test(sql)) {
      return [[{ id: 11, day_number: 1, date: "2026-01-01" }, { id: 12, day_number: 2, date: "2026-01-02" }]];
    }
    if (/FROM trip_stops ts/.test(sql) && /td\.day_number = \?/.test(sql)) {
      return [[{
        id: 300, trip_day_id: 11, day_number: 1, place_id: 1, name: "Stop", stop_order: 1, arrival_time: "10:00:00",
        transport_type: "walk", travel_minutes_from_prev: 20, distance_km_from_prev: 2, congestion_score: 0,
        category_label: "c", category_key: "activity", stay_minutes: 60, map_x: 0, map_y: 0, is_forked: 0,
        address: "", lat: 1, lng: 2, provider: "internal", provider_place_id: null, phone: null,
        website_url: null, provider_url: null, opening_hours_json: null,
      }]];
    }
    if (/SUM\(ts\.distance_km_from_prev\)/.test(sql)) {
      totalsQueries.push({ sql, params });
      return [[{ distance_km_from_prev: 5.04, travel_minutes_from_prev: 147 }]];
    }
    return [[]];
  });

  const detail = await getTripDetail(42, "9", 1);

  assert.equal(detail.summary.totalDistanceKm, 5);
  assert.equal(detail.summary.totalTravelMinutes, 147);
  // One trip-wide query: both sums, bound to this trip, with no day filter.
  assert.equal(totalsQueries.length, 1);
  assert.match(totalsQueries[0].sql, /SUM\(ts\.travel_minutes_from_prev\)/);
  assert.doesNotMatch(totalsQueries[0].sql, /day_number/);
  assert.deepEqual(totalsQueries[0].params, [9]);
  // The selected day travels 20 minutes, so the trip's 147 minutes must not mark it as a busy day.
  assert.deepEqual(detail.insights, []);
});
