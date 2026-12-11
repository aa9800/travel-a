import test from "node:test";
import assert from "node:assert/strict";
import { AREAS, generateTrips, parsePool, selectStops } from "./gen.mjs";
import { applyRules, bootstrapIndices, summarizePairs, verdict } from "./decision.mjs";
import { frozenLegs } from "./frozen-cache.mjs";
import { repeatSignature, scorecardTrip } from "./evaluate.mjs";
import { scoreTrip } from "./score.mjs";
import { scoreStored } from "./stored-score.mjs";

const place = (id, categoryKey = "attraction", mealFit = [], neighbourhood = "hongdae") => ({
  id: String(id), lat: 37.5 + Number(id) / 100000, lng: 126.9,
  categoryKey, categoryLabel: categoryKey, neighbourhood,
  profile: { placeId: String(id), categoryKey, cuisine: null, mealFit, typicalStayMinutes: null,
    hoursKnown: false, openingHours: [] },
});

const pool = AREAS.flatMap((area, i) => {
  const base = 100 * i + 1;
  return [
    place(base, i % 2 ? "lodging" : "transport", [], area),
    ...Array.from({ length: 4 }, (_, j) => place(base + 1 + j, "restaurant", ["lunch"], area)),
    ...Array.from({ length: 4 }, (_, j) => place(base + 5 + j, "restaurant", ["dinner"], area)),
    ...Array.from({ length: 4 }, (_, j) => place(base + 10 + j, "cafe", [], area)),
    ...Array.from({ length: 14 }, (_, j) => place(base + 15 + j, "attraction", [], area)),
  ];
});

test("pool parser uses the profile contract and canonical hour order", () => {
  const line = JSON.stringify({ id: "42", lat: 37.5, lng: 127, categoryKey: "restaurant", cuisine: null,
    mealFit: "lunch,dinner", hoursKnown: 1, typicalStayMinutes: 45,
    openingHours: [{ weekday: 1, open: 601, close: 900 }, { weekday: 0, open: 700, close: 1500 }] });
  const [p] = parsePool(line);
  assert.deepEqual(p.profile.mealFit, ["lunch", "dinner"]);
  assert.equal(p.profile.hoursKnown, true);
  assert.deepEqual(p.profile.openingHours.map(({ weekday }) => weekday), [0, 1]);
});

test("generator is deterministic and produces 6 strata of 10 paired three-mode inputs", () => {
  const generated = generateTrips(pool);
  const { meta, sql } = generated;
  assert.deepEqual(generated, generateTrips(pool.slice().reverse()));
  assert.equal(meta.seed, 7300);
  assert.equal(meta.sets.length, 60);
  assert.equal(meta.trips.length, 360);
  assert.equal(meta.sets.filter((set) => set.secondary).length, 18);
  for (const days of [1, 2, 3]) {
    for (const withStart of [true, false]) {
      const stratum = meta.sets.filter((set) => set.days === days && set.withStart === withStart);
      assert.equal(stratum.length, 10);
      stratum.forEach((set, i) => {
        assert.equal(set.seed, 7300 + set.set);
        assert.equal(set.primary, AREAS[i % 9]);
        assert.equal(Boolean(set.secondary), (i + 1) % 3 === 0);
        const variants = meta.trips.filter((trip) => trip.set === set.set);
        assert.equal(variants.length, 6);
        for (const type of ["random", "arranged"]) {
          assert.deepEqual(variants.filter((t) => t.inputType === type).map((t) => t.mode), ["walk", "transit", "car"]);
        }
        for (const trip of variants) {
          assert.equal(trip.days[0].weekday, i % 7);
          assert.equal(trip.days.length, days);
          assert.equal(Boolean(trip.start), withStart);
          if (withStart) assert.equal(trip.start.kind, i % 9 % 2 ? "lodging" : "centroid");
          assert.deepEqual(trip.stops.map((p) => p.placeId).sort(), set.placeIds.slice().sort());
          assert.equal(trip.stops.length, set.requested);
          assert.ok(trip.input.every((day) => day.length >= 2 && day[0].arrival === "10:00:00" &&
            day[0].leave === "11:00:00" && day.slice(1).every((row, j) => row.arrival === day[j].leave)));
          assert.ok(trip.stops.some((p) => p.neighbourhood === set.primary));
          if (set.secondary) assert.ok(trip.stops.some((p) => p.neighbourhood === set.secondary));
        }
      });
    }
  }
  assert.match(sql, /'subway',0,0/);
});

test("composition counts a dual-fit place once and prioritizes minimum stops then meals", () => {
  const dual = place(1, "restaurant", ["lunch", "dinner"]);
  const lunch = place(2, "restaurant", ["lunch"]);
  const dinner = place(3, "restaurant", ["dinner"]);
  const cafes = [place(4, "cafe"), place(5, "cafe")];
  const sights = [place(6), place(7, "view"), place(8, "shopping")];
  const result = selectStops([dual, lunch, dinner, ...cafes, ...sights], 2, 5, 8);
  assert.equal(result.selected.length, 5);
  assert.ok([dual, lunch, dinner].every((p) => result.selected.includes(p)));
  assert.equal(result.adjustments.lunchShort + result.adjustments.dinnerShort, 1);
  assert.equal(result.adjustments.cafeCount, 1);

  const minimum = selectStops([lunch, dinner, ...cafes, place(9, "activity")], 2, 8, 12);
  assert.equal(minimum.selected.length, 4);
  assert.equal(minimum.adjustments.stopsShort, 4);
  assert.equal(minimum.adjustments.belowTwoStopsPerDay, 0);
  assert.equal(minimum.adjustments.cafeOutsideRange, true);
});

test("composition preserves the café band before filling discretionary stops", () => {
  const lunch = place(1, "restaurant", ["lunch"]);
  const dinner = place(2, "restaurant", ["dinner"]);
  const cafes = Array.from({ length: 6 }, (_, i) => place(i + 3, "cafe"));
  const sights = [place(20), place(21)];
  const { selected, adjustments } = selectStops([lunch, dinner, ...cafes, ...sights], 1, 8, 8);
  assert.equal(selected.length, 5);
  assert.equal(adjustments.cafeCount, 1);
  assert.equal(adjustments.stopsShort, 3);
});

const criteria = () => ({
  m1: { trips: 100, zeroNew: 95, cur: 20, new: 5 },
  m2: { delta: 0.20, lower: 0.001 },
  m3: { n: 10, median: 1.05, p90: 1.25 },
  m4: Object.fromEntries(["walk", "transit", "car"].map((mode) => [mode, { n: 1, cur: 3, new: 3 }])),
  m5: { n: 10, cur: 40, new: 40, badCur: 1, badNew: 1 },
  m6: { stops: 100, new: 2, maxNew: 1 },
});

test("M1 thresholds: non-worsening, CUR=20 branch, 25% cap and 95% zero", () => {
  const data = criteria();
  const check = (cur, next, zeroNew = 95) => applyRules({ ...data,
    m1: { ...data.m1, cur, new: next, zeroNew } }).m1;
  assert.deepEqual([check(5, 4), check(5, 5), check(5, 6)], [true, true, false]);
  assert.deepEqual([check(19, 6), check(20, 6), check(21, 6)], [true, false, false]);
  assert.deepEqual([check(20, 4), check(20, 5), check(20, 6)], [true, true, false]);
  assert.deepEqual([check(20, 5, 94), check(20, 5, 95), check(20, 5, 96)], [false, true, true]);
});

test("M2 thresholds: inclusive +0.20 point estimate and strictly positive lower bound", () => {
  const data = criteria();
  const check = (delta, lower) => applyRules({ ...data, m2: { delta, lower } }).m2;
  assert.deepEqual([check(0.1999, 0.01), check(0.20, 0.01), check(0.2001, 0.01)], [false, true, true]);
  assert.deepEqual([check(0.20, -0.001), check(0.20, 0), check(0.20, 0.001)], [false, false, true]);
});

test("M3 thresholds: inclusive median 1.05 and p90 1.25", () => {
  const data = criteria();
  const check = (median, p90) => applyRules({ ...data, m3: { ...data.m3, median, p90 } }).m3;
  assert.deepEqual([check(1.049, 1.25), check(1.05, 1.25), check(1.051, 1.25)], [true, true, false]);
  assert.deepEqual([check(1.05, 1.249), check(1.05, 1.25), check(1.05, 1.251)], [true, true, false]);
});

test("M4 non-worsening holds separately in all three modes", () => {
  const data = criteria();
  for (const mode of ["walk", "transit", "car"]) {
    const check = (next) => applyRules({ ...data, m4: { ...data.m4, [mode]: { n: 1, cur: 3, new: next } } }).m4;
    assert.deepEqual([check(2), check(3), check(4)], [true, true, false]);
  }
});

test("M5 thresholds cover total overtime and >30-minute day counts", () => {
  const data = criteria();
  const check = (next, badNew) => applyRules({ ...data, m5: { ...data.m5, new: next, badNew } }).m5;
  assert.deepEqual([check(39, 1), check(40, 1), check(41, 1)], [true, true, false]);
  assert.deepEqual([check(40, 0), check(40, 1), check(40, 2)], [true, true, false]);
  const scores = [29, 30, 31].map((over) => scoreTrip({ days: [{ weekday: 0 }], start: null, mode: "walk",
    stops: [{ id: "a", stay: 660 + over }] }, [["a"]], [], () => assert.fail("unexpected leg")));
  assert.deepEqual(scores.map((score) => score.m5BadDays), [0, 0, 1]);
});

test("M6 thresholds: inclusive 2% and one drop per trip", () => {
  const data = criteria();
  const check = (next, maxNew) => applyRules({ ...data, m6: { ...data.m6, new: next, maxNew } }).m6;
  assert.deepEqual([check(1, 1), check(2, 1), check(3, 1)], [true, true, false]);
  assert.deepEqual([check(0, 0), check(2, 1), check(2, 2)], [true, true, false]);
});

test("verdict priority is undecidable, fail, pass", () => {
  assert.equal(verdict([false], [false]), "undecidable");
  assert.equal(verdict([false], [true]), "undecidable");
  assert.equal(verdict([true], [false, null]), "undecidable");
  assert.equal(verdict([true], [true, false]), "fail");
  assert.equal(verdict([true], [true, true]), "pass");
});

test("set bootstrap uses frozen indices and keeps complementary modes together", () => {
  assert.deepEqual(bootstrapIndices(10000), [249, 9749]);
  assert.deepEqual(bootstrapIndices(101), [1, 98]);
  const trip = { stops: [] };
  const pairs = [1, 2].flatMap((set) => ["walk", "transit", "car"].map((mode, i) => ({
    trip: { ...trip, set, mode },
    cur: { m2Opp: 2, m2Hits: [0, 1, 1][i], m3Travel: [0, 0, 4][i] },
    next: { m2Hits: [2, 0, 1][i], m3Travel: [0, 4, 4][i] },
  })));
  const result = summarizePairs(pairs, [1, 2]);
  assert.equal(result.m2.delta, 1 / 6);
  assert.equal(result.m2.lower, 1 / 6);
  assert.equal(result.m2.upper, 1 / 6);
  assert.equal(result.m3.median, 1);
  assert.equal(result.m3.p90, Infinity);
  assert.equal(result.wilcoxon.pairs, 2);
  assert.equal(result.wilcoxon.completeModeSets, 2);
});

test("walk days just below, at and above each mode's distance cap", () => {
  for (const [mode, cap] of [["walk", 8], ["transit", 5], ["car", 5]]) {
    const trip = { days: [{ weekday: 0 }], start: { id: "start" }, mode, stops: [{ id: "a", stay: 30 }] };
    const results = [cap - 0.01, cap, cap + 0.01].map((walkKm) =>
      scoreTrip(trip, [["a"]], [], () => ({ minutes: 1, walkKm })));
    assert.deepEqual(results.map((r) => r.m4WalkOverDays), [0, 0, 1]);
  }
});

test("frozen scoring requires both directions and verifies cached row provenance", async () => {
  const trip = { mode: "walk", start: { id: "start", key: "a" }, stops: [{ id: "s", key: "b" }] };
  const rows = ["a", "b"].map((from, i, keys) => ({ from_key: from, to_key: keys[1 - i],
    mode: "walk", minutes: 4 + i, km: 0.3, source: "osrm" }));
  const entries = new Map(rows.map((row) => [`walk|${row.from_key}|${row.to_key}`, row]));
  const routing = {
    pointKey: (p) => p.key,
    getTravelMatrix: async (points, mode, { db }) => {
      const keys = points.map((p) => p.key);
      const [hits] = await db.query(
        "SELECT from_key, to_key, minutes, km FROM travel_time_cache WHERE mode = ? AND from_key IN (?) AND to_key IN (?)",
        [mode, keys, keys]);
      return { minutes: [[0, hits[0].minutes], [hits[1].minutes, 0]],
        walkKm: [[0, hits[0].km], [hits[1].km, 0]], sources: [["cache", "cache"], ["cache", "cache"]] };
    },
  };
  const leg = await frozenLegs(trip, routing, { entries });
  assert.deepEqual(leg("start", "s"), { minutes: 4, walkKm: 0.3 });
  assert.deepEqual(leg("s", "start"), { minutes: 5, walkKm: 0.3 });
  rows[1].source = "estimate";
  await assert.rejects(frozenLegs(trip, routing, { entries }), /Missing or invalid OSRM cache row/);
  entries.delete("walk|b|a");
  await assert.rejects(frozenLegs(trip, routing, { entries }), /Missing or invalid OSRM cache row/);
});

test("stored-time scoring uses stored arrivals, departures and travel minutes", () => {
  const trip = { mode: "walk", start: null, days: [{ weekday: 0 }],
    stops: [{ id: "s", categoryKey: "restaurant", mealFit: ["lunch"], stay: 45,
      hoursKnown: true, hours: [{ weekday: 0, open: 660, close: 1200 }] }] };
  const replay = scoreTrip(trip, [["s"]], [], () => assert.fail("unexpected leg"));
  const stored = scoreStored(trip, [[{ id: "s", arrival: "21:00:00", leaveTime: "24:30:00", travel: 20 }]], replay);
  assert.deepEqual([replay.m1Closed, replay.m2Hits, replay.m3Travel, replay.m5Overtime], [0, 1, 0, 0]);
  assert.deepEqual([stored.m1Closed, stored.m2Hits, stored.m3Travel, stored.m5Overtime], [1, 0, 20, 210]);
});

test("unknown meal fit stays in the restaurant sequence but adds no meal opportunity", () => {
  const trip = { mode: "walk", start: null, days: [{ weekday: 0 }],
    stops: ["a", "b"].map((id) => ({ id, categoryKey: "restaurant", mealFit: [], stay: 60 })) };
  const score = scoreTrip(scorecardTrip(trip), [["a", "b"]], [], () => ({ minutes: 0, walkKm: 0 }));
  assert.deepEqual([score.m2Opp, score.m2Hits, score.m7FoodInRow], [0, 0, 1]);
  assert.deepEqual(trip.stops.map((stop) => stop.mealFit), [[], []]);
});

test("unscheduled ids are read from the pipeline's warnings list and from a top-level list", async () => {
  const { unscheduledIds } = await import("./run.mjs");
  assert.deepEqual(unscheduledIds({ warnings: [{ kind: "briefing" }, { kind: "unscheduled", stopIds: [7, "8"] }] }), ["7", "8"]);
  assert.deepEqual(unscheduledIds(JSON.stringify({ unscheduled: ["1"] })), ["1"]);
  assert.deepEqual(unscheduledIds({ warnings: [] }), []);
  assert.throws(() => unscheduledIds({ warnings: [{ kind: "unscheduled", stopIds: "x" }] }));
});

test("A/A signature changes when only a departure time differs", () => {
  const row = (leaveTime) => ({ valid: true, unscheduled: [], days: [[{ id: "1", arrival: "10:00", leaveTime }]] });
  assert.notEqual(repeatSignature(row("11:00")), repeatSignature(row("11:30")));
});

test("generated trips carry the 10:00-21:00 day window to the app", () => {
  const trips = generateTrips(pool).sql.split("\n").filter((line) => line.startsWith("INSERT INTO trips "));
  assert.ok(trips.length > 0);
  for (const line of trips) {
    const theme = JSON.parse(Buffer.from(line.match(/X'([0-9a-f]+)'/)[1], "hex").toString("utf8"));
    assert.equal(theme.startTime, "10:00");
    assert.equal(theme.endTime, "21:00");
  }
});
