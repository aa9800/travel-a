// Usage: node evaluate.mjs <newApiDir>
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { applyRules, routeMetrics, summarizePairs, verdict } from "./decision.mjs";
import { isMain, isPartition, local, openDb, readJson, sha256, writeJson } from "./common.mjs";
import { frozenLegs, loadCache, loadRouting } from "./frozen-cache.mjs";
import { scoreTrip } from "./score.mjs";
import { scoreStored } from "./stored-score.mjs";

const labels = ["CUR1", "CUR2", "NEW1", "NEW2", "ABL"];
const ordersOf = (days) => days.map((day) => day.map(({ id }) => id));
const signature = (value) => JSON.stringify(value);

export function scorecardTrip(trip) {
  // The scorecard requires explicit lunch/dinner tags. A nonempty marker prevents
  // scoreTrip's legacy empty-restaurant default without changing its restaurant count.
  return { ...trip, stops: trip.stops.map((stop) =>
    stop.categoryKey === "restaurant" && !stop.mealFit.length ? { ...stop, mealFit: ["unknown"] } : stop) };
}

function resultValid(trip, result) {
  return Boolean(result?.valid && result.returned === true && result.analysisId &&
    result.days.length === trip.days.length &&
    result.days.every((day) => day.every((row, i) => row.stopOrder === i + 1)) &&
    isPartition(trip, ordersOf(result.days), result.unscheduled));
}

export function repeatSignature(result) {
  if (!result) return null;
  return signature([result.valid, result.days.map((day) =>
    day.map(({ id, arrival, leaveTime }) => [id, arrival, leaveTime])), result.unscheduled]);
}

function coverage(trips) {
  const bySet = new Map(trips.map((trip) => [trip.set, trip.stops.filter((stop) => stop.hoursKnown).length]));
  const sets = [...bySet.values()].filter(Boolean).length;
  const visits = [...bySet.values()].reduce((sum, n) => sum + n, 0);
  return { ok: sets >= 30 && visits >= 100, sets, visits };
}

function sensitivity(pairs) {
  let visits = 0;
  const sharedPairs = pairs.flatMap((pair) => {
    const nextIds = new Set(pair.nextOrders.flat());
    const shared = new Set(pair.curOrders.flat().filter((id) => nextIds.has(id)));
    if (!shared.size) return [];
    visits += shared.size;
    const trip = scorecardTrip({ ...pair.trip, stops: pair.trip.stops.filter((stop) => shared.has(stop.id)) });
    const score = (orders) => scoreTrip(trip, orders.map((day) => day.filter((id) => shared.has(id))), [], pair.leg);
    return [{ trip, cur: score(pair.curOrders), next: score(pair.nextOrders) }];
  });
  return { trips: pairs.length, tripsWithVisits: sharedPairs.length, visits, ...routeMetrics(sharedPairs) };
}

function compare(trips, left, right, setIds) {
  const pairs = trips.flatMap((trip) => {
    const a = left.get(trip.tripId), b = right.get(trip.tripId);
    if (!a || !b) return [];
    return [{ trip, cur: a.replay, next: b.replay, curOrders: a.orders, nextOrders: b.orders, leg: a.leg,
      storedCur: a.stored, storedNext: b.stored }];
  });
  const stored = pairs.filter((p) => p.storedCur && p.storedNext)
    .map((p) => ({ ...p, cur: p.storedCur, next: p.storedNext }));
  return {
    replay: summarizePairs(pairs, setIds),
    stored: summarizePairs(stored, setIds),
    sensitivity: sensitivity(pairs),
  };
}

async function evaluate(apiDir) {
  const meta = readJson("trips.meta.json");
  const cacheMeta = readJson("cache.meta.json");
  const freeze = readJson("freeze.json");
  const output = Object.fromEntries(labels.map((name) => [name, readJson(`out-${name}.json`)]));
  const resultMaps = Object.fromEntries(labels.map((name) => [name,
    new Map(output[name].results.map((result) => [result.tripId, result]))]));
  const primary = meta.trips.filter((trip) => trip.inputType === "random");
  const secondary = meta.trips.filter((trip) => trip.inputType === "arranged");
  const setIds = meta.sets.map(({ set }) => set);
  const tests = spawnSync(process.execPath, ["--test", "--test-reporter=tap", local("score.test.mjs"), local("harness.test.mjs")], { encoding: "utf8" });
  const controls = {
    unitTests: { ok: tests.status === 0, exitCode: tests.status, tap: tests.stdout, error: tests.error?.message ?? tests.stderr },
    validity: { ok: true, planned: primary.length, minimum: 171, runs: {} },
    repeatability: { ok: true, runs: {} },
    frozenCache: { ok: true, errors: [], expected: cacheMeta, observed: null },
    m1Coverage: null,
  };

  for (const name of labels) {
    const invalid = (trips) => trips.flatMap((trip) => {
      const result = resultMaps[name].get(trip.tripId);
      return resultValid(trip, result) ? [] : [{ tripId: trip.tripId, reasons: result?.reasons?.length ?
        result.reasons : ["missing or inconsistent output"] }];
    });
    const random = invalid(primary), arranged = invalid(secondary);
    const ok = primary.length === 180 && primary.length - random.length >= 171;
    if (name !== "ABL") controls.validity.ok &&= ok;
    controls.validity.runs[name] = { randomValid: primary.length - random.length,
      arrangedValid: secondary.length - arranged.length, randomInvalid: random, arrangedInvalid: arranged };
  }
  for (const system of ["CUR", "NEW"]) {
    const first = resultMaps[system + "1"], second = resultMaps[system + "2"];
    const mismatch = meta.trips.filter((trip) => !first.has(trip.tripId) || !second.has(trip.tripId) ||
      repeatSignature(first.get(trip.tripId)) !== repeatSignature(second.get(trip.tripId)));
    const sameSha = output[system + "1"].systemSha === output[system + "2"].systemSha;
    const randomMismatch = mismatch.filter((t) => t.inputType === "random").map((t) => t.tripId);
    const arrangedMismatch = mismatch.filter((t) => t.inputType === "arranged").map((t) => t.tripId);
    controls.repeatability.ok &&= sameSha && !randomMismatch.length;
    controls.repeatability.runs[system] = { sameSha, randomMismatch, arrangedMismatch };
  }

  const scoring = Object.fromEntries(labels.map((name) => [name, new Map()]));
  const storedErrors = [];
  const cacheControl = controls.frozenCache;
  const cacheError = (error, tripId = null) => {
    cacheControl.ok = false;
    cacheControl.errors.push({ tripId, error: error.message });
  };
  let db;
  try {
    db = await openDb(apiDir);
    const routing = await loadRouting(apiDir);
    const cache = await loadCache(db);
    cacheControl.observed = { hash: cache.hash, rows: cache.count };
    if (cacheMeta.hash !== cache.hash || cacheMeta.rows !== cache.count || cacheMeta.poolHash !== meta.pool.hash ||
        cacheMeta.tripsSha256 !== sha256(readFileSync(local("trips.meta.json"))) ||
        freeze.tripsSha256 !== cacheMeta.tripsSha256 ||
        ["NEW1", "NEW2", "ABL"].some((name) => output[name].systemSha !== cacheMeta.systemSha)) {
      throw new Error("Frozen cache, pool, trip or system revision mismatch");
    }
    for (const trip of meta.trips) {
      let leg;
      try {
        leg = await frozenLegs(trip, routing, cache);
      } catch (error) {
        cacheError(error, trip.tripId);
        continue;
      }
      const scoreInput = scorecardTrip(trip);
      for (const name of labels) {
        const result = resultMaps[name].get(trip.tripId);
        if (!resultValid(trip, result)) continue;
        const orders = ordersOf(result.days);
        const replay = scoreTrip(scoreInput, orders, result.unscheduled, leg);
        let stored = null;
        try {
          stored = scoreStored(trip, result.days, replay);
        } catch (error) {
          storedErrors.push({ run: name, tripId: trip.tripId, error: error.message });
        }
        scoring[name].set(trip.tripId, { orders, replay, stored, leg,
          keptInput: signature(orders) === signature(ordersOf(trip.input)) });
      }
    }
  } catch (error) {
    cacheError(error);
  } finally {
    await db?.end();
  }

  const pairedPrimary = primary.filter((trip) => resultValid(trip, resultMaps.CUR1.get(trip.tripId)) &&
    resultValid(trip, resultMaps.NEW1.get(trip.tripId)));
  controls.m1Coverage = { ...coverage(pairedPrimary), generated: coverage(primary) };
  const cur = scoring.CUR1, next = scoring.NEW1, abl = scoring.ABL;
  const comparison = compare(primary, cur, next, setIds);
  const rules = applyRules(comparison.replay);
  if (!controls.m1Coverage.ok) rules.m1 = null;
  const status = verdict(Object.values(controls).map((control) => control.ok), Object.values(rules));
  const runs = Object.fromEntries(labels.map((name) => {
    const run = scoring[name];
    return [name, { systemSha: output[name].systemSha, matrix: output[name].matrix,
      arrangedKeptInput: secondary.filter((trip) => run.get(trip.tripId)?.keptInput).length,
      scores: [...run].map(([tripId, { replay, stored, keptInput }]) => ({ tripId, replay, stored, keptInput })) }];
  }));
  writeJson("summary.json", {
    verdict: status, freeze, controls, rules, primary: comparison,
    secondary: { arranged: compare(secondary, cur, next, setIds), storedErrors },
    ablation: { newVsAbl: compare(primary, abl, next, setIds), ablVsCur: compare(primary, cur, abl, setIds) },
    runs, pool: meta.pool, composition: meta.sets, developmentOverlap: meta.developmentOverlap,
    hoursAudit: { status: "pending manual comparison", sample: meta.hoursAuditSample },
    transitModel: "Estimate using frozen OSRM road and pedestrian inputs",
    storedWalkKm: "Frozen cache along the stored order, since trip_stops has no walkKm column",
  });
  console.log(`Verdict: ${status}`);
}

if (isMain(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node evaluate.mjs <newApiDir>");
  await evaluate(process.argv[2]);
}
