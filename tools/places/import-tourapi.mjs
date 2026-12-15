// Fills opening hours from TourAPI (Korea Tourism Organization, KorService2) for public places whose
// hours are still unknown.
//   node tools/places/import-tourapi.mjs [--dry-run] [--max-calls 900] [--limit N]
// Needs TOUR_API_KEY (data.go.kr service key, encoded or decoded) in apps/api/.env; the key is
// never printed. For each place, locationBasedList2 lists TourAPI items within 150 m; the item with
// the most similar name (lib/match.mjs) is read with detailIntro2 and parsed by lib/tourHours.mjs.
// Responses are cached in tools/places/cache/tour/, so reruns spend no calls on places already seen
// and a run can stop at the daily quota (--max-calls) and continue the next day.
// Run it after build-profiles.mjs, which replaces every place's hours. Data: Korea Tourism
// Organization TourAPI; credit the source as the data.go.kr terms require (see README).
import mysql from "mysql2/promise";
import { pathToFileURL } from "node:url";
import { dbConfig } from "../db-config.mjs";
import { PUBLIC_SOURCE_TYPES, hasFlag, readArg, readJsonCache, readSecret, rollbackAndLog, sleep, writeJsonCache } from "./lib/common.mjs";
import { findBestMatch } from "./lib/match.mjs";
import { hoursFromTourIntro } from "./lib/tourHours.mjs";

const BASE_URL = "https://apis.data.go.kr/B551011/KorService2";
const RADIUS_METERS = 150;
const CALL_GAP_MS = 120;
const SOURCE = "tourapi";

export class QuotaReached extends Error {}

export function createTourClient(key, { maxCalls, fetchImpl = fetch, readCache = readJsonCache, writeCache = writeJsonCache }) {
  // An encoded key (contains %) goes into the URL as is; a decoded key is encoded once.
  const serviceKey = key.includes("%") ? key : encodeURIComponent(key);
  const secrets = [...new Set([key, serviceKey, encodeURIComponent(key)])].filter(Boolean);
  try {
    secrets.push(decodeURIComponent(key));
  } catch {
    // Not a valid encoded key; the other forms are already covered.
  }
  const redact = (text) => secrets.reduce((out, secret) => out.split(secret).join("[REDACTED]"), String(text));
  let calls = 0;
  async function call(operation, params, cacheName) {
    const cached = readCache(cacheName);
    if (cached) return cached;
    if (calls >= maxCalls) throw new QuotaReached(`call budget ${maxCalls} reached`);
    calls += 1;
    if (calls > 1) await sleep(CALL_GAP_MS);
    try {
      const query = new URLSearchParams({ MobileOS: "ETC", MobileApp: "TripFlow", _type: "json", ...params });
      const response = await fetchImpl(`${BASE_URL}/${operation}?serviceKey=${serviceKey}&${query}`);
      const text = await response.text();
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        // Errors come back as XML/text; never echo the URL (it carries the key).
        throw new Error(`${operation}: HTTP ${response.status}, non-JSON response ${text.slice(0, 120)}`);
      }
      const code = body?.response?.header?.resultCode;
      if (code !== "0000") throw new Error(`${operation}: result ${code ?? "missing"} ${body?.response?.header?.resultMsg ?? ""}`);
      const items = body.response.body?.items?.item ?? [];
      const result = Array.isArray(items) ? items : [items];
      writeCache(cacheName, result);
      return result;
    } catch (error) {
      // A fresh error: the original (and its cause chain) may carry the request URL.
      throw new Error(redact(error?.message ?? error));
    }
  }
  return { call, get calls() { return calls; } };
}

export async function lookupHours(client, place) {
  const nearby = await client.call(
    "locationBasedList2",
    { mapX: String(place.lng), mapY: String(place.lat), radius: String(RADIUS_METERS), numOfRows: "30", pageNo: "1", arrange: "E" },
    `tour/near_${place.id}.json`,
  );
  const candidates = nearby
    .filter((item) => item.mapx && item.mapy && item.title)
    .map((item) => ({ lat: Number(item.mapy), lng: Number(item.mapx), names: [item.title], item }))
    .filter((candidate) => Number.isFinite(candidate.lat) && Number.isFinite(candidate.lng));
  const match = findBestMatch({ lat: place.lat, lng: place.lng, names: [place.name] }, candidates, { maxMeters: RADIUS_METERS });
  if (!match) return { status: "no match" };
  const { contentid: contentId, contenttypeid: contentTypeId } = match.candidate.item;
  const [intro] = await client.call("detailIntro2", { contentId, contentTypeId }, `tour/intro_${contentId}.json`);
  return { ...hoursFromTourIntro(contentTypeId, intro), contentId, title: match.candidate.item.title };
}

// Public places whose hours are unknown. A limit is a bound parameter, and only a positive safe integer counts.
export function buildPlacesQuery(limit) {
  const placeholders = PUBLIC_SOURCE_TYPES.map(() => "?").join(", ");
  const params = [...PUBLIC_SOURCE_TYPES];
  let limitClause = "";
  if (Number.isSafeInteger(limit) && limit > 0) {
    limitClause = "LIMIT ?";
    params.push(limit);
  }
  const sql = `
      SELECT p.id, p.name, p.lat, p.lng
      FROM places p
      INNER JOIN place_profiles pp ON pp.place_id = p.id
      WHERE p.source_type IN (${placeholders}) AND pp.hours_known = 0 AND p.lat IS NOT NULL AND p.lng IS NOT NULL
      ORDER BY p.id
      ${limitClause}
    `;
  return { sql, params };
}

async function saveHours(connection, placeId, week) {
  await connection.beginTransaction();
  try {
    await connection.query("DELETE FROM place_opening_hours WHERE place_id = ?", [placeId]);
    for (const [weekday, intervals] of week.entries()) {
      for (const { open, close } of intervals) {
        await connection.query(
          "INSERT INTO place_opening_hours (place_id, weekday, open_minute, close_minute, source) VALUES (?, ?, ?, ?, ?)",
          [placeId, weekday, open, close, SOURCE],
        );
      }
    }
    await connection.query("UPDATE place_profiles SET hours_known = 1 WHERE place_id = ?", [placeId]);
    await connection.commit();
  } catch (error) {
    await rollbackAndLog(connection, error);
    throw error;
  }
}

async function main() {
  const dryRun = hasFlag("dry-run");
  const maxCalls = Number(readArg("max-calls", "900"));
  const limit = Number(readArg("limit", "0"));
  const key = readSecret("TOUR_API_KEY");
  if (!key) throw new Error("TOUR_API_KEY is not set in apps/api/.env");
  const client = createTourClient(key, { maxCalls });
  const connection = await mysql.createConnection(dbConfig);
  const stats = { places: 0, saved: 0, noMatch: 0, unknown: 0, unsupported: 0, stoppedAtQuota: false };
  try {
    const { sql, params } = buildPlacesQuery(limit);
    const [places] = await connection.query(sql, params);
    for (const place of places) {
      let result;
      try {
        result = await lookupHours(client, { ...place, lat: Number(place.lat), lng: Number(place.lng) });
      } catch (error) {
        if (error instanceof QuotaReached) {
          stats.stoppedAtQuota = true;
          break;
        }
        throw error;
      }
      stats.places += 1;
      if (result.status === "ok") {
        stats.saved += 1;
        if (!dryRun) await saveHours(connection, place.id, result.week);
      } else if (result.status === "no match") stats.noMatch += 1;
      else if (result.status === "unsupported") stats.unsupported += 1;
      else stats.unknown += 1;
    }
  } finally {
    await connection.end();
  }
  console.log(JSON.stringify({ ...stats, apiCalls: client.calls, dryRun }));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
