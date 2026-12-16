// Adds Seoul restaurants, cafes and sights from the Kakao Local category search to `places`.
//   node tools/places/import-kakao.mjs [--dry-run] [--refresh] [--env-file apps/api/.env]
// Reads KAKAO_REST_API_KEY from the env or the API .env (never printed). Responses are cached in
// tools/places/cache/kakao/ so a rerun sends no requests unless --refresh. Rows already present
// (same Kakao id, or a public place with a similar name within 80 m) are skipped; existing rows
// are never changed. New rows are public reference data: source_type 'seed', provider 'kakao'.
import mysql from "mysql2/promise";
import { pathToFileURL } from "node:url";
import { dbConfig } from "../db-config.mjs";
import { PUBLIC_SOURCE_TYPES, hasFlag, readJsonCache, readSecret, rollbackAndLog, sleep, writeJsonCache } from "./lib/common.mjs";
import { findBestMatch } from "./lib/match.mjs";

const KAKAO_CATEGORY_URL = "https://dapi.kakao.com/v2/local/search/category.json";
const REQUEST_GAP_MS = 300;
const RADIUS_M = 1200;
const REGION = "서울";

export const AREAS = [
  { key: "hongdae", label: "홍대·연남", lat: 37.5585, lng: 126.9235 },
  { key: "seongsu", label: "성수", lat: 37.5446, lng: 127.0559 },
  { key: "jongno", label: "종로·익선동", lat: 37.5728, lng: 126.9905 },
  { key: "bukchon", label: "북촌·삼청", lat: 37.5826, lng: 126.983 },
  { key: "gwanghwamun", label: "광화문·서촌", lat: 37.5776, lng: 126.9717 },
  { key: "myeongdong", label: "명동·남산", lat: 37.5609, lng: 126.9862 },
  { key: "itaewon", label: "이태원·한남", lat: 37.5357, lng: 126.9965 },
  { key: "jamsil", label: "잠실", lat: 37.5112, lng: 127.0982 },
  { key: "yeouido", label: "여의도", lat: 37.5251, lng: 126.9255 },
  { key: "gangnam", label: "강남·신사", lat: 37.5205, lng: 127.0228 },
];

// Kakao group code -> pages to fetch (15 per page) and how many to keep per area.
const GROUPS = [
  { code: "FD6", pages: 3, keep: 26 },
  { code: "CE7", pages: 2, keep: 12 },
  { code: "AT4", pages: 2, keep: 10 },
  { code: "CT1", pages: 1, keep: 5 },
];

// Not trip stops even though Kakao files them under food or culture.
const EXCLUDED_SEGMENTS = new Set(["영화관", "도서관", "문화원", "문화센터", "연습실", "공연기획사", "푸드코트", "구내식당", "편의점"]);

// Rows a public import must not duplicate; private (user) rows do not count.
export function isPublicRow(row) {
  return PUBLIC_SOURCE_TYPES.includes(row.source_type);
}

export function knownKakaoIdsOf(rows) {
  return new Set(rows.filter((row) => row.provider === "kakao").map((row) => String(row.provider_place_id)));
}

export function categorySegments(categoryName) {
  return String(categoryName ?? "")
    .split(">")
    .map((segment) => segment.trim())
    .filter(Boolean);
}

export function toCategoryKey(groupCode, categoryName) {
  const segments = categorySegments(categoryName);
  if (groupCode === "CE7") return "cafe";
  if (groupCode === "FD6") return segments.includes("간식") ? "cafe" : "restaurant";
  if (segments.includes("전망대")) return "view";
  if (segments.some((s) => s === "공원" || s === "도시근린공원" || s === "산")) return "activity";
  return "attraction";
}

// "음식점 > 한식 > 육류,고기 > 삼겹살" -> "육류,고기"; "음식점 > 분식" -> "분식".
export function toCategoryLabel(categoryName) {
  const segments = categorySegments(categoryName);
  return (segments[2] ?? segments[segments.length - 1] ?? "").slice(0, 60);
}

async function fetchPage(apiKey, area, group, page, refresh) {
  const cacheName = `kakao/${area.key}_${group.code}_${page}.json`;
  const cached = refresh ? null : readJsonCache(cacheName);
  if (cached) return { data: cached, fromCache: true };

  const params = new URLSearchParams({
    category_group_code: group.code,
    x: String(area.lng),
    y: String(area.lat),
    radius: String(RADIUS_M),
    page: String(page),
    size: "15",
    sort: "accuracy",
  });
  const response = await fetch(`${KAKAO_CATEGORY_URL}?${params}`, {
    headers: { Authorization: `KakaoAK ${apiKey}` },
  });
  if (!response.ok) {
    throw new Error(`Kakao ${group.code} ${area.key} p${page}: HTTP ${response.status}`);
  }
  const data = await response.json();
  writeJsonCache(cacheName, data);
  return { data, fromCache: false };
}

async function collect(apiKey, refresh) {
  const picked = new Map();
  let requests = 0;
  for (const area of AREAS) {
    for (const group of GROUPS) {
      const docs = [];
      for (let page = 1; page <= group.pages; page += 1) {
        const { data, fromCache } = await fetchPage(apiKey, area, group, page, refresh);
        if (!fromCache) {
          requests += 1;
          await sleep(REQUEST_GAP_MS);
        }
        docs.push(...(data.documents ?? []));
        if (data.meta?.is_end) break;
      }
      let kept = 0;
      for (const doc of docs) {
        if (kept >= group.keep) break;
        if (picked.has(doc.id)) continue;
        if (categorySegments(doc.category_name).some((s) => EXCLUDED_SEGMENTS.has(s))) continue;
        picked.set(doc.id, { doc, group: group.code, area: area.key });
        kept += 1;
      }
    }
  }
  return { picked: [...picked.values()], requests };
}

function createIdFactory() {
  // Same shape as trips.repository createId (ms timestamp + 3 digits), but sequential.
  let next = Date.now() * 1000;
  return () => {
    next += 1;
    return next;
  };
}

async function main() {
  const dryRun = hasFlag("dry-run");
  const apiKey = readSecret("KAKAO_REST_API_KEY");
  if (!apiKey) throw new Error("KAKAO_REST_API_KEY is not set (env or --env-file)");

  const { picked, requests } = await collect(apiKey, hasFlag("refresh"));
  console.log(`kakao: ${requests} requests sent, ${picked.length} unique candidates`);

  const connection = await mysql.createConnection(dbConfig);
  try {
    const [existing] = await connection.query(
      "SELECT id, name, lat, lng, provider, provider_place_id, source_type FROM places",
    );
    const publicExisting = existing.filter(isPublicRow);
    const knownKakaoIds = knownKakaoIdsOf(publicExisting);
    const publicRows = publicExisting
      .map((row) => ({ lat: Number(row.lat), lng: Number(row.lng), names: [row.name] }));

    const nextId = createIdFactory();
    const counts = {};
    let skipped = 0;
    const rows = [];
    for (const { doc, group } of picked) {
      const lat = Number(doc.y);
      const lng = Number(doc.x);
      if (knownKakaoIds.has(String(doc.id)) || findBestMatch({ lat, lng, names: [doc.place_name] }, publicRows)) {
        skipped += 1;
        continue;
      }
      const categoryKey = toCategoryKey(group, doc.category_name);
      counts[categoryKey] = (counts[categoryKey] ?? 0) + 1;
      rows.push([
        nextId(),
        doc.place_name.slice(0, 120),
        toCategoryLabel(doc.category_name) || categoryKey,
        categoryKey,
        (doc.road_address_name || doc.address_name || "").slice(0, 255) || null,
        lat.toFixed(7),
        lng.toFixed(7),
        REGION,
        "kakao",
        String(doc.id),
        doc.phone ? doc.phone.slice(0, 60) : null,
        null,
        doc.place_url ? doc.place_url.slice(0, 255) : null,
        null,
        JSON.stringify({ ...doc, group_code: group }),
      ]);
      publicRows.push({ lat, lng, names: [doc.place_name] });
    }

    console.log(`insert ${rows.length}, skipped ${skipped} already present`, counts);
    if (dryRun || rows.length === 0) return;

    await connection.beginTransaction();
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100);
      await connection.query(
        `INSERT INTO places (
          id, name, category, category_key, address, lat, lng, region, provider, provider_place_id,
          phone, website_url, provider_url, opening_hours_json, raw_payload_json, last_synced_at, source_type
        ) VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), 'seed')").join(", ")}`,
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
