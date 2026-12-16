import "../../../test/helpers/testEnv.js";
import assert from "node:assert/strict";
import { test } from "node:test";

const { getTravelMatrix, pointKey, CAR_OVERHEAD_MINUTES, CAR_WALK_TO_CAR_KM, TRANSIT_ACCESS_EGRESS_WALK_KM, TRANSIT_ACCESS_EGRESS_MINUTES, TRANSIT_WAIT_MINUTES } =
  await import("./travelMatrix.js");

// ~0.2 km, ~1.1 km apart on the same latitude (1 degree lng ~ 88.7 km at lat 37.5)
const A = { id: "a", lat: 37.5, lng: 127.0 };
const NEAR = { id: "near", lat: 37.5, lng: 127.00225 }; // ~0.2 km
const FAR = { id: "far", lat: 37.5, lng: 127.0125 }; // ~1.1 km

// Fake OSRM: durations/distances from a metre-per-point table keyed by profile.
function fakeFetch(calls, { car = 36, foot = 4.5, fail = false } = {}) {
  return async (url) => {
    calls.push(url);
    if (fail) throw new Error("ECONNREFUSED");
    const coords = url.split("/table/v1/")[1].split("/")[1].split("?")[0].split(";").map((c) => Number(c.split(",")[0]));
    const speedKmh = url.includes("/driving/") ? car : foot;
    const dist = coords.map((a) => coords.map((b) => Math.abs(a - b) * 88700));
    return {
      ok: true,
      json: async () => ({
        code: "Ok",
        distances: dist,
        durations: dist.map((row) => row.map((m) => (m / 1000 / speedKmh) * 3600)),
      }),
    };
  };
}

function fakeDb() {
  const store = new Map();
  const calls = [];
  return {
    calls,
    store,
    async query(sql, params) {
      calls.push(sql.split(" ")[0]);
      if (sql.startsWith("SELECT")) {
        const [mode, fromKeys, toKeys] = params;
        const rows = [];
        for (const [k, v] of store) {
          const [m, f, t] = k.split("|");
          if (m === mode && fromKeys.includes(f) && toKeys.includes(t)) {
            rows.push({ from_key: f, to_key: t, minutes: v.minutes, km: v.km });
          }
        }
        return [rows];
      }
      for (const [mode, f, t, minutes, km] of params[0]) store.set(`${mode}|${f}|${t}`, { minutes, km });
      return [{}];
    },
  };
}

test("walk uses OSRM and fills both directions", async () => {
  const urls = [];
  const m = await getTravelMatrix([A, FAR], "walk", { fetch: fakeFetch(urls), db: fakeDb() });
  assert.equal(m.source, "osrm");
  assert.equal(m.minutes[0][0], 0);
  assert.equal(m.minutes[0][1], m.minutes[1][0]);
  assert.ok(Math.abs(m.minutes[0][1] - 15) <= 1, `got ${m.minutes[0][1]}`); // 1.1 km at 4.5 km/h ~ 15 min
  assert.ok(Math.abs(m.km[0][1] - 1.11) < 0.02);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /^http:\/\/127\.0\.0\.1:5002\/table\/v1\/walking\//);
});

test("second request is served from cache without OSRM", async () => {
  const db = fakeDb();
  const urls = [];
  const first = await getTravelMatrix([A, FAR], "walk", { fetch: fakeFetch(urls), db });
  const second = await getTravelMatrix([A, FAR], "walk", { fetch: fakeFetch(urls, { fail: true }), db });
  assert.equal(urls.length, 1);
  assert.deepEqual(second.minutes, first.minutes);
  assert.deepEqual(second.km, first.km);
  assert.ok(db.store.has(`walk|${pointKey(A)}|${pointKey(FAR)}`));
});

test("car walks legs of 0.45 km or less and adds overhead above", async () => {
  const m = await getTravelMatrix([A, NEAR, FAR], "car", { fetch: fakeFetch([]), db: fakeDb() });
  assert.equal(m.source, "osrm");
  // A -> NEAR ~0.2 km: walked, 0.2 km / 4.5 km/h ~ 2.7 min, no overhead
  assert.ok(m.minutes[0][1] < CAR_OVERHEAD_MINUTES);
  // A -> FAR ~1.1 km: 1.1/36 h = 1.85 min + overhead
  assert.equal(m.minutes[0][2], Math.round(1.11 / 36 * 60 + CAR_OVERHEAD_MINUTES));
});

test("car boundary: 0.45 km is walked, just above is driven", async () => {
  const at = { id: "at", lat: 37.5, lng: 127.0 + 450 / 88700 };
  const over = { id: "over", lat: 37.5, lng: 127.0 + 470 / 88700 };
  const m = await getTravelMatrix([A, at, over], "car", { fetch: fakeFetch([]), db: fakeDb() });
  assert.ok(m.minutes[0][1] < CAR_OVERHEAD_MINUTES); // walked (6 min)
  assert.ok(m.minutes[0][2] >= CAR_OVERHEAD_MINUTES); // driven + overhead
});

test("transit adds access, egress and waiting and never beats walking when walking is faster", async () => {
  const m = await getTravelMatrix([A, NEAR, FAR], "transit", { fetch: fakeFetch([]), db: fakeDb() });
  assert.ok(m.minutes[0][1] <= 4); // short leg walked
  const floor = TRANSIT_ACCESS_EGRESS_MINUTES + TRANSIT_WAIT_MINUTES;
  const long = { id: "long", lat: 37.5, lng: 127.1 }; // ~8.9 km
  const m2 = await getTravelMatrix([A, long], "transit", { fetch: fakeFetch([]), db: fakeDb() });
  assert.ok(m2.minutes[0][1] >= floor);
  assert.ok(m2.minutes[0][1] < 8.87 / 4.5 * 60); // faster than walking
});

test("OSRM down: falls back to estimates, never throws", async () => {
  for (const mode of ["walk", "transit", "car"]) {
    const m = await getTravelMatrix([A, FAR, NEAR], mode, { fetch: fakeFetch([], { fail: true }), db: fakeDb() });
    assert.equal(m.source, "estimate");
    assert.ok(m.minutes[0][1] > 0 && m.km[0][1] > 0);
    assert.equal(m.minutes[1][1], 0);
  }
});

test("DB failure does not throw and OSRM still answers", async () => {
  const db = { query: async () => { throw new Error("db down"); } };
  const m = await getTravelMatrix([A, FAR], "walk", { fetch: fakeFetch([]), db });
  assert.equal(m.source, "osrm");
});

test("same point and single point give zeros without calling OSRM", async () => {
  const urls = [];
  const same = await getTravelMatrix([A, { ...A, id: "twin" }], "car", { fetch: fakeFetch(urls), db: fakeDb() });
  assert.deepEqual(same.minutes, [[0, 0], [0, 0]]);
  assert.deepEqual(same.km, [[0, 0], [0, 0]]);
  const one = await getTravelMatrix([A], "walk", { fetch: fakeFetch(urls), db: fakeDb() });
  assert.deepEqual(one.minutes, [[0]]);
  assert.equal(urls.length, 0);
});

test("walkKm and per-leg sources", async () => {
  const db = fakeDb();
  const walk = await getTravelMatrix([A, FAR], "walk", { fetch: fakeFetch([]), db });
  assert.equal(walk.walkKm[0][1], walk.km[0][1]);
  assert.equal(walk.sources[0][1], "osrm");
  const cached = await getTravelMatrix([A, FAR], "walk", { fetch: fakeFetch([], { fail: true }), db });
  assert.equal(cached.sources[0][1], "cache");
  assert.equal(cached.source, "osrm");

  const long = { id: "long", lat: 37.5, lng: 127.1 };
  const car = await getTravelMatrix([A, NEAR, long], "car", { fetch: fakeFetch([]), db: fakeDb() });
  assert.equal(car.walkKm[0][1], car.km[0][1]);
  assert.equal(car.walkKm[0][2], CAR_WALK_TO_CAR_KM);
  const transit = await getTravelMatrix([A, NEAR, long], "transit", { fetch: fakeFetch([]), db: fakeDb() });
  assert.equal(transit.walkKm[0][1], transit.km[0][1]);
  assert.equal(transit.walkKm[0][2], Math.round(TRANSIT_ACCESS_EGRESS_WALK_KM * 100) / 100);

  const down = await getTravelMatrix([A, FAR], "car", { fetch: fakeFetch([], { fail: true }), db: fakeDb() });
  assert.equal(down.sources[0][1], "estimate");
  assert.equal(down.walkKm[0][1], CAR_WALK_TO_CAR_KM);
});
