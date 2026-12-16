// Trip-level reads and writes: list, detail, create, update, delete and save a trip.
import { toDateOnly } from "../../lib/dateOnly.js";
import { getDbPool } from "../../database/mysql.js";
import { isLodgingStop, parseJsonValue } from "./tripRouteInputs.js";
import { getAnalysisWarnings, getLatestTripAnalysis } from "./tripOptimizationStore.js";
import {
  addDays, buildThemeJson, createId, getStopList, normalizeDate, normalizeDays, normalizeInteger,
  normalizeLocationPoint, normalizeTags, normalizeTime, normalizeTravelRegion,
} from "./tripNormalize.js";
import {
  buildInsights, buildSummary, getRouteSegmentsForDay, getSelectedDayEndPoint, mapStop, mapTripListItem,
} from "./tripDetailView.js";
import { countTripStops, getOwnedTrip } from "./tripAccess.js";
import { cleanupUnusedPlace, insertTripStops, removeTripStops } from "./tripStops.repository.js";

export { createTripStop, deleteTripStop, updateTripStop } from "./tripStops.repository.js";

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
  return { ...previous, kind: isLodgingStop(rows[0]) ? "lodging" : "carryOver" };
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

  // The map totals describe the whole trip; without an analysis, sum the legs of every day.
  let summaryRows = stopRows;
  if (!analysis) {
    const [totalRows] = await db.execute(
      `
        SELECT
          COALESCE(SUM(ts.distance_km_from_prev), 0) AS distance_km_from_prev,
          COALESCE(SUM(ts.travel_minutes_from_prev), 0) AS travel_minutes_from_prev
        FROM trip_stops ts
        INNER JOIN trip_days td ON td.id = ts.trip_day_id
        WHERE td.trip_id = ?
      `,
      [tripIdNumber],
    );
    summaryRows = totalRows;
  }
  const summary = buildSummary(summaryRows, analysis);
  const warnings = getAnalysisWarnings(analysis);
  // Insights judge the selected day, so a draft passes that day's own totals.
  const insights = buildInsights(stopRows, analysis ? summary : buildSummary(stopRows, null), warnings);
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
      endPoint: getSelectedDayEndPoint(analysis, selectedDayNumber),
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
