import { addDaysToDate, toDateOnly, todayLocal } from "../../lib/dateOnly.js";
import { getDbPool } from "../../database/mysql.js";
import { toSafeHttpUrl, toStorableHttpUrl } from "../../lib/safeUrl.js";
import { mapPositionForIndex, normalizeDayLocked, normalizeTimeLocked, parseJsonValue, resolveStopLocks } from "./tripRouteInputs.js";
import { getAnalysisWarnings, getLatestTripAnalysis } from "./tripOptimizationStore.js";

const CATEGORY_LABELS = {
  restaurant: "restaurant",
  cafe: "cafe",
  attraction: "attraction",
  shopping: "shopping",
  transport: "transport",
  lodging: "lodging",
  activity: "activity",
  view: "view",
};

const CATEGORY_KEYS = new Set(Object.keys(CATEGORY_LABELS));
const MAX_INT32 = 2147483647;

function createId() {
  const suffix = Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, "0");

  return Number(`${Date.now()}${suffix}`);
}

function addDays(baseDate, offset) {
  return addDaysToDate(baseDate, offset);
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return tags
      .map((tag) => String(tag).trim())
      .filter(Boolean)
      .slice(0, 6);
  }

  if (typeof tags === "string") {
    return tags
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 6);
  }

  return [];
}

function normalizeDays(days) {
  const numericDays = Number(days ?? 1);

  if (!Number.isFinite(numericDays)) {
    return 1;
  }

  return Math.max(1, Math.min(14, Math.floor(numericDays)));
}

function normalizeDate(value, fallback = todayLocal()) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return fallback;
  }

  return value;
}

function normalizeTime(value, fallback) {
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmed = value.trim();
  if (!/^\d{2}:\d{2}$/.test(trimmed)) {
    return fallback;
  }

  return trimmed;
}

function normalizeCategoryKey(value) {
  if (CATEGORY_KEYS.has(value)) {
    return value;
  }

  return "activity";
}

function normalizeTransportType(value) {
  if (typeof value !== "string" || !value.trim()) {
    return "walk";
  }

  return value.trim().slice(0, 40);
}

function normalizePlaceProvider(value) {
  if (value === "kakao" || value === "google" || value === "internal") {
    return value;
  }

  return "internal";
}

function normalizeTravelRegion(value) {
  const allowed = new Set([
    "korea",
    "japan",
    "southeast_asia",
    "europe",
    "america",
    "greater_china",
    "oceania",
  ]);

  return allowed.has(value) ? value : "korea";
}

function normalizeInteger(value, { min = 0, max = 999 } = {}) {
  const numeric = Number(value ?? 0);

  if (!Number.isFinite(numeric)) {
    return min;
  }

  return Math.max(min, Math.min(max, Math.floor(numeric)));
}

function normalizeDecimal(value, { min = 0, max = 999, precision = 2 } = {}) {
  const numeric = Number(value ?? 0);

  if (!Number.isFinite(numeric)) {
    return min;
  }

  return Math.max(min, Math.min(max, Number(numeric.toFixed(precision))));
}

function normalizeLocationPoint(value) {
  if (!value || typeof value !== "object") {
    return null;
  }

  const name = typeof value.name === "string" ? value.name.trim().slice(0, 80) : "";
  const address = typeof value.address === "string" ? value.address.trim().slice(0, 255) : "";
  const hasCoordinates =
    Number.isFinite(Number(value.lat)) && Number.isFinite(Number(value.lng));

  if (!name && !address && !hasCoordinates) {
    return null;
  }

  return {
    name: name || address || "지점",
    address,
    lat:
      value.lat === null || value.lat === undefined
        ? null
        : normalizeDecimal(value.lat, { min: -90, max: 90, precision: 7 }),
    lng:
      value.lng === null || value.lng === undefined
        ? null
        : normalizeDecimal(value.lng, { min: -180, max: 180, precision: 7 }),
  };
}

async function getSelectedDayStartPoint(
  connection,
  tripId,
  selectedDayNumber,
  fallbackStartPoint,
  warnings,
) {
  if (selectedDayNumber <= 1) {
    return normalizeLocationPoint(fallbackStartPoint);
  }

  const unscheduledIds = warnings
    .filter((warning) => warning?.kind === "unscheduled" && Array.isArray(warning.stopIds))
    .flatMap((warning) => warning.stopIds.map(String))
    .filter((id) => /^\d+$/.test(id));
  const excludeUnscheduled = unscheduledIds.length > 0
    ? `AND ts.id NOT IN (${unscheduledIds.map(() => "?").join(", ")})`
    : "";
  const [rows] = await connection.execute(
    `
      SELECT
        p.name,
        p.address,
        p.lat,
        p.lng,
        ts.category_key
      FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      INNER JOIN places p ON p.id = ts.place_id
      WHERE td.trip_id = ? AND td.day_number < ?
      ${excludeUnscheduled}
      ORDER BY (ts.category_key = 'lodging') DESC, td.day_number DESC, ts.stop_order DESC, ts.id DESC
      LIMIT 1
    `,
    [tripId, selectedDayNumber, ...unscheduledIds],
  );

  // The latest lodging before this day is where the night was spent; without one the day goes
  // on from where the previous day ended (same rule as the scheduler).
  const previous = normalizeLocationPoint(rows[0] ?? null);
  if (!previous) return normalizeLocationPoint(fallbackStartPoint);
  return { ...previous, kind: rows[0].category_key === "lodging" ? "lodging" : "carryOver" };
}

// The scheduler walks a day back to the night's lodging. A day with its own lodging shows it as its
// last stop and the last day goes nowhere, so only a middle day that carries the previous night's
// lodging (its start point) needs to say where it ends.
function getSelectedDayEndPoint(startPoint, stopRows, selectedDayNumber, dayCount) {
  if (startPoint?.kind !== "lodging" || selectedDayNumber >= dayCount) return null;
  if (stopRows.length === 0 || stopRows.some((stop) => stop.category_key === "lodging")) return null;
  return startPoint;
}

function buildThemeJson({
  lunchTime,
  dinnerTime,
  tags,
  placeCount,
  travelRegion,
  startPoint,
  endPoint,
}) {
  return JSON.stringify({
    lunchTime: normalizeTime(lunchTime, "12:00"),
    dinnerTime: normalizeTime(dinnerTime, "18:30"),
    tags: normalizeTags(tags),
    placeCount: Math.max(0, Number(placeCount ?? 0)),
    travelRegion: normalizeTravelRegion(travelRegion),
    startPoint: normalizeLocationPoint(startPoint),
    endPoint: normalizeLocationPoint(endPoint),
  });
}

function mapTripListItem(row) {
  return {
    id: String(row.id),
    title: row.title,
    destination: row.destination,
    startDate: toDateOnly(row.start_date),
    endDate: toDateOnly(row.end_date),
    days: row.days,
    status: row.status,
    isSaved: Boolean(row.featured_saved),
  };
}

function mapStop(row) {
  return {
    id: String(row.id),
    placeId: String(row.place_id),
    name: row.name,
    category: row.category_label,
    categoryKey: row.category_key,
    address: row.address ?? "",
    lat: row.lat === null ? undefined : Number(row.lat),
    lng: row.lng === null ? undefined : Number(row.lng),
    provider: normalizePlaceProvider(row.provider),
    providerPlaceId: row.provider_place_id ?? undefined,
    phone: row.phone ?? undefined,
    websiteUrl: toSafeHttpUrl(row.website_url) ?? undefined,
    providerUrl: toSafeHttpUrl(row.provider_url) ?? undefined,
    openingHours: parseJsonValue(row.opening_hours_json, []),
    time: String(row.arrival_time).slice(0, 5),
    departureTime: row.leave_time == null ? undefined : String(row.leave_time).slice(0, 5),
    congestion: row.congestion_score,
    stayMinutes: row.stay_minutes,
    travelMinutes: row.travel_minutes_from_prev,
    transportType: row.transport_type,
    stopOrder: row.stop_order,
    dayNumber: row.day_number,
    dayLocked: normalizeDayLocked(row.day_locked) || normalizeTimeLocked(row.time_locked),
    timeLocked: normalizeTimeLocked(row.time_locked),
    distanceKm: Number(row.distance_km_from_prev),
    forked: Boolean(row.is_forked),
    position: {
      x: Number(row.map_x),
      y: Number(row.map_y),
    },
  };
}

function buildSummary(stopRows, analysisRow) {
  if (analysisRow) {
    const payload = parseJsonValue(analysisRow.warning_json, {});
    const removedEndSegments = Object.values(payload?.routeSegmentsByDay ?? {})
      .flatMap((segments) => (Array.isArray(segments) ? segments : []))
      .filter((segment) => String(segment?.id ?? "").endsWith("-end"));

    const removedDistanceKm = removedEndSegments.reduce(
      (sum, segment) => sum + Number(segment?.distanceKm ?? 0),
      0,
    );
    const removedTravelMinutes = removedEndSegments.reduce(
      (sum, segment) => sum + Number(segment?.travelMinutes ?? 0),
      0,
    );

    return {
      totalDistanceKm: Number(
        Math.max(0, Number(analysisRow.total_distance_km ?? 0) - removedDistanceKm).toFixed(1),
      ),
      totalTravelMinutes: Math.max(
        0,
        Number(analysisRow.total_travel_minutes ?? 0) - removedTravelMinutes,
      ),
      optimizationScore: Number(analysisRow.optimization_score ?? 0),
    };
  }

  const totalDistanceKm = stopRows.reduce(
    (sum, row) => sum + Number(row.distance_km_from_prev ?? 0),
    0,
  );
  const totalTravelMinutes = stopRows.reduce(
    (sum, row) => sum + Number(row.travel_minutes_from_prev ?? 0),
    0,
  );

  const optimizationScore = Math.max(
    45,
    Math.round(100 - totalTravelMinutes * 0.18),
  );

  return {
    totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
    totalTravelMinutes,
    optimizationScore,
  };
}

function toMinimalInsight(iconKey) {
  if (iconKey === "clock") {
    return {
      iconKey: "clock",
      title: "\uC77C\uC815\uC774 \uBE61\uBE61\uD55C \uD3B8\uC785\uB2C8\uB2E4",
      description: "\uC774\uB3D9 \uC2DC\uAC04\uC774 \uAE38\uC5B4\uC9C8 \uC218 \uC788\uC5B4 \uD55C\uB450 \uACF3\uC740 \uC5EC\uC720 \uC7A5\uC18C\uB85C \uB450\uB294 \uD3B8\uC774 \uC88B\uC2B5\uB2C8\uB2E4.",
    };
  }

  return {
    iconKey: "footprints",
    title: "\uB3C4\uBCF4 \uC774\uB3D9\uC774 \uAE34 \uD3B8\uC785\uB2C8\uB2E4",
    description: "\uC911\uAC04\uC5D0 \uC26C\uC5B4\uAC08 \uC7A5\uC18C\uB97C \uD558\uB098 \uC815\uB3C4 \uD655\uBCF4\uD574\uB450\uBA74 \uC77C\uC815\uC774 \uB354 \uC548\uC815\uC801\uC785\uB2C8\uB2E4.",
  };
}

function buildInsights(stopRows, summary, warnings) {
  const savedWarnings = warnings.filter(
    (warning) => warning?.kind !== "briefing" && warning?.kind !== "unscheduled",
  );

  if (savedWarnings.length > 0) {
    const warning = savedWarnings.find((item) => item?.iconKey === "clock") ?? savedWarnings[0];
    return [toMinimalInsight(warning?.iconKey)];
  }

  const hasLongWalk = stopRows.some((row) => Number(row.travel_minutes_from_prev) >= 25);

  if (summary.totalTravelMinutes >= 100 || stopRows.length >= 7) {
    return [toMinimalInsight("clock")];
  }

  if (hasLongWalk) {
    return [toMinimalInsight("footprints")];
  }

  return [];
}
function getRouteSegmentsForDay(analysisRow, dayNumber) {
  const payload = parseJsonValue(analysisRow?.warning_json, {});
  const daySegments = payload?.routeSegmentsByDay?.[String(dayNumber)];

  if (!Array.isArray(daySegments)) {
    return [];
  }

  return daySegments
    .filter((segment) => !String(segment?.id ?? "").endsWith("-end"))
    .map((segment) => ({
      id: String(segment.id),
      label: String(segment.label ?? ""),
      mode: String(segment.mode ?? "walk"),
      distanceKm: Number(segment.distanceKm ?? 0),
      travelMinutes: Number(segment.travelMinutes ?? 0),
      path: Array.isArray(segment.path)
        ? segment.path
            .map((point) => ({
              lat: Number(point.lat),
              lng: Number(point.lng),
            }))
            .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng))
        : [],
    }));
}

async function getOwnedTrip(connection, userId, tripId, { lock = false } = {}) {
  const [rows] = await connection.execute(
    `
      SELECT
        id,
        user_id,
        title,
        destination,
        start_date,
        end_date,
        days,
        theme_json,
        status,
        featured_saved
      FROM trips
      WHERE id = ? AND user_id = ?
      LIMIT 1 ${lock ? "FOR UPDATE" : ""}
    `,
    [tripId, userId],
  );

  return rows[0] ?? null;
}

async function normalizeStopOrders(
  connection,
  tripDayId,
  { prioritizedStopId = null, targetOrder = null } = {},
) {
  const [rows] = await connection.execute(
    `
      SELECT id
      FROM trip_stops
      WHERE trip_day_id = ?
      ORDER BY stop_order ASC, arrival_time ASC, id ASC
    `,
    [tripDayId],
  );

  let orderedRows = [...rows];
  if (
    prioritizedStopId !== null &&
    prioritizedStopId !== undefined &&
    Number.isFinite(targetOrder)
  ) {
    const targetRow = orderedRows.find((row) => Number(row.id) === Number(prioritizedStopId));
    if (targetRow) {
      const others = orderedRows.filter((row) => Number(row.id) !== Number(prioritizedStopId));
      const insertIndex = Math.max(0, Math.min(others.length, Math.trunc(targetOrder) - 1));
      others.splice(insertIndex, 0, targetRow);
      orderedRows = others;
    }
  }

  for (const [index, row] of orderedRows.entries()) {
    await connection.execute(
      `
        UPDATE trip_stops
        SET stop_order = ?
        WHERE id = ?
      `,
      [index + 1, row.id],
    );
  }
}

async function syncStopPositions(connection, tripDayId) {
  const [rows] = await connection.execute(
    `
      SELECT id
      FROM trip_stops
      WHERE trip_day_id = ?
      ORDER BY stop_order ASC, arrival_time ASC, id ASC
    `,
    [tripDayId],
  );

  for (const [index, row] of rows.entries()) {
    const position = mapPositionForIndex(index);

    await connection.execute(
      `
        UPDATE trip_stops
        SET map_x = ?, map_y = ?
        WHERE id = ?
      `,
      [position.x, position.y, row.id],
    );
  }
}

async function cleanupUnusedPlace(connection, placeId) {
  const [rows] = await connection.execute(
    `
      SELECT COUNT(*) AS usage_count
      FROM trip_stops
      WHERE place_id = ?
    `,
    [placeId],
  );

  if (Number(rows[0]?.usage_count ?? 0) === 0) {
    await connection.execute(
      `
        DELETE FROM places
        WHERE id = ? AND source_type = 'user'
      `,
      [placeId],
    );
  }
}

async function syncTripDays(connection, tripId, startDate, days) {
  const [rows] = await connection.execute(
    `
      SELECT id, day_number
      FROM trip_days
      WHERE trip_id = ?
      ORDER BY day_number ASC
    `,
    [tripId],
  );

  const existingByDay = new Map(rows.map((row) => [row.day_number, row]));
  const dayIds = [];

  for (let dayNumber = 1; dayNumber <= days; dayNumber += 1) {
    const currentDate = addDays(startDate, dayNumber - 1);
    const existing = existingByDay.get(dayNumber);
    const dayId = existing?.id ?? createId();
    dayIds.push(dayId);

    if (existing) {
      await connection.execute(
        `
          UPDATE trip_days
          SET date = ?, title = ?
          WHERE id = ?
        `,
        [currentDate, `${dayNumber}일차 일정`, dayId],
      );
      continue;
    }

    await connection.execute(
      `
        INSERT INTO trip_days (id, trip_id, day_number, date, title, notes)
        VALUES (?, ?, ?, ?, ?, NULL)
      `,
      [dayId, tripId, dayNumber, currentDate, `${dayNumber}일차 일정`],
    );
  }

  const extraDayIds = rows
    .filter((row) => row.day_number > days)
    .map((row) => row.id);

  if (extraDayIds.length > 0) {
    await connection.execute(
      `
        DELETE FROM trip_days
        WHERE id IN (${extraDayIds.map(() => "?").join(", ")})
      `,
      extraDayIds,
    );
  }

  return dayIds;
}

function getStopList(stops) {
  if (stops === undefined) return null;
  if (Array.isArray(stops) && stops.every((stop) => stop && typeof stop === "object" && !Array.isArray(stop))) {
    return stops;
  }

  const error = new Error("장소 목록 형식이 올바르지 않습니다.");
  error.status = 400;
  throw error;
}

async function removeTripStops(connection, tripId) {
  const [places] = await connection.execute(
    `
      SELECT ts.id AS stopId, p.id, p.name, ts.category_key AS categoryKey,
        p.address, p.lat, p.lng, p.provider, p.provider_place_id AS providerPlaceId,
        p.phone, p.website_url AS websiteUrl, p.provider_url AS providerUrl,
        p.opening_hours_json AS openingHours,
        td.day_number AS dayNumber, ts.day_locked AS dayLocked, ts.time_locked AS timeLocked,
        ts.arrival_time AS arrivalTime
      FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      INNER JOIN places p ON p.id = ts.place_id
      WHERE td.trip_id = ?
    `,
    [tripId],
  );
  await connection.execute(
    `
      DELETE ts FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      WHERE td.trip_id = ?
    `,
    [tripId],
  );
  return places;
}

async function insertTripStops(connection, dayIds, destination, stops, previousPlaces = []) {
  const previousPlacesByStopId = new Map(previousPlaces.map((place) => [String(place.stopId), place]));
  const counts = Array(dayIds.length).fill(0);
  for (const stop of stops) {
    const previousPlace = previousPlacesByStopId.get(String(stop.id));
    // A stop sent without a day keeps the day it was saved on.
    const dayIndex = normalizeInteger(stop.dayNumber ?? previousPlace?.dayNumber, { min: 1, max: dayIds.length }) - 1;
    const stopOrder = ++counts[dayIndex];
    await insertTripStop(
      connection, dayIds[dayIndex], destination, stopOrder, stop, mapPositionForIndex(stopOrder - 1),
      previousPlace,
    );
  }
}

export async function listUserTrips(userId) {
  const db = getDbPool();
  const [rows] = await db.execute(
    `
      SELECT id, title, destination, start_date, end_date, days, status, featured_saved
      FROM trips
      WHERE user_id = ?
      ORDER BY updated_at DESC, id DESC
    `,
    [userId],
  );

  return rows.map(mapTripListItem);
}

export async function getTripDetail(userId, tripId, dayNumberInput = 1) {
  const db = getDbPool();
  const tripIdNumber = Number(tripId);
  const trip = await getOwnedTrip(db, userId, tripIdNumber);

  if (!trip) {
    return null;
  }

  const [dayRows] = await db.execute(
    `
      SELECT id, day_number, date
      FROM trip_days
      WHERE trip_id = ?
      ORDER BY day_number ASC
    `,
    [tripIdNumber],
  );

  const selectedDayNumber = Math.max(
    1,
    Math.min(
      normalizeInteger(dayNumberInput, { min: 1, max: 99 }),
      dayRows.length > 0 ? dayRows.length : 1,
    ),
  );

  const [stopRows] = await db.execute(
    `
      SELECT
        ts.id,
        ts.trip_day_id,
        td.day_number,
        ts.place_id,
        p.name,
        ts.stop_order,
        ts.arrival_time,
        ts.leave_time,
        ts.transport_type,
        ts.travel_minutes_from_prev,
        ts.distance_km_from_prev,
        ts.congestion_score,
        ts.category_label,
        ts.category_key,
        ts.stay_minutes,
        ts.map_x,
        ts.map_y,
        ts.is_forked,
        ts.day_locked,
        ts.time_locked,
        p.address,
        p.lat,
        p.lng,
        p.provider,
        p.provider_place_id,
        p.phone,
        p.website_url,
        p.provider_url,
        p.opening_hours_json
      FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      INNER JOIN places p ON p.id = ts.place_id
      WHERE td.trip_id = ? AND td.day_number = ?
      ORDER BY ts.stop_order ASC
    `,
    [tripIdNumber, selectedDayNumber],
  );

  const analysis = trip.status === "draft" ? null : await getLatestTripAnalysis(db, tripIdNumber);

  const summary = buildSummary(stopRows, analysis);
  const warnings = getAnalysisWarnings(analysis);
  const insights = buildInsights(stopRows, summary, warnings);
  const theme = parseJsonValue(trip.theme_json, {});
  const effectiveStartPoint = await getSelectedDayStartPoint(
    db,
    tripIdNumber,
    selectedDayNumber,
    theme.startPoint,
    warnings,
  );

  const tripStartDate = toDateOnly(trip.start_date);
  const tripEndDate = toDateOnly(trip.end_date);

  return {
    trip: {
      id: String(trip.id),
      title: trip.title,
      destination: trip.destination,
      startDate: tripStartDate,
      endDate: tripEndDate,
      days: trip.days,
      status: trip.status,
      isSaved: Boolean(trip.featured_saved),
    },
    tripConfig: {
      title: trip.title,
      destination: trip.destination,
      days: trip.days,
      startDate: tripStartDate,
      lunchTime: theme.lunchTime ?? "12:00",
      dinnerTime: theme.dinnerTime ?? "18:30",
      tags: normalizeTags(theme.tags),
      travelRegion: normalizeTravelRegion(theme.travelRegion),
      startPoint: effectiveStartPoint,
      endPoint: getSelectedDayEndPoint(effectiveStartPoint, stopRows, selectedDayNumber, dayRows.length),
    },
    days: dayRows.map((row) => ({
      id: String(row.id),
      dayNumber: row.day_number,
      date: toDateOnly(row.date),
    })),
    selectedDayNumber,
    stops: stopRows.map(mapStop),
    summary,
    insights,
    briefingNotes: warnings.filter((warning) =>
      warning?.kind === "briefing" && Number(warning.day) === selectedDayNumber,
    ),
    unscheduled: warnings.find((warning) =>
      warning?.kind === "unscheduled" && Array.isArray(warning.stopIds),
    ) ?? null,
    routeSegments: getRouteSegmentsForDay(analysis, selectedDayNumber),
  };
}

export async function createTrip(userId, payload) {
  const stops = getStopList(payload.stops) ?? [];
  const db = getDbPool();
  const connection = await db.getConnection();

  const title = String(payload.title ?? "").trim() || "새 여행 일정";
  const destination = String(payload.destination ?? "").trim() || "서울";
  const startDate = normalizeDate(payload.startDate);
  const days = normalizeDays(payload.days);
  const lunchTime = normalizeTime(payload.lunchTime, "12:00");
  const dinnerTime = normalizeTime(payload.dinnerTime, "18:30");
  const tags = normalizeTags(payload.tags);
  const travelRegion = normalizeTravelRegion(payload.travelRegion);
  const startPoint = normalizeLocationPoint(payload.startPoint);
  const endPoint = null;
  const tripId = createId();

  try {
    await connection.beginTransaction();

    await connection.execute(
      `
        INSERT INTO trips (
          id,
          user_id,
          title,
          destination,
          start_date,
          end_date,
          days,
          theme_json,
          status,
          is_public,
          cover_image_url,
          featured_home,
          featured_planner,
          featured_saved
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', FALSE, NULL, FALSE, FALSE, FALSE)
      `,
      [
        tripId,
        userId,
        title,
        destination,
        startDate,
        addDays(startDate, days - 1),
        days,
        buildThemeJson({
          lunchTime,
          dinnerTime,
          tags,
          placeCount: stops.length,
          travelRegion,
          startPoint,
          endPoint,
        }),
      ],
    );

    const dayIds = await syncTripDays(connection, tripId, startDate, days);
    await insertTripStops(connection, dayIds, destination, stops);
    await connection.commit();

    return tripId;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function updateTrip(userId, tripId, payload) {
  const stops = getStopList(payload.stops);
  const db = getDbPool();
  const connection = await db.getConnection();
  const tripIdNumber = Number(tripId);

  try {
    await connection.beginTransaction();
    const trip = await getOwnedTrip(connection, userId, tripIdNumber, { lock: true });
    if (!trip) {
      await connection.rollback();
      return false;
    }

    const currentTheme = parseJsonValue(trip.theme_json, {});
    const title = String(payload.title ?? trip.title).trim() || trip.title;
    const destination = String(payload.destination ?? trip.destination).trim() || trip.destination;
    const startDate = normalizeDate(payload.startDate, toDateOnly(trip.start_date));
    const days = normalizeDays(payload.days ?? trip.days);
    const lunchTime = normalizeTime(payload.lunchTime ?? currentTheme.lunchTime, "12:00");
    const dinnerTime = normalizeTime(payload.dinnerTime ?? currentTheme.dinnerTime, "18:30");
    const tags = normalizeTags(payload.tags ?? currentTheme.tags);
    const travelRegion = normalizeTravelRegion(payload.travelRegion ?? currentTheme.travelRegion);
    const startPoint = normalizeLocationPoint(payload.startPoint ?? currentTheme.startPoint);
    const endPoint = null;

    const previousPlaces = stops ? await removeTripStops(connection, tripIdNumber) : [];
    const dayIds = await syncTripDays(connection, tripIdNumber, startDate, days);
    const placeCount = stops ? stops.length : await countTripStops(connection, tripIdNumber);

    await connection.execute(
      `
        UPDATE trips
        SET
          title = ?,
          destination = ?,
          start_date = ?,
          end_date = ?,
          days = ?,
          theme_json = ?,
          status = ?
        WHERE id = ? AND user_id = ?
      `,
      [
        title,
        destination,
        startDate,
        addDays(startDate, days - 1),
        days,
        buildThemeJson({
          lunchTime,
          dinnerTime,
          tags,
          placeCount,
          travelRegion,
          startPoint,
          endPoint,
        }),
        stops ? "draft" : trip.status,
        tripIdNumber,
        userId,
      ],
    );

    if (stops) {
      await insertTripStops(connection, dayIds, destination, stops, previousPlaces);
      for (const placeId of new Set(previousPlaces.map(({ id }) => id))) {
        await cleanupUnusedPlace(connection, placeId);
      }
    }
    await connection.commit();

    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function countTripStops(connection, tripId) {
  const [rows] = await connection.execute(
    `
      SELECT COUNT(*) AS stop_count
      FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      WHERE td.trip_id = ?
    `,
    [tripId],
  );
  return Number(rows[0]?.stop_count ?? 0);
}

export async function deleteTrip(userId, tripId) {
  const db = getDbPool();
  const [result] = await db.execute(
    `
      DELETE FROM trips
      WHERE id = ? AND user_id = ?
    `,
    [Number(tripId), userId],
  );

  return result.affectedRows > 0;
}

export async function setTripSaved(userId, tripId, isSaved = true) {
  const db = getDbPool();
  const [result] = await db.execute(
    `
      UPDATE trips
      SET featured_saved = ?
      WHERE id = ? AND user_id = ?
    `,
    [Boolean(isSaved), Number(tripId), userId],
  );

  return result.affectedRows > 0;
}

function normalizeTripStopPlace(payload) {
  const openingHours = parseJsonValue(payload.openingHours, []);
  return {
    name: String(payload.name ?? "").trim(),
    categoryKey: normalizeCategoryKey(payload.categoryKey),
    address: typeof payload.address === "string" ? payload.address.trim().slice(0, 255) || null : null,
    lat: normalizeDecimal(payload.lat ?? 0, { min: -90, max: 90, precision: 7 }),
    lng: normalizeDecimal(payload.lng ?? 0, { min: -180, max: 180, precision: 7 }),
    provider: normalizePlaceProvider(payload.provider),
    providerPlaceId: typeof payload.providerPlaceId === "string" ? payload.providerPlaceId.trim().slice(0, 160) || null : null,
    phone: typeof payload.phone === "string" ? payload.phone.trim().slice(0, 60) || null : null,
    websiteUrl: toStorableHttpUrl(payload.websiteUrl),
    providerUrl: toStorableHttpUrl(payload.providerUrl),
    openingHours: Array.isArray(openingHours) ? openingHours.map((item) => String(item).trim()).filter(Boolean).slice(0, 14) : [],
  };
}

async function insertTripStop(
  connection, tripDayId, destination, stopOrder, payload, position = { x: 0, y: 0 }, previousPlace,
) {
  const place = normalizeTripStopPlace(payload);
  const { name, categoryKey, address, lat, lng, provider, providerPlaceId, phone, websiteUrl, providerUrl, openingHours } = place;
  if (!name) {
    const error = new Error("장소 이름을 입력해주세요.");
    error.status = 400;
    throw error;
  }

  const matchesPreviousPlace = previousPlace &&
    JSON.stringify(normalizeTripStopPlace(previousPlace)) === JSON.stringify(place);
  const placeId = matchesPreviousPlace ? previousPlace.id : createId();
  const stopId = createId();
  const categoryLabel = CATEGORY_LABELS[categoryKey];
  const time = normalizeTime(payload.time ?? previousPlace?.arrivalTime?.toString().slice(0, 5), "10:00");
  const locks = resolveStopLocks(payload, previousPlace);
  const stayMinutes = normalizeInteger(payload.stayMinutes, { min: 0, max: 1440 });
  const travelMinutes = normalizeInteger(payload.travelMinutes, { min: 0, max: 720 });
  const congestion = 0;
  const distanceKm = normalizeDecimal(payload.distanceKm, { min: 0, max: 999 });
  const transportType = normalizeTransportType(payload.transportType);

  if (!matchesPreviousPlace) await connection.execute(
    `
      INSERT INTO places (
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
        raw_payload_json,
        last_synced_at,
        source_type,
        thumbnail_url
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NOW(), 'user', NULL)
    `,
    [
      placeId,
      name,
      categoryLabel,
      categoryKey,
      address,
      lat,
      lng,
      destination,
      provider,
      providerPlaceId,
      phone,
      websiteUrl,
      providerUrl,
      openingHours.length > 0 ? JSON.stringify(openingHours) : null,
    ],
  );

  await connection.execute(
    `
      INSERT INTO trip_stops (
        id,
        trip_day_id,
        place_id,
        stop_order,
        arrival_time,
        leave_time,
        transport_type,
        travel_minutes_from_prev,
        distance_km_from_prev,
        congestion_score,
        memo,
        category_label,
        category_key,
        stay_minutes,
        map_x,
        map_y,
        is_forked,
        day_locked,
        time_locked
      )
      VALUES (?, ?, ?, ?, ?, ADDTIME(?, SEC_TO_TIME(? * 60)), ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      stopId,
      tripDayId,
      placeId,
      stopOrder,
      `${time}:00`,
      `${time}:00`,
      stayMinutes,
      transportType,
      travelMinutes,
      distanceKm,
      congestion,
      categoryLabel,
      categoryKey,
      stayMinutes,
      position.x,
      position.y,
      Boolean(payload.forked),
      locks.dayLocked,
      locks.timeLocked,
    ],
  );
  return stopId;
}

export async function createTripStop(userId, tripId, payload) {
  const db = getDbPool();
  const connection = await db.getConnection();
  const tripIdNumber = Number(tripId);

  try {
    await connection.beginTransaction();
    const trip = await getOwnedTrip(connection, userId, tripIdNumber, { lock: true });
    if (!trip) {
      await connection.rollback();
      return null;
    }

    const dayNumber = normalizeInteger(payload.dayNumber, { min: 1, max: trip.days });
    const [dayRows] = await connection.execute(
      `
        SELECT id
        FROM trip_days
        WHERE trip_id = ? AND day_number = ?
        LIMIT 1
      `,
      [tripIdNumber, dayNumber],
    );

    const tripDay = dayRows[0];
    if (!tripDay) {
      await connection.rollback();
      return null;
    }

    const [orderRows] = await connection.execute(
      `
        SELECT COALESCE(MAX(stop_order), 0) AS max_order
        FROM trip_stops
        WHERE trip_day_id = ?
      `,
      [tripDay.id],
    );

    const maxOrder = normalizeInteger(orderRows[0]?.max_order ?? 0, {
      min: 0,
      max: MAX_INT32 - 1,
    });
    const hasExplicitStopOrder =
      payload.stopOrder !== undefined && payload.stopOrder !== null && payload.stopOrder !== "";
    const stopOrder = hasExplicitStopOrder
      ? normalizeInteger(payload.stopOrder, {
          min: 1,
          max: Math.min(MAX_INT32, maxOrder + 1),
        })
      : maxOrder + 1;

    const stopId = await insertTripStop(connection, tripDay.id, trip.destination, stopOrder, payload);
    await normalizeStopOrders(connection, tripDay.id);
    await syncStopPositions(connection, tripDay.id);
    const placeCount = await countTripStops(connection, tripIdNumber);

    await connection.execute(
      `
        UPDATE trips
        SET theme_json = ?
        WHERE id = ?
      `,
      [
        buildThemeJson({
          ...parseJsonValue(trip.theme_json, {}),
          placeCount,
        }),
        tripIdNumber,
      ],
    );

    await connection.commit();
    return stopId;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function updateTripStop(userId, tripId, stopId, payload) {
  const db = getDbPool();
  const connection = await db.getConnection();
  const tripIdNumber = Number(tripId);
  const stopIdNumber = Number(stopId);

  try {
    await connection.beginTransaction();
    const trip = await getOwnedTrip(connection, userId, tripIdNumber, { lock: true });
    if (!trip) {
      await connection.rollback();
      return false;
    }

    const [rows] = await connection.execute(
      `
        SELECT
          ts.id,
          ts.trip_day_id,
          ts.place_id,
          ts.stop_order,
          ts.arrival_time,
          ts.transport_type,
          ts.travel_minutes_from_prev,
          ts.distance_km_from_prev,
          ts.congestion_score,
          ts.category_key,
          ts.stay_minutes,
          ts.is_forked,
          ts.day_locked,
          ts.time_locked,
          p.name,
          p.address,
          p.lat,
          p.lng,
          p.provider,
          p.provider_place_id,
          p.phone,
          p.website_url,
          p.provider_url,
          p.opening_hours_json
        FROM trip_stops ts
        INNER JOIN trip_days td ON td.id = ts.trip_day_id
        INNER JOIN places p ON p.id = ts.place_id
        WHERE ts.id = ? AND td.trip_id = ?
        LIMIT 1
      `,
      [stopIdNumber, tripIdNumber],
    );

    const stop = rows[0];
    if (!stop) {
      await connection.rollback();
      return false;
    }

    const hasExplicitDayNumber =
      payload.dayNumber !== undefined && payload.dayNumber !== null && payload.dayNumber !== "";
    let nextTripDayId = stop.trip_day_id;

    if (hasExplicitDayNumber) {
      const requestedDayNumber = normalizeInteger(payload.dayNumber, { min: 1, max: trip.days });
      const [dayRows] = await connection.execute(
        `
          SELECT id
          FROM trip_days
          WHERE trip_id = ? AND day_number = ?
          LIMIT 1
        `,
        [tripIdNumber, requestedDayNumber],
      );

      nextTripDayId = dayRows[0]?.id ?? stop.trip_day_id;
    }
    const name = String(payload.name ?? stop.name).trim() || stop.name;
    const categoryKey = normalizeCategoryKey(payload.categoryKey ?? stop.category_key);
    const categoryLabel = CATEGORY_LABELS[categoryKey];
    const address =
      typeof payload.address === "string"
        ? payload.address.trim().slice(0, 255)
        : (stop.address ?? null);
    const provider = normalizePlaceProvider(payload.provider ?? stop.provider);
    const providerPlaceId =
      typeof payload.providerPlaceId === "string"
        ? payload.providerPlaceId.trim().slice(0, 160) || null
        : (stop.provider_place_id ?? null);
    const phone =
      typeof payload.phone === "string"
        ? payload.phone.trim().slice(0, 60) || null
        : (stop.phone ?? null);
    const websiteUrl =
      typeof payload.websiteUrl === "string"
        ? toStorableHttpUrl(payload.websiteUrl)
        : toSafeHttpUrl(stop.website_url);
    const providerUrl =
      typeof payload.providerUrl === "string"
        ? toStorableHttpUrl(payload.providerUrl)
        : toSafeHttpUrl(stop.provider_url);
    const openingHoursJson =
      Array.isArray(payload.openingHours)
        ? JSON.stringify(
            payload.openingHours
              .map((item) => String(item).trim())
              .filter(Boolean)
              .slice(0, 14),
          )
        : (stop.opening_hours_json ?? null);
    const lat =
      payload.lat === null || payload.lat === undefined
        ? Number(stop.lat ?? 0)
        : normalizeDecimal(payload.lat, { min: -90, max: 90, precision: 7 });
    const lng =
      payload.lng === null || payload.lng === undefined
        ? Number(stop.lng ?? 0)
        : normalizeDecimal(payload.lng, { min: -180, max: 180, precision: 7 });
    const time = normalizeTime(payload.time ?? String(stop.arrival_time).slice(0, 5), "10:00");
    const locks = resolveStopLocks(payload, { dayLocked: stop.day_locked, timeLocked: stop.time_locked });
    const stayMinutes = normalizeInteger(payload.stayMinutes ?? stop.stay_minutes, {
      min: 0,
      max: 1440,
    });
    const travelMinutes = normalizeInteger(payload.travelMinutes ?? stop.travel_minutes_from_prev, {
      min: 0,
      max: 720,
    });
    const distanceKm = normalizeDecimal(payload.distanceKm ?? stop.distance_km_from_prev, {
      min: 0,
      max: 999,
    });
    const congestion = 0;
    const transportType = normalizeTransportType(payload.transportType ?? stop.transport_type);
    const hasExplicitStopOrder =
      payload.stopOrder !== undefined &&
      payload.stopOrder !== null &&
      payload.stopOrder !== "";
    const dayChanged = Number(nextTripDayId) !== Number(stop.trip_day_id);
    const currentStopOrder = normalizeInteger(stop.stop_order || 1, {
      min: 1,
      max: MAX_INT32,
    });
    const parsedExplicitStopOrder = hasExplicitStopOrder
      ? normalizeInteger(payload.stopOrder, {
          min: 1,
          max: MAX_INT32,
        })
      : null;
    const isSameDayUnchangedOrder =
      !dayChanged &&
      hasExplicitStopOrder &&
      parsedExplicitStopOrder === currentStopOrder;
    let requestedStopOrder;

    if (isSameDayUnchangedOrder) {
      requestedStopOrder = currentStopOrder;
    } else if (hasExplicitStopOrder) {
      const [targetDayRows] = await connection.execute(
        `
          SELECT id
          FROM trip_stops
          WHERE trip_day_id = ?
          ORDER BY stop_order ASC, arrival_time ASC, id ASC
        `,
        [nextTripDayId],
      );
      const otherCount = targetDayRows.filter(
        (row) => Number(row.id) !== stopIdNumber,
      ).length;
      const maxInsertableOrder = Math.min(MAX_INT32, otherCount + 1);
      requestedStopOrder = normalizeInteger(parsedExplicitStopOrder, {
        min: 1,
        max: maxInsertableOrder,
      });
    } else if (dayChanged) {
      const [maxOrderRows] = await connection.execute(
        `
          SELECT COALESCE(MAX(stop_order), 0) + 1 AS nextOrder
          FROM trip_stops
          WHERE trip_day_id = ?
        `,
        [nextTripDayId],
      );
      requestedStopOrder = normalizeInteger(maxOrderRows[0]?.nextOrder ?? 1, {
        min: 1,
        max: MAX_INT32,
      });
    } else {
      requestedStopOrder = currentStopOrder;
    }
    const orderChanged =
      hasExplicitStopOrder &&
      !isSameDayUnchangedOrder &&
      requestedStopOrder !== currentStopOrder;

    await connection.execute(
      `
        UPDATE places
        SET
          name = ?,
          category = ?,
          category_key = ?,
          address = ?,
          lat = ?,
          lng = ?,
          region = ?,
          provider = ?,
          provider_place_id = ?,
          phone = ?,
          website_url = ?,
          provider_url = ?,
          opening_hours_json = ?,
          last_synced_at = NOW()
        WHERE id = ?
      `,
      [
        name,
        categoryLabel,
        categoryKey,
        address,
        lat,
        lng,
        trip.destination,
        provider,
        providerPlaceId,
        phone,
        websiteUrl,
        providerUrl,
        openingHoursJson,
        stop.place_id,
      ],
    );

    await connection.execute(
      `
        UPDATE trip_stops
        SET
          trip_day_id = ?,
          stop_order = ?,
          arrival_time = ?,
          leave_time = ADDTIME(?, SEC_TO_TIME(? * 60)),
          transport_type = ?,
          travel_minutes_from_prev = ?,
          distance_km_from_prev = ?,
          congestion_score = ?,
          category_label = ?,
          category_key = ?,
          stay_minutes = ?,
          is_forked = ?,
          day_locked = ?,
          time_locked = ?
        WHERE id = ?
      `,
      [
        nextTripDayId,
        requestedStopOrder,
        `${time}:00`,
        `${time}:00`,
        stayMinutes,
        transportType,
        travelMinutes,
        distanceKm,
        congestion,
        categoryLabel,
        categoryKey,
        stayMinutes,
        Boolean(payload.forked ?? stop.is_forked),
        locks.dayLocked,
        locks.timeLocked,
        stopIdNumber,
      ],
    );

    if (dayChanged) {
      await normalizeStopOrders(connection, stop.trip_day_id);
      await syncStopPositions(connection, stop.trip_day_id);
      await normalizeStopOrders(
        connection,
        nextTripDayId,
        hasExplicitStopOrder
          ? { prioritizedStopId: stopIdNumber, targetOrder: requestedStopOrder }
          : {},
      );
      await syncStopPositions(connection, nextTripDayId);
    } else if (orderChanged) {
      await normalizeStopOrders(connection, stop.trip_day_id, {
        prioritizedStopId: stopIdNumber,
        targetOrder: requestedStopOrder,
      });
      await syncStopPositions(connection, stop.trip_day_id);
    }

    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function deleteTripStop(userId, tripId, stopId) {
  const db = getDbPool();
  const connection = await db.getConnection();
  const tripIdNumber = Number(tripId);
  const stopIdNumber = Number(stopId);

  try {
    await connection.beginTransaction();
    const trip = await getOwnedTrip(connection, userId, tripIdNumber, { lock: true });
    if (!trip) {
      await connection.rollback();
      return false;
    }

    const [rows] = await connection.execute(
      `
        SELECT ts.trip_day_id, ts.place_id
        FROM trip_stops ts
        INNER JOIN trip_days td ON td.id = ts.trip_day_id
        WHERE ts.id = ? AND td.trip_id = ?
        LIMIT 1
      `,
      [stopIdNumber, tripIdNumber],
    );

    const stop = rows[0];
    if (!stop) {
      await connection.rollback();
      return false;
    }

    await connection.execute(
      `
        DELETE FROM trip_stops
        WHERE id = ?
      `,
      [stopIdNumber],
    );

    await normalizeStopOrders(connection, stop.trip_day_id);
    await syncStopPositions(connection, stop.trip_day_id);
    await cleanupUnusedPlace(connection, stop.place_id);
    const placeCount = await countTripStops(connection, tripIdNumber);

    await connection.execute(
      `
        UPDATE trips
        SET theme_json = ?
        WHERE id = ?
      `,
      [
        buildThemeJson({
          ...parseJsonValue(trip.theme_json, {}),
          placeCount,
        }),
        tripIdNumber,
      ],
    );

    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
