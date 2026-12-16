// Place profiles for the itinerary scheduler (contract 2026-12-11, section 1). Tables come from
// migration 016 and are filled by tools/places/build-profiles.mjs.
import { PUBLIC_PLACE_SOURCE_TYPES } from "./places.access.js";

const MEAL_FITS = ["breakfast", "brunch", "lunch", "dinner", "bar", "dessert"];

function parseMealFit(value) {
  if (!value) {
    return [];
  }

  const items = value instanceof Set ? [...value] : String(value).split(",");
  return MEAL_FITS.filter((meal) => items.includes(meal));
}

function toPlaceIdStrings(placeIds) {
  const ids = new Set();

  for (const placeId of placeIds ?? []) {
    const text = String(placeId ?? "").trim();

    if (/^[1-9]\d*$/.test(text)) {
      ids.add(text);
    }
  }

  return [...ids];
}

function providerKey(row) {
  return row.provider && row.provider_place_id ? `${row.provider}:${row.provider_place_id}` : null;
}

// Public places with a profile, keyed by provider id; one with known hours wins, then the lowest id.
async function loadPublicProfileSources(connection, rows) {
  const keys = [...new Set(rows.map(providerKey).filter(Boolean))];
  const sources = new Map();
  if (keys.length === 0) return sources;
  const pairs = keys.map((key) => key.split(/:(.*)/s).slice(0, 2));
  const [sourceRows] = await connection.query(
    `
      SELECT
        p.id,
        p.provider,
        p.provider_place_id,
        p.category_key,
        pp.cuisine,
        pp.meal_fit,
        pp.typical_stay_minutes,
        pp.hours_known
      FROM places p
      INNER JOIN place_profiles pp ON pp.place_id = p.id
      WHERE p.source_type IN (?) AND (p.provider, p.provider_place_id) IN (?)
      ORDER BY pp.hours_known DESC, p.id
    `,
    [[...PUBLIC_PLACE_SOURCE_TYPES], pairs],
  );
  for (const row of sourceRows) {
    const key = providerKey(row);
    if (!sources.has(key)) sources.set(key, row);
  }
  return sources;
}

// Returns Map<placeIdString, PlaceProfile> for every given id that exists in places. A place
// without a profile row gets empty defaults; opening hours are listed only when hoursKnown.
export async function loadPlaceProfiles(connection, placeIds) {
  const ids = toPlaceIdStrings(placeIds);
  const profiles = new Map();

  if (ids.length === 0) {
    return profiles;
  }

  const [rows] = await connection.query(
    `
      SELECT
        p.id,
        p.source_type,
        p.provider,
        p.provider_place_id,
        p.category_key,
        pp.place_id AS profile_place_id,
        pp.cuisine,
        pp.meal_fit,
        pp.typical_stay_minutes,
        pp.hours_known
      FROM places p
      LEFT JOIN place_profiles pp ON pp.place_id = p.id
      WHERE p.id IN (?)
    `,
    [ids],
  );

  // Saving a searched place into a trip creates a user copy with a new id. A user copy uses the
  // profile (and hours) of the public place with the same provider id when there is one.
  const sources = await loadPublicProfileSources(connection, rows.filter((row) => row.source_type === "user"));
  // placeId -> id whose opening hours apply
  const hoursFrom = new Map();

  for (const row of rows) {
    // A user copy follows its public place even if a profile was built for the copy itself.
    const source = (row.source_type === "user" ? sources.get(providerKey(row)) : null) ?? row;
    const profile = {
      placeId: String(row.id),
      categoryKey: source.category_key ?? row.category_key,
      cuisine: source.cuisine ?? null,
      mealFit: parseMealFit(source.meal_fit),
      typicalStayMinutes: source.typical_stay_minutes === null || source.typical_stay_minutes === undefined
        ? null
        : Number(source.typical_stay_minutes),
      hoursKnown: Number(source.hours_known ?? 0) === 1,
      openingHours: [],
    };
    profiles.set(profile.placeId, profile);
    if (profile.hoursKnown) hoursFrom.set(profile.placeId, String(source.id));
  }

  const knownIds = [...new Set(hoursFrom.values())];

  if (knownIds.length === 0) {
    return profiles;
  }

  const [hourRows] = await connection.query(
    `
      SELECT place_id, weekday, open_minute, close_minute
      FROM place_opening_hours
      WHERE place_id IN (?)
      ORDER BY place_id, weekday, open_minute
    `,
    [knownIds],
  );

  for (const [placeId, sourceId] of hoursFrom) {
    const profile = profiles.get(placeId);
    for (const row of hourRows) {
      if (String(row.place_id) !== sourceId) continue;
      profile.openingHours.push({
        weekday: Number(row.weekday),
        open: Number(row.open_minute),
        close: Number(row.close_minute),
      });
    }
  }

  return profiles;
}
