// Usage: TRIPFLOW_SKIP_DOTENV=1 MYSQL_*=... node run.mjs <apiDir> <out.json>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [apiDir, outFile] = process.argv.slice(2);
const meta = JSON.parse(fs.readFileSync(new URL("./trips.meta.json", import.meta.url)));
// trips.optimizer.js was removed in fdc4ffc (2026-12-16): point apiDir at a checkout from before it, e.g. ed7d97c.
const { optimizeTripRoute } = await import(pathToFileURL(path.join(apiDir, "src/modules/trips/trips.optimizer.js")));
const { getDbPool } = await import(pathToFileURL(path.join(apiDir, "src/database/mysql.js")));
const pool = getDbPool();
const results = [];
for (const t of meta.trips) {
  const [[{ c: before }]] = await pool.query("SELECT COUNT(*) c FROM trip_analyses WHERE trip_id=?", [t.tripId]);
  const t0 = process.hrtime.bigint();
  let ret = null, error = null;
  try { ret = await optimizeTripRoute(meta.user, t.tripId); } catch (e) { error = String(e?.message ?? e); }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const [[{ c: after }]] = await pool.query("SELECT COUNT(*) c FROM trip_analyses WHERE trip_id=?", [t.tripId]);
  const [rows] = await pool.query(
    `SELECT ts.id sid, td.day_number d, ts.stop_order o, p.id pid, p.lat, p.lng FROM trip_stops ts JOIN trip_days td ON td.id=ts.trip_day_id JOIN places p ON p.id=ts.place_id WHERE td.trip_id=? ORDER BY td.day_number, ts.stop_order, ts.id`, [t.tripId]);
  const days = Array.from({ length: t.days }, () => []);
  for (const r of rows) days[r.d - 1].push({ sid: r.sid, o: r.o, placeId: String(r.pid), lat: +r.lat, lng: +r.lng });
  const reasons = [];
  if (error) reasons.push("threw: " + error);
  if (ret !== true) reasons.push("returned " + JSON.stringify(ret));
  if (!(after > before)) reasons.push("no analysis row");
  const ids = rows.map((r) => r.sid).sort((a, b) => a - b).join(",");
  if (ids !== t.stopIds.slice().sort((a, b) => a - b).join(",")) reasons.push("stop ids changed");
  if (days.some((d) => d.some((x, i) => x.o !== i + 1))) reasons.push("stop_order not 1..n");
  results.push({ tripId: t.tripId, ms, valid: reasons.length === 0, reasons, days: days.map((d) => d.map(({ lat, lng, placeId }) => ({ lat, lng, placeId }))) });
}
fs.writeFileSync(outFile, JSON.stringify(results));
await pool.end();
console.log("done", results.length, "invalid", results.filter((r) => !r.valid).length);
process.exit(0);
