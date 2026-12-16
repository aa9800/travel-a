// Read the raw OSRM cache and reconstruct the trip matrices with the routing implementation.
import { apiImport, sha256, tripPoints } from "./common.mjs";

export const loadRouting = (apiDir) => apiImport(apiDir, "src/modules/routing/travelMatrix.js");
const key = (mode, from, to) => `${mode}|${from}|${to}`;

export async function loadCache(db) {
  const [rows] = await db.query(`SELECT mode, from_key, to_key, minutes, km, source,
    DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
    FROM travel_time_cache ORDER BY mode, from_key, to_key`);
  return {
    hash: sha256(JSON.stringify(rows)),
    count: rows.length,
    entries: new Map(rows.map((row) => [key(row.mode, row.from_key, row.to_key), row])),
  };
}

export function checkMatrix(matrix, points, mode, pointKey, allowed) {
  for (let i = 0; i < points.length; i++) {
    for (let j = 0; j < points.length; j++) {
      if (pointKey(points[i]) === pointKey(points[j])) {
        if (matrix.minutes?.[i]?.[j] !== 0 || matrix.walkKm?.[i]?.[j] !== 0) {
          throw new Error(`Nonzero leg at coincident coordinates: ${mode} ${points[i].id} -> ${points[j].id}`);
        }
        continue;
      }
      const source = matrix.sources?.[i]?.[j];
      const minutes = matrix.minutes?.[i]?.[j];
      const walkKm = matrix.walkKm?.[i]?.[j];
      if (!allowed.includes(source) || !Number.isFinite(minutes) || minutes < 0 ||
          !Number.isFinite(walkKm) || walkKm < 0) {
        throw new Error(`Invalid matrix leg: ${mode} ${points[i].id} -> ${points[j].id} (${source})`);
      }
    }
  }
}

export async function frozenLegs(trip, routing, cache) {
  const points = tripPoints(trip);
  const keys = [...new Set(points.map(routing.pointKey))];
  const profiles = trip.mode === "walk" ? ["walk"] : ["walk", "car"];
  const byProfile = new Map(profiles.map((mode) => [mode, []]));
  for (const mode of profiles) {
    for (const from of keys) {
      for (const to of keys) {
        if (from === to) continue; // travelMatrix uses a zero leg for equal rounded keys.
        const row = cache.entries.get(key(mode, from, to));
        if (!row || row.source !== "osrm" || [row.minutes, row.km].some((v) => v === null ||
            !Number.isFinite(Number(v)) || Number(v) < 0)) {
          throw new Error(`Missing or invalid OSRM cache row: ${mode} ${from} -> ${to}`);
        }
        byProfile.get(mode).push(row);
      }
    }
  }

  // getTravelMatrix swallows I/O errors. Record an attempted write/fetch even if it catches it.
  let forbidden = null;
  const readProfiles = new Set();
  const deny = (action) => {
    forbidden ??= action;
    throw new Error(action);
  };
  const options = {
    fetch: () => deny("OSRM fetch from frozen cache"),
    db: { query: async (sql, [mode, fromKeys, toKeys] = []) => {
      if (!/^SELECT from_key, to_key, minutes, km FROM travel_time_cache WHERE mode = \? AND from_key IN \(\?\) AND to_key IN \(\?\)$/i.test(sql) ||
          !byProfile.has(mode) || !Array.isArray(fromKeys) || !Array.isArray(toKeys) ||
          keys.some((k) => !fromKeys.includes(k) || !toKeys.includes(k))) {
        return deny("Unexpected query against frozen cache");
      }
      readProfiles.add(mode);
      return [byProfile.get(mode).filter((r) => fromKeys.includes(r.from_key) && toKeys.includes(r.to_key))];
    } },
  };
  const matrix = await routing.getTravelMatrix(points, trip.mode, options);
  if (forbidden) throw new Error(forbidden);
  if (keys.length > 1 && profiles.some((mode) => !readProfiles.has(mode))) {
    throw new Error(`Routing did not read the frozen ${trip.mode} inputs`);
  }
  checkMatrix(matrix, points, trip.mode, routing.pointKey, trip.mode === "transit" ? ["cache", "estimate"] : ["cache"]);
  const index = new Map(points.map(({ id }, i) => [id, i]));
  return (from, to) => {
    const i = index.get(from), j = index.get(to);
    if (i === undefined || j === undefined) throw new Error(`Unknown leg: ${from} -> ${to}`);
    return { minutes: matrix.minutes[i][j], walkKm: matrix.walkKm[i][j] };
  };
}
