import { clamp, roundTo } from "../routing/travelEstimate.js";
import {
  formatMinutesToTime,
  mapPositionForIndex,
  normalizeLocationPoint,
  parseJsonValue,
} from "./tripRouteInputs.js";
import { getRouteMetrics } from "./tripRouteSegments.js";

function createId() {
  const suffix = Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, "0");

  return Number(`${Date.now()}${suffix}`);
}

function buildWarnings({ totalTravelMinutes, totalWalkMinutes, stopCount }) {
  if (totalTravelMinutes >= 100 || stopCount >= 7) {
    return [
      {
        iconKey: "clock",
        title: "일정이 빡빡한 편입니다",
        description: "이동 시간이 길어질 수 있어 한두 곳은 여유 장소로 두는 편이 좋습니다.",
      },
    ];
  }

  if (totalWalkMinutes >= 45) {
    return [
      {
        iconKey: "footprints",
        title: "도보 이동이 긴 편입니다",
        description: "중간에 쉬어갈 장소를 하나 정도 확보해두면 일정이 더 안정적입니다.",
      },
    ];
  }

  return [];
}

function buildOptimizationScore(totalTravelMinutes, fatigueScore) {
  const raw = 100 - totalTravelMinutes * 0.22 - fatigueScore * 0.16;
  return clamp(Math.round(raw), 48, 98);
}

export function getAnalysisWarnings(analysisRow) {
  const savedPayload = parseJsonValue(analysisRow?.warning_json, []);
  if (Array.isArray(savedPayload)) return savedPayload;
  return Array.isArray(savedPayload?.warnings) ? savedPayload.warnings : [];
}

export async function getLatestTripAnalysis(connection, tripId) {
  const [analysisIdRows] = await connection.execute(
    `
      SELECT id
      FROM trip_analyses
      WHERE trip_id = ?
      ORDER BY analyzed_at DESC, id DESC
      LIMIT 1
    `,
    [Number(tripId)],
  );

  const latestAnalysisId = analysisIdRows[0]?.id;

  if (!latestAnalysisId) {
    return null;
  }

  const [analysisRows] = await connection.execute(
    `
      SELECT total_distance_km, total_travel_minutes, optimization_score, warning_json
      FROM trip_analyses
      WHERE id = ?
      LIMIT 1
    `,
    [latestAnalysisId],
  );

  return analysisRows[0] ?? null;
}

export async function loadTripOptimization(connection, userId, tripIdNumber) {
  const [tripRows] = await connection.execute(
    `
      SELECT id, days, theme_json, status
      FROM trips
      WHERE id = ? AND user_id = ?
      LIMIT 1 FOR UPDATE
    `,
    [tripIdNumber, userId],
  );

  const trip = tripRows[0];
  if (!trip) {
    return null;
  }

  const [dayRows] = await connection.execute(
    `
      SELECT id, day_number, date
      FROM trip_days
      WHERE trip_id = ?
      ORDER BY day_number ASC
    `,
    [tripIdNumber],
  );

  const [stopRows] = await connection.execute(
    `
      SELECT
        ts.id,
        ts.trip_day_id,
        ts.place_id,
        td.day_number,
        ts.arrival_time,
        ts.leave_time,
        ts.stay_minutes,
        ts.transport_type,
        ts.category_key,
        ts.category_label,
        ts.is_forked,
        ts.day_locked,
        ts.time_locked,
        p.name,
        p.address,
        p.lat,
        p.lng
      FROM trip_stops ts
      INNER JOIN trip_days td ON td.id = ts.trip_day_id
      INNER JOIN places p ON p.id = ts.place_id
      WHERE td.trip_id = ?
      ORDER BY td.day_number ASC, ts.stop_order ASC, ts.id ASC
    `,
    [tripIdNumber],
  );

  const theme = parseJsonValue(trip.theme_json, {});
  return {
    dayRows,
    stopRows,
    status: trip.status,
    theme,
    travelRegion: theme.travelRegion ?? "korea",
    startPoint: normalizeLocationPoint(theme.startPoint),
  };
}

async function updateRouteStop(connection, visit, index) {
  const { stop, arrive, depart, travelMinutesFromPrev, kmFromPrev } = visit;
  const position = mapPositionForIndex(index);
  // The legacy optimizer does not know reservations, so a reserved time is kept as stored.
  const timeColumns = visit.scheduledTime
    ? "arrival_time = ?,\n        leave_time = ?,"
    : "arrival_time = IF(time_locked = 1, arrival_time, ?),\n        leave_time = IF(time_locked = 1, leave_time, ?),";
  await connection.execute(
    `
      UPDATE trip_stops
      SET
        stop_order = ?,
        ${timeColumns}
        travel_minutes_from_prev = ?,
        distance_km_from_prev = ?,
        congestion_score = ?,
        transport_type = ?,
        map_x = ?,
        map_y = ?
      WHERE id = ?
    `,
    [
      index + 1,
      formatMinutesToTime(arrive),
      formatMinutesToTime(depart),
      travelMinutesFromPrev,
      kmFromPrev,
      0,
      stop.transport_type,
      position.x,
      position.y,
      stop.id,
    ],
  );
}

async function updateUnroutedStop(connection, stop, index) {
  const position = mapPositionForIndex(index);
  await connection.execute(
    `
      UPDATE trip_stops
      SET
        stop_order = ?,
        travel_minutes_from_prev = 0,
        distance_km_from_prev = 0,
        map_x = ?,
        map_y = ?
      WHERE id = ?
    `,
    [index + 1, position.x, position.y, stop.id],
  );
}

export async function saveTripOptimization(connection, userId, tripId, { days, extraWarnings = [] }) {
  for (const { dayRow, visits, unroutedStops } of days) {
    const dayStops = [...visits.map(({ stop }) => stop), ...unroutedStops];
    for (const stop of dayStops) {
      if (String(stop.trip_day_id) !== String(dayRow.id)) {
        await connection.execute(
          `
            UPDATE trip_stops
            SET trip_day_id = ?
            WHERE id = ?
          `,
          [dayRow.id, stop.id],
        );
      }
    }
  }

  let totalDistanceKm = 0;
  let totalTravelMinutes = 0;
  let totalWalkMinutes = 0;
  let stopCount = 0;
  let carClusterCount = 0;
  const routeSegmentsByDay = {};
  const returnLodgingByDay = {};

  for (const { dayRow, visits, unroutedStops, orderedStops, routeSegments, clusterCount = 0, returnLodging } of days) {
    const visitsById = new Map(visits.map((visit) => [visit.stop.id, visit]));
    const stops = orderedStops ?? [...visits.map(({ stop }) => stop), ...unroutedStops];
    for (const [index, stop] of stops.entries()) {
      const visit = visitsById.get(stop.id);
      if (visit) {
        await updateRouteStop(connection, visit, index);
      } else {
        await updateUnroutedStop(connection, stop, index);
      }
    }

    routeSegmentsByDay[String(dayRow.day_number)] = routeSegments;
    if (returnLodging) returnLodgingByDay[String(dayRow.day_number)] = returnLodging;
    const metrics = getRouteMetrics(routeSegments);
    totalDistanceKm += metrics.totalDistanceKm;
    totalTravelMinutes += metrics.totalTravelMinutes;
    totalWalkMinutes += metrics.totalWalkMinutes;
    stopCount += visits.length + unroutedStops.length;
    carClusterCount += clusterCount;
  }

  const fatigueScore = clamp(
    Math.round(totalWalkMinutes * 0.9 + totalTravelMinutes * 0.2 + carClusterCount * 6),
    18,
    96,
  );
  const warnings = buildWarnings({ totalTravelMinutes, totalWalkMinutes, stopCount });

  await connection.execute(
    `
      INSERT INTO trip_analyses (
        id,
        trip_id,
        total_distance_km,
        total_travel_minutes,
        optimization_score,
        fatigue_score,
        warning_json,
        analyzed_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
    `,
    [
      createId(),
      tripId,
      roundTo(totalDistanceKm, 2),
      Math.round(totalTravelMinutes),
      buildOptimizationScore(totalTravelMinutes, fatigueScore),
      fatigueScore,
      JSON.stringify({
        warnings: [...warnings, ...extraWarnings],
        routeSegmentsByDay,
        returnLodgingByDay,
      }),
    ],
  );

  await connection.execute(
    `
      UPDATE trips
      SET status = 'optimized'
      WHERE id = ? AND user_id = ?
    `,
    [tripId, userId],
  );
}
