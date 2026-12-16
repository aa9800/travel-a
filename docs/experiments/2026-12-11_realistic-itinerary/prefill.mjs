// Usage: node prefill.mjs <newApiDir> <Geofabrik ISO date> <Geofabrik PBF SHA-256>
import { readFileSync } from "node:fs";
import { apiRevision, isMain, local, openDb, readJson, sha256, tripPoints, writeJson } from "./common.mjs";
import { checkMatrix, frozenLegs, loadCache, loadRouting } from "./frozen-cache.mjs";

if (isMain(import.meta.url)) {
  const [apiDir, date, pbfSha256] = process.argv.slice(2);
  const timestamp = Date.parse(date);
  if (process.argv.length !== 5 || !Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString().slice(0, 10) !== date || !/^[0-9a-f]{64}$/i.test(pbfSha256)) {
    throw new Error("Usage: node prefill.mjs <newApiDir> <Geofabrik ISO date> <Geofabrik PBF SHA-256>");
  }
  if (process.env.TRIPFLOW_MATRIX) throw new Error("Prefill requires the normal matrix");
  const systemSha = apiRevision(apiDir);
  const meta = readJson("trips.meta.json");
  const db = await openDb(apiDir);
  try {
    const routing = await loadRouting(apiDir);
    const [[{ count }]] = await db.query("SELECT COUNT(*) AS count FROM travel_time_cache");
    if (Number(count) !== 0) throw new Error("Start prefill with an empty travel_time_cache for this OSRM data version");
    for (const trip of meta.trips) {
      const points = tripPoints(trip);
      const matrix = await routing.getTravelMatrix(points, trip.mode, { db });
      const allowed = trip.mode === "transit" ? ["osrm", "cache", "estimate"] : ["osrm", "cache"];
      checkMatrix(matrix, points, trip.mode, routing.pointKey, allowed);
    }
    const cache = await loadCache(db);
    for (const trip of meta.trips) await frozenLegs(trip, routing, cache);
    writeJson("cache.meta.json", {
      hash: cache.hash, rows: cache.count, poolHash: meta.pool.hash, systemSha,
      tripsSha256: sha256(readFileSync(local("trips.meta.json"))),
      osrm: { date, pbfSha256: pbfSha256.toLowerCase() },
    });
    console.log(`Frozen ${cache.count} cache rows, SHA-256 ${cache.hash}`);
  } finally {
    await db.end();
  }
}
