import { getDbPool } from "../../database/mysql.js";
import { toSafeHttpUrl } from "../../lib/safeUrl.js";
import { canViewPlace, isPrivatePlace, PUBLIC_PLACE_SOURCE_TYPES } from "./places.access.js";
import { parseJsonValue } from "../../lib/json.js";

const PLACE_COLUMNS = `
  id,
  name,
  category,
  category_key,
  address,
  lat,
  lng,
  region,
  provider,
  provider_place_id,
  phone,
  website_url,
  provider_url,
  opening_hours_json,
  source_type,
  last_synced_at
`;
// Several rows can share a provider_place_id (each imported trip clones its places privately).
const PROVIDER_LOOKUP_LIMIT = 20;

function normalizeProvider(value) {
  if (value === "kakao" || value === "google" || value === "internal") {
    return value;
  }

  return "internal";
}

function buildFallbackProviderUrl(place) {
  if (place.provider === "google" && place.provider_place_id) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      place.name,
    )}&query_place_id=${encodeURIComponent(place.provider_place_id)}`;
  }

  return "";
}

// A place is public when a published community route uses it; the viewer owns it when one of
// their trips uses it. A favorites row grants nothing: saving checks visibility first.
export async function getPlaceAccess(placeId, viewerUserId) {
  const db = getDbPool();
  const id = Number(placeId);
  const userId = viewerUserId ?? null;
  const [rows] = await db.execute(
    `
      SELECT
        EXISTS (
          SELECT 1
          FROM trip_stops ts
          INNER JOIN trip_days td ON td.id = ts.trip_day_id
          INNER JOIN community_routes cr ON cr.trip_id = td.trip_id
          WHERE ts.place_id = ? AND cr.status = 'published'
        ) AS linked_to_public_route,
        EXISTS (
          SELECT 1
          FROM trip_stops ts
          INNER JOIN trip_days td ON td.id = ts.trip_day_id
          INNER JOIN trips t ON t.id = td.trip_id
          WHERE ts.place_id = ? AND t.user_id = ?
        ) AS owned_by_viewer
    `,
    [id, id, userId],
  );

  return {
    linkedToPublicRoute: Boolean(Number(rows[0]?.linked_to_public_route ?? 0)),
    ownedByViewer: Boolean(Number(rows[0]?.owned_by_viewer ?? 0)),
  };
}

// Among rows sharing a provider id, the first one this viewer may see (public rows first).
async function findViewablePlaceByProviderId(db, providerPlaceId, viewerUserId) {
  const publicPlaceholders = PUBLIC_PLACE_SOURCE_TYPES.map(() => "?").join(", ");
  const [rows] = await db.execute(
    `
      SELECT ${PLACE_COLUMNS}
      FROM places
      WHERE provider_place_id = ?
      ORDER BY source_type IN (${publicPlaceholders}) DESC, last_synced_at DESC, updated_at DESC, id DESC
      LIMIT ${PROVIDER_LOOKUP_LIMIT}
    `,
    [providerPlaceId, ...PUBLIC_PLACE_SOURCE_TYPES],
  );

  for (const row of rows) {
    const candidate = { sourceType: row.source_type };

    if (!isPrivatePlace(candidate)) {
      return row;
    }

    if (canViewPlace(candidate, await getPlaceAccess(row.id, viewerUserId))) {
      return row;
    }
  }

  return undefined;
}

// placeId: a numeric places.id or a provider place id. viewerUserId only filters the provider
// lookup; callers still check canViewPlace on the result.
export async function getPlaceDetail(placeId, viewerUserId = null) {
  const db = getDbPool();
  const numericId = Number(placeId);
  let place;

  if (Number.isSafeInteger(numericId) && numericId > 0) {
    const [rows] = await db.execute(
      `
        SELECT ${PLACE_COLUMNS}
        FROM places
        WHERE id = ?
        LIMIT 1
      `,
      [numericId],
    );
    place = rows[0];
  }

  if (!place && typeof placeId === "string" && placeId.trim()) {
    place = await findViewablePlaceByProviderId(db, placeId.trim(), viewerUserId);
  }

  if (!place) {
    return null;
  }

  return {
    id: String(place.id),
    name: place.name,
    category: place.category,
    categoryKey: place.category_key,
    address: place.address ?? "",
    lat: Number(place.lat),
    lng: Number(place.lng),
    region: place.region ?? "",
    provider: normalizeProvider(place.provider),
    providerPlaceId: place.provider_place_id ?? "",
    phone: place.phone ?? "",
    websiteUrl: toSafeHttpUrl(place.website_url) ?? "",
    providerUrl: toSafeHttpUrl(place.provider_url) ?? buildFallbackProviderUrl(place),
    openingHours: parseJsonValue(place.opening_hours_json, []),
    sourceType: place.source_type ?? "internal",
    lastSyncedAt: place.last_synced_at,
  };
}
