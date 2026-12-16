// Usage: node run.mjs <apiDir> <CUR1|CUR2|NEW1|NEW2|ABL>
import { apiImport, apiRevision, isMain, isPartition, openDb, readJson, writeJson } from "./common.mjs";

export function unscheduledIds(warningJson) {
  const warning = typeof warningJson === "string" ? JSON.parse(warningJson) : warningJson;
  if (!warning) return [];
  // The pipeline stores { warnings: [{ kind: "unscheduled", stopIds: [...] }] } (realisticPipeline.js);
  // a top-level `unscheduled` array is also accepted.
  const lists = [];
  if (Object.hasOwn(warning, "unscheduled")) lists.push(warning.unscheduled);
  for (const w of Array.isArray(warning.warnings) ? warning.warnings : []) if (w?.kind === "unscheduled") lists.push(w.stopIds);
  const ids = [];
  for (const list of lists) {
    if (!Array.isArray(list) || list.some((id) => !["string", "number"].includes(typeof id))) {
      throw new Error("unscheduled stop ids must be an array of ids");
    }
    ids.push(...list.map(String));
  }
  return ids;
}

async function runTrip(db, optimizeTripRoute, user, trip) {
  const [before] = await db.query("SELECT CAST(id AS CHAR) AS id FROM trip_analyses WHERE trip_id = ?", [trip.tripId]);
  const oldIds = new Set(before.map(({ id }) => id));
  const start = process.hrtime.bigint();
  let returned = null;
  const reasons = [];
  try {
    returned = await optimizeTripRoute(user, trip.tripId);
    if (returned !== true) reasons.push("optimizer did not return true");
  } catch (error) {
    reasons.push(`optimizer threw: ${error?.message ?? String(error)}`);
  }
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  const [after] = await db.query(`SELECT CAST(id AS CHAR) AS id, warning_json FROM trip_analyses
    WHERE trip_id = ? ORDER BY analyzed_at DESC, trip_analyses.id DESC`, [trip.tripId]);
  const fresh = after.filter(({ id }) => !oldIds.has(id));
  if (!fresh.length) reasons.push("no new analysis row");
  let unscheduled = [];
  try {
    unscheduled = unscheduledIds(fresh[0]?.warning_json);
  } catch (error) {
    reasons.push(error.message);
  }
  const [rows] = await db.query(`SELECT CAST(ts.id AS CHAR) AS id, CAST(ts.place_id AS CHAR) AS placeId,
    td.day_number AS day, ts.stop_order AS stopOrder, ts.arrival_time AS arrival, ts.leave_time AS leaveTime,
    ts.travel_minutes_from_prev AS travel, ts.distance_km_from_prev AS km, ts.stay_minutes AS stay
    FROM trip_stops ts JOIN trip_days td ON td.id = ts.trip_day_id
    WHERE td.trip_id = ? ORDER BY td.day_number, ts.stop_order, ts.id`, [trip.tripId]);
  const days = trip.days.map(() => []);
  const expected = new Map(trip.stops.map(({ id, placeId }) => [id, placeId]));
  for (const { day, ...stop } of rows) {
    const group = days[day - 1];
    if (!group) {
      reasons.push(`invalid day number: ${day}`);
      continue;
    }
    group.push(stop);
    if (expected.get(stop.id) !== stop.placeId) reasons.push(`unexpected place for stop ${stop.id}`);
    if (stop.stopOrder !== group.length) reasons.push(`nonconsecutive stop_order on day ${day}`);
  }
  // The app keeps unscheduled stops in trip_stops at the end of their day (realisticPipeline.js); they are
  // listed in warning_json and are not visits, so they are removed from the day orders here.
  const unscheduledSet = new Set(unscheduled);
  for (const day of days) for (let i = day.length - 1; i >= 0; i--) if (unscheduledSet.has(day[i].id)) day.splice(i, 1);
  if (!isPartition(trip, days.map((day) => day.map(({ id }) => id)), unscheduled)) reasons.push("invalid stop partition");
  return { tripId: trip.tripId, returned, ms, valid: reasons.length === 0, reasons,
    analysisId: fresh[0]?.id ?? null, unscheduled, days };
}

if (isMain(import.meta.url)) {
  const [apiDir, label] = process.argv.slice(2);
  if (!apiDir || !/^(CUR[12]|NEW[12]|ABL)$/.test(label)) throw new Error("Usage: node run.mjs <apiDir> <CUR1|CUR2|NEW1|NEW2|ABL>");
  const matrix = process.env.TRIPFLOW_MATRIX || "normal";
  if (matrix !== (label === "ABL" ? "estimate" : "normal")) throw new Error(`Wrong matrix for ${label}`);
  const systemSha = apiRevision(apiDir);
  const meta = readJson("trips.meta.json");
  const db = await openDb(apiDir);
  // The snapshot must cover every matrix leg. Prevent external routing even if a cache lookup fails.
  globalThis.fetch = async () => { throw new Error("Network disabled during benchmark runs"); };
  try {
    // trips.optimizer.js was removed in fdc4ffc (2026-12-16): point apiDir at a checkout from before it, e.g. ed7d97c.
    const { optimizeTripRoute } = await apiImport(apiDir, "src/modules/trips/trips.optimizer.js");
    const results = [];
    for (const trip of meta.trips) results.push(await runTrip(db, optimizeTripRoute, meta.user, trip));
    writeJson(`out-${label}.json`, { label, systemSha, matrix, results });
    console.log(`${label}: ${results.length} trips, ${results.filter((result) => !result.valid).length} invalid`);
  } finally {
    await db.end();
  }
}
