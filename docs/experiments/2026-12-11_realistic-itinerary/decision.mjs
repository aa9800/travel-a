import { bootstrap, mean, median, quantile, wilcoxonLess } from "../2026-12-11_algorithm-comparison/stats.mjs";
import { MODES } from "./common.mjs";

const B = 10000, BOOTSTRAP_SEED = 7399;
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

export function bootstrapIndices(n) {
  return [Math.floor(0.025 * n) - 1, Math.ceil(0.975 * n) - 1];
}

export function verdict(controls, rules) {
  if (controls.includes(false) || rules.includes(null)) return "undecidable";
  return rules.every(Boolean) ? "pass" : "fail";
}

export function applyRules({ m1, m2, m3, m4, m5, m6 }) {
  return {
    m1: m1.trips > 0 ? m1.new <= m1.cur && (m1.cur < 20 || 4 * m1.new <= m1.cur) &&
      100 * m1.zeroNew >= 95 * m1.trips : null,
    m2: m2.delta === null || m2.lower === null ? null : m2.delta >= 0.20 && m2.lower > 0,
    m3: m3.n ? m3.median <= 1.05 && m3.p90 <= 1.25 : null,
    m4: MODES.every((mode) => m4[mode].n) ? MODES.every((mode) => m4[mode].new <= m4[mode].cur) : null,
    m5: m5.n ? m5.new <= m5.cur && m5.badNew <= m5.badCur : null,
    m6: m6.stops ? 100 * m6.new <= 2 * m6.stops && m6.maxNew <= 1 : null,
  };
}

export function routeMetrics(pairs) {
  const cur = pairs.map((p) => p.cur), next = pairs.map((p) => p.next);
  const known = pairs.filter(({ trip }) => trip.stops.some((stop) => stop.hoursKnown));
  const ratios = pairs.map((p) => p.cur.m3Travel > 0 ? p.next.m3Travel / p.cur.m3Travel :
    p.next.m3Travel === 0 ? 1 : Infinity);
  return {
    m1: { trips: known.length, cur: sum(known.map((p) => p.cur), "m1Closed"),
      new: sum(known.map((p) => p.next), "m1Closed"), zeroNew: known.filter((p) => p.next.m1Closed === 0).length },
    m3: { n: ratios.length, median: ratios.length ? median(ratios) : null, p90: ratios.length ? quantile(ratios, 0.9) : null,
      totalCur: sum(cur, "m3Travel"), totalNew: sum(next, "m3Travel") },
    m5: { n: pairs.length, cur: sum(cur, "m5Overtime"), new: sum(next, "m5Overtime"),
      badCur: sum(cur, "m5BadDays"), badNew: sum(next, "m5BadDays") },
  };
}

// Input includes all 60 sets even when a set has no usable paired modes.
export function summarizePairs(pairs, setIds) {
  const groups = new Map(setIds.map((set) => [set, []]));
  for (const pair of pairs) groups.get(pair.trip.set).push(pair);
  const cur = pairs.map((p) => p.cur), next = pairs.map((p) => p.next);
  const mealGroups = [...groups.values()].map((group) => {
    const eligible = group.filter((p) => p.cur.m2Opp > 0);
    // 60 is divisible by every possible opportunity count (1–6). Keep the point
    // estimate and resample sums exact up to the final division at the threshold.
    return { n: eligible.length, ticks: eligible.reduce((total, p) =>
      total + (p.next.m2Hits - p.cur.m2Hits) * (60 / p.cur.m2Opp), 0) };
  });
  const mealN = sum(mealGroups, "n");
  const mealMean = (sample) => sum(sample, "ticks") / (60 * sum(sample, "n"));
  const indices = bootstrapIndices(B);
  let emptyDraws = 0;
  const sampled = mealN ? bootstrap(mealGroups, (sample) => {
    const value = mealMean(sample);
    if (Number.isFinite(value)) return value;
    emptyDraws++;
    return -Infinity; // An empty draw cannot support a positive lower bound.
  }, B, BOOTSTRAP_SEED) : [];
  const bounds = indices.map((i) => Number.isFinite(sampled[i]) ? sampled[i] : null);
  const m4 = Object.fromEntries(MODES.map((mode) => {
    const subset = pairs.filter((pair) => pair.trip.mode === mode);
    return [mode, { n: subset.length, cur: sum(subset.map((p) => p.cur), "m4WalkOverDays"),
      new: sum(subset.map((p) => p.next), "m4WalkOverDays") }];
  }));
  const pairedSets = [...groups.values()].filter((group) => group.length);
  const setDeltas = pairedSets.map((group) => mean(group.map((p) => p.next.m3Travel - p.cur.m3Travel)));
  return {
    n: pairs.length,
    ...routeMetrics(pairs),
    m2: { n: mealN, delta: mealN ? mealMean(mealGroups) : null, lower: bounds[0], upper: bounds[1],
      bootstrap: { draws: B, seed: BOOTSTRAP_SEED, indices, sets: setIds.length, emptyDraws } },
    m4,
    m6: { stops: pairs.reduce((total, p) => total + p.trip.stops.length, 0), cur: sum(cur, "m6Dropped"),
      new: sum(next, "m6Dropped"), maxNew: Math.max(0, ...next.map((p) => p.m6Dropped)) },
    m7: { cur: sum(cur, "m7FoodInRow"), new: sum(next, "m7FoodInRow") },
    wilcoxon: { pairs: setDeltas.length, completeModeSets: pairedSets.filter((g) => g.length === MODES.length).length,
      ...wilcoxonLess(setDeltas) },
  };
}
