// Fills place_profiles and place_opening_hours for every row in `places`.
//   node tools/places/build-profiles.mjs [--dry-run] [--refresh-osm]
// OSM data (ODbL) comes from four Overpass bbox queries over Seoul, cached in
// tools/places/cache/osm/ and reused unless --refresh-osm. A DB place is paired with the OSM
// object of the most similar name within 80 m; its opening_hours (when the parser understands it and it has no PH/SH rule)
// and cuisine are used. cuisine / meal_fit / typical_stay_minutes come from lib/profileRules.mjs.
// Rerunnable: each place's profile and hours are replaced.
// This also removes hours from import-tourapi.mjs; rerun that afterwards (cached, no API calls).
import mysql from "mysql2/promise";
import net from "node:net";
import { pathToFileURL } from "node:url";
import { dbConfig } from "../db-config.mjs";
import { hasFlag, readJsonCache, rollbackAndLog, sleep, writeJsonCache } from "./lib/common.mjs";
import { findBestMatch } from "./lib/match.mjs";
import { hoursFromOsm } from "./lib/openingHours.mjs";
import { deriveProfile } from "./lib/profileRules.mjs";

const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const OVERPASS_GAP_MS = 15000;
// Seoul split into 2 x 2 tiles: [south, west, north, east].
const SEOUL_TILES = (() => {
  const [s, w, n, e] = [37.42, 126.76, 37.71, 127.19];
  const midLat = (s + n) / 2;
  const midLng = (w + e) / 2;
  return [
    [s, w, midLat, midLng],
    [s, midLng, midLat, e],
    [midLat, w, n, midLng],
    [midLat, midLng, n, e],
  ];
})();
const GRID_DEG = 0.002;

// Overpass hosts answer slowly on the first address; Node's 250 ms default gives up too early.
net.setDefaultAutoSelectFamilyAttemptTimeout(3000);

function overpassQuery([s, w, n, e]) {
  const bbox = `${s},${w},${n},${e}`;
  return `[out:json][timeout:180];
(
  nwr["name"]["opening_hours"](${bbox});
  nwr["name"]["cuisine"](${bbox});
  nwr["name"]["amenity"~"^(restaurant|cafe|fast_food|bar|pub|ice_cream)$"](${bbox});
);
out tags center;`;
}

async function loadOsm(refresh) {
  const elements = [];
  for (const [index, tile] of SEOUL_TILES.entries()) {
    const cacheName = `osm/seoul_tile${index}.json`;
    let data = refresh ? null : readJsonCache(cacheName);
    if (!data) {
      if (elements.length > 0 || index > 0) await sleep(OVERPASS_GAP_MS);
      const response = await fetch(OVERPASS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "tripflow-student-project/0.1" },
        body: new URLSearchParams({ data: overpassQuery(tile) }),
      });
      if (!response.ok) throw new Error(`Overpass tile ${index}: HTTP ${response.status}`);
      data = await response.json();
      writeJsonCache(cacheName, data);
      console.log(`overpass tile ${index}: ${data.elements.length} elements fetched`);
    }
    elements.push(...data.elements);
  }
  const seen = new Set();
  return elements
    .filter((el) => {
      const key = `${el.type}/${el.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((el) => ({
      lat: el.lat ?? el.center?.lat,
      lng: el.lon ?? el.center?.lon,
      names: [el.tags.name, el.tags["name:ko"], el.tags["name:en"]].filter(Boolean),
      tags: el.tags,
    }))
    .filter((el) => Number.isFinite(el.lat) && Number.isFinite(el.lng));
}

function buildGrid(items) {
  const grid = new Map();
  for (const item of items) {
    const key = `${Math.floor(item.lat / GRID_DEG)}:${Math.floor(item.lng / GRID_DEG)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(item);
  }
  return (lat, lng) => {
    const gy = Math.floor(lat / GRID_DEG);
    const gx = Math.floor(lng / GRID_DEG);
    const near = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) near.push(...(grid.get(`${gy + dy}:${gx + dx}`) ?? []));
    }
    return near;
  };
}

function kakaoCategoryOf(row) {
  if (row.provider !== "kakao" || !row.raw_payload_json) return null;
  const raw = typeof row.raw_payload_json === "string" ? JSON.parse(row.raw_payload_json) : row.raw_payload_json;
  return raw?.category_name ?? null;
}

async function main() {
  const dryRun = hasFlag("dry-run");
  const osm = await loadOsm(hasFlag("refresh-osm"));
  const nearby = buildGrid(osm);
  console.log(`osm: ${osm.length} named objects`);

  const connection = await mysql.createConnection(dbConfig);
  try {
    const [places] = await connection.query(
      "SELECT id, name, category_key, lat, lng, provider, raw_payload_json FROM places",
    );
    const stats = { places: places.length, osmMatched: 0, hoursKnown: 0, hoursUnparsed: 0, hoursHoliday: 0, cuisine: 0, mealFit: 0, food: 0 };
    const profiles = [];
    const hours = [];
    for (const place of places) {
      const lat = Number(place.lat);
      const lng = Number(place.lng);
      const match = findBestMatch({ lat, lng, names: [place.name] }, nearby(lat, lng));
      const tags = match?.candidate.tags ?? {};
      if (match) stats.osmMatched += 1;

      const kakaoCategory = kakaoCategoryOf(place);
      const profile = deriveProfile({
        categoryKey: place.category_key,
        kakaoCategory,
        osmCuisine: tags.cuisine,
        osmAmenity: tags.amenity,
        name: place.name,
      });
      const { intervals, status } = hoursFromOsm(tags.opening_hours);
      if (status === "unparsed") stats.hoursUnparsed += 1;
      if (status === "holiday") stats.hoursHoliday += 1;
      if (intervals) {
        stats.hoursKnown += 1;
        for (const span of intervals) hours.push([place.id, span.weekday, span.open, span.close, "osm"]);
      }
      if (place.category_key === "restaurant" || place.category_key === "cafe") {
        stats.food += 1;
        if (profile.cuisine) stats.cuisine += 1;
        if (profile.mealFit.length) stats.mealFit += 1;
      }
      const source = [kakaoCategory ? "kakao" : null, match ? "osm" : null].filter(Boolean).join("+") || "rules";
      profiles.push([
        place.id,
        profile.cuisine,
        profile.mealFit.length ? profile.mealFit.join(",") : null,
        profile.typicalStayMinutes,
        intervals ? 1 : 0,
        source,
      ]);
    }
    console.log(stats);
    if (dryRun) return;

    await connection.beginTransaction();
    const ids = places.map((p) => p.id);
    for (let i = 0; i < ids.length; i += 500) {
      await connection.query("DELETE FROM place_opening_hours WHERE place_id IN (?)", [ids.slice(i, i + 500)]);
    }
    for (let i = 0; i < profiles.length; i += 200) {
      const chunk = profiles.slice(i, i + 200);
      await connection.query(
        `INSERT INTO place_profiles (place_id, cuisine, meal_fit, typical_stay_minutes, hours_known, source)
         VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}
         ON DUPLICATE KEY UPDATE cuisine = VALUES(cuisine), meal_fit = VALUES(meal_fit),
           typical_stay_minutes = VALUES(typical_stay_minutes), hours_known = VALUES(hours_known),
           source = VALUES(source)`,
        chunk.flat(),
      );
    }
    for (let i = 0; i < hours.length; i += 500) {
      const chunk = hours.slice(i, i + 500);
      await connection.query(
        `INSERT INTO place_opening_hours (place_id, weekday, open_minute, close_minute, source)
         VALUES ${chunk.map(() => "(?, ?, ?, ?, ?)").join(", ")}`,
        chunk.flat(),
      );
    }
    await connection.commit();
    console.log("done");
  } catch (error) {
    await rollbackAndLog(connection, error);
    throw error;
  } finally {
    await connection.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
