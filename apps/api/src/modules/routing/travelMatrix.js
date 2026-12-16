import { getDbPool } from "../../database/mysql.js";
// Fallback reuses the app's existing straight-line formulas instead of copying them.
import {
  CAR_PARKING_PENALTY_MINUTES,
  CAR_WALK_MAX_KM,
  getTravelLeg,
  TRANSIT_WALK_MAX_KM,
} from "./travelEstimate.js";

export { CAR_WALK_MAX_KM, TRANSIT_WALK_MAX_KM } from "./travelEstimate.js";

// --- Constants (exported so the scheduler and tests can read them) ---

// Parking + walking to the car, added to every car leg longer than CAR_WALK_MAX_KM. Planning value, not measured.
export const CAR_OVERHEAD_MINUTES = 8;

// Transit estimate: no free Korean transit router, so the in-vehicle time is derived from the OSRM car
// road distance. All values are planning assumptions, NOT verified against a published source here:
//  - TRANSIT_SPEED_KMH: effective door-to-stop speed of metro/bus mixed trips incl. dwell and transfers.
//    Seoul metro's scheduled average speed is commonly quoted in the low 30s km/h and Seoul city buses
//    around 20 km/h; I could not confirm either figure from an official source, so 24 is a blend.
//  - TRANSIT_ACCESS_EGRESS_MINUTES: walk to the stop plus walk from the stop (about 400 m each at 5 km/h).
//  - TRANSIT_WAIT_MINUTES: half of a typical 8 minute urban headway.
export const TRANSIT_SPEED_KMH = 24;
export const TRANSIT_ACCESS_EGRESS_MINUTES = 8;
export const TRANSIT_WAIT_MINUTES = 4;

// Walked distance inside a non-walked leg (feeds the scheduler's daily walking load). Planning values:
// walk to and from the stop at 5 km/h for TRANSIT_ACCESS_EGRESS_MINUTES; walk to the parked car about 200 m.
export const TRANSIT_ACCESS_EGRESS_WALK_KM = (TRANSIT_ACCESS_EGRESS_MINUTES * 5) / 60;
export const CAR_WALK_TO_CAR_KM = 0.2;

const DEFAULT_URLS = { car: "http://127.0.0.1:5001", walk: "http://127.0.0.1:5002" };
const OSRM_TIMEOUT_MS = 8000;

export function pointKey(point) {
  return `${Number(point.lat).toFixed(5)},${Number(point.lng).toFixed(5)}`;
}

function osrmUrl(profile, options) {
  const fromOptions = profile === "car" ? options.carUrl : options.footUrl;
  const fromEnv = profile === "car" ? process.env.OSRM_CAR_URL : process.env.OSRM_FOOT_URL;
  return (fromOptions || fromEnv || DEFAULT_URLS[profile]).replace(/\/+$/, "");
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

// --- Cache (all failures are swallowed: a broken cache must not break planning) ---

async function readCache(db, profile, keys) {
  const cached = new Map();
  try {
    const [rows] = await db.query(
      "SELECT from_key, to_key, minutes, km FROM travel_time_cache WHERE mode = ? AND from_key IN (?) AND to_key IN (?)",
      [profile, keys, keys],
    );
    for (const row of rows ?? []) {
      cached.set(`${row.from_key}|${row.to_key}`, { minutes: Number(row.minutes), km: Number(row.km) });
    }
  } catch {
    // no cache
  }
  return cached;
}

async function writeCache(db, profile, entries) {
  if (entries.length === 0) return;
  try {
    await db.query(
      "INSERT INTO travel_time_cache (mode, from_key, to_key, minutes, km, source) VALUES ? " +
        "ON DUPLICATE KEY UPDATE minutes = VALUES(minutes), km = VALUES(km), source = VALUES(source), created_at = CURRENT_TIMESTAMP",
      [entries.map((e) => [profile, e.from, e.to, e.minutes, e.km, "osrm"])],
    );
  } catch {
    // cache is best effort
  }
}

// --- OSRM ---

async function fetchOsrmTable(fetchFn, baseUrl, profile, points) {
  const coords = points.map((p) => `${Number(p.lng).toFixed(5)},${Number(p.lat).toFixed(5)}`).join(";");
  const url = `${baseUrl}/table/v1/${profile === "car" ? "driving" : "walking"}/${coords}?annotations=duration,distance`;
  const response = await fetchFn(url, { signal: AbortSignal.timeout(OSRM_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`OSRM ${response.status}`);
  const body = await response.json();
  if (body.code !== "Ok" || !Array.isArray(body.durations) || !Array.isArray(body.distances)) {
    throw new Error(`OSRM ${body.code}`);
  }
  return body;
}

function straightLine(from, to, kind) {
  const leg = getTravelLeg(from, to, kind);
  return { minutes: leg.rawMinutes ?? leg.minutes, km: leg.distanceKm };
}


// Raw (profile-only) matrix for "walk" or "car": cache first, one OSRM table for the rest, estimate last.
// Returns unrounded { minutes, km, sources } where sources[i][j] is "cache" | "osrm" | "estimate".
async function rawMatrix(points, profile, options, ctx) {
  const n = points.length;
  const keys = points.map(pointKey);
  const grid = (value) => Array.from({ length: n }, () => Array(n).fill(value));
  const minutes = grid(0);
  const km = grid(0);
  const sources = grid("cache");
  const cached = await readCache(ctx.db, profile, [...new Set(keys)]);

  const missing = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (keys[i] === keys[j]) continue;
      const hit = cached.get(`${keys[i]}|${keys[j]}`);
      if (hit) {
        minutes[i][j] = hit.minutes;
        km[i][j] = hit.km;
      } else {
        missing.push([i, j]);
      }
    }
  }
  if (missing.length === 0) return { minutes, km, sources };

  let table = null;
  try {
    table = await fetchOsrmTable(ctx.fetch, osrmUrl(profile, options), profile, points);
  } catch {
    table = null;
  }

  const fresh = [];
  for (const [i, j] of missing) {
    const seconds = table?.durations?.[i]?.[j];
    const meters = table?.distances?.[i]?.[j];
    if (Number.isFinite(seconds) && Number.isFinite(meters)) {
      minutes[i][j] = seconds / 60;
      km[i][j] = meters / 1000;
      sources[i][j] = "osrm";
      fresh.push({ from: keys[i], to: keys[j], minutes: round(seconds / 60, 2), km: round(meters / 1000, 3) });
    } else {
      const est = straightLine(points[i], points[j], profile === "car" ? "car" : "walk");
      // The estimate for "car" already contains the parking overhead; strip it so it is added once below.
      minutes[i][j] = profile === "car" ? Math.max(0, est.minutes - CAR_PARKING_PENALTY_MINUTES) : est.minutes;
      km[i][j] = est.km;
      sources[i][j] = "estimate";
    }
  }
  await writeCache(ctx.db, profile, fresh);
  return { minutes, km, sources };
}

// A leg is "estimate" if any input it used was estimated, else "osrm" if any was fresh, else "cache".
function legSource(...inputs) {
  if (inputs.includes("estimate")) return "estimate";
  return inputs.includes("osrm") ? "osrm" : "cache";
}

function overallSource(sources) {
  const flat = sources.flatMap((row, i) => row.filter((_, j) => i !== j));
  if (flat.length === 0 || flat.every((s) => s !== "estimate")) return "osrm";
  return flat.every((s) => s === "estimate") ? "estimate" : "mixed";
}

/**
 * points: [{ id, lat, lng }], mode: "walk" | "transit" | "car"  (transit = the app's "subway" type)
 * returns { minutes, km, walkKm, source, sources }; walkKm is the walked part of each leg.
 * options: { fetch, db, carUrl, footUrl, carOverheadMinutes, estimateOnly } (all optional)
 * estimateOnly bypasses both OSRM and its cache.
 * Never throws; falls back to straight-line estimates when OSRM is unreachable.
 */
export async function getTravelMatrix(points, mode, options = {}) {
  if (options.estimateOnly) return estimateOnly(points, mode);

  const n = points.length;
  const grid = (value) => Array.from({ length: n }, () => Array(n).fill(value));
  const minutes = grid(0);
  const km = grid(0);
  const walkKm = grid(0);
  const sources = grid("cache");
  if (n < 2) return { minutes, km, walkKm, source: "osrm", sources };

  const ctx = { fetch: options.fetch ?? globalThis.fetch, db: options.db ?? getDbPool() };
  const overhead = options.carOverheadMinutes ?? CAR_OVERHEAD_MINUTES;
  const keys = points.map(pointKey);
  try {
    const walk = await rawMatrix(points, "walk", options, ctx);
    const car = mode === "walk" ? null : await rawMatrix(points, "car", options, ctx);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j || keys[i] === keys[j]) continue;
        const walked = [walk.minutes[i][j], walk.km[i][j], walk.km[i][j], walk.sources[i][j]];
        let leg = walked;
        if (mode === "car") {
          leg =
            car.km[i][j] <= CAR_WALK_MAX_KM
              ? walked
              : [car.minutes[i][j] + overhead, car.km[i][j], CAR_WALK_TO_CAR_KM, car.sources[i][j]];
        } else if (mode === "transit") {
          // Road distance from the car profile; ride time estimated on top of access, egress and waiting.
          const roadKm = car.km[i][j];
          const ride = TRANSIT_ACCESS_EGRESS_MINUTES + TRANSIT_WAIT_MINUTES + (roadKm / TRANSIT_SPEED_KMH) * 60;
          const useWalk = roadKm <= TRANSIT_WALK_MAX_KM || walk.minutes[i][j] <= ride;
          leg = useWalk
            ? [walk.minutes[i][j], walk.km[i][j], walk.km[i][j], legSource(walk.sources[i][j], car.sources[i][j])]
            : [ride, roadKm, TRANSIT_ACCESS_EGRESS_WALK_KM, legSource(walk.sources[i][j], car.sources[i][j])];
        }
        minutes[i][j] = Math.max(1, Math.round(leg[0]));
        km[i][j] = round(leg[1], 2);
        walkKm[i][j] = round(Math.min(leg[2], leg[1]), 2);
        sources[i][j] = leg[3];
      }
    }
  } catch {
    return estimateOnly(points, mode);
  }
  return { minutes, km, walkKm, source: overallSource(sources), sources };
}

// Last resort: whole matrix from the straight-line formulas in travelEstimate.js.
function estimateOnly(points, mode) {
  const kind = mode === "transit" ? "subway" : mode;
  const n = points.length;
  const grid = (value) => Array.from({ length: n }, () => Array(n).fill(value));
  const minutes = grid(0);
  const km = grid(0);
  const walkKm = grid(0);
  const sources = grid("estimate");
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const leg = getTravelLeg(points[i], points[j], kind);
      minutes[i][j] = leg.minutes;
      km[i][j] = leg.distanceKm;
      walkKm[i][j] = Math.min(leg.distanceKm, leg.kind === "walk" ? leg.distanceKm : kind === "car" ? CAR_WALK_TO_CAR_KM : TRANSIT_ACCESS_EGRESS_WALK_KM);
    }
  }
  return { minutes, km, walkKm, source: "estimate", sources };
}
