import { getDbPool } from "../../database/mysql.js";
import { toDateOnly } from "../../lib/dateOnly.js";
import { loadPlaceProfiles } from "../places/placeProfile.js";
import { getTravelMatrix } from "../routing/travelMatrix.js";
import { scheduleOrderedTrip, scheduleTrip } from "./scheduler/index.js";
import {
  getAnalysisWarnings,
  getLatestTripAnalysis,
  loadTripOptimization,
  saveTripOptimization,
} from "./tripOptimizationStore.js";
import {
  DEFAULT_DAY_END_MINUTE,
  DEFAULT_DAY_START_MINUTE,
  getDominantTransportType,
  isFixedDayStop,
  isLodgingStop,
  normalizeTimeLocked,
  parseTimeToMinutes,
  splitDayStopsForRouting,
  toRouteAnchor,
} from "./tripRouteInputs.js";
import { buildRouteSegments } from "./tripRouteSegments.js";

export function toMatrixMode(transportType = "walk") {
  if (transportType === "walk") return "walk";
  if (transportType === "car" || transportType === "taxi") return "car";
  return "transit";
}

export function toSchedulerDay(dateValue, startMinute, endMinute) {
  const date = toDateOnly(dateValue);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (!Number.isInteger(weekday)) {
    throw new TypeError("trip_days.date is required for itinerary scheduling");
  }
  return { date, weekday: (weekday + 6) % 7, startMinute, endMinute };
}

function schedulerCategory(categoryKey) {
  return categoryKey === "lodging" ? "attraction" : categoryKey;
}

async function buildRealisticPlan(
  connection,
  { dayRows, stopRows, theme, startPoint, travelRegion },
  manualOrder,
) {
  const startMinute = parseTimeToMinutes(theme.startTime, DEFAULT_DAY_START_MINUTE);
  const endMinute = parseTimeToMinutes(theme.endTime, DEFAULT_DAY_END_MINUTE);
  const days = dayRows.map((day) => toSchedulerDay(day.date, startMinute, endMinute));
  const dayIndexById = new Map(dayRows.map((day, index) => [String(day.id), index]));
  // A manual order decides which of a day's lodgings comes last, so the stops follow it.
  const { validStops, invalidStops } = splitDayStopsForRouting(manualOrder ? manualOrder.stopsByDay.flat() : stopRows);
  const profiles = await loadPlaceProfiles(connection, validStops.map((stop) => stop.place_id));
  const stops = validStops.map((stop) => {
    const profile = profiles.get(String(stop.place_id)) ?? null;
    return {
      id: String(stop.id),
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng,
      // Only the trip stop marks a lodging; a profile category never makes or unmakes one.
      categoryKey: isLodgingStop(stop) ? "lodging" : schedulerCategory(profile?.categoryKey ?? stop.category_key),
      profile,
      stayMinutes: Number(stop.stay_minutes) || profile?.typicalStayMinutes || 60,
      fixedDay: isFixedDayStop(stop) ? dayIndexById.get(String(stop.trip_day_id)) + 1 : undefined,
      fixedStartMinute: normalizeTimeLocked(stop.time_locked) === 1 ? parseTimeToMinutes(String(stop.arrival_time).slice(0, 5), null) : undefined,
    };
  });
  const transportType = getDominantTransportType(validStops);
  const mode = toMatrixMode(transportType);
  const points = stops.map(({ id, lat, lng }) => ({ id, lat, lng }));
  if (startPoint) points.unshift({ id: "start", lat: startPoint.lat, lng: startPoint.lng });

  const ids = points.map(({ id }) => id);
  // Reuse the checked-out connection for cache queries. Estimate mode skips those queries too.
  const matrix = await getTravelMatrix(points, mode, {
    db: connection,
    estimateOnly: process.env.TRIPFLOW_MATRIX === "estimate",
  });
  const schedulerInput = {
    days,
    startPoint,
    mode,
    stops,
    matrix: { ids, ...matrix },
    prefs: {
      lunchMinute: parseTimeToMinutes(theme.lunchTime, 12 * 60),
      dinnerMinute: parseTimeToMinutes(theme.dinnerTime, 18 * 60 + 30),
    },
  };
  const validIds = new Set(stops.map(({ id }) => id));
  const scheduled = manualOrder
    ? scheduleOrderedTrip(schedulerInput, manualOrder.routedIdsByDay.map((ids) => ids.filter((id) => validIds.has(id))))
    : scheduleTrip(schedulerInput);

  const stopsById = new Map(validStops.map((stop) => [String(stop.id), stop]));
  const matrixIndexById = new Map(ids.map((id, index) => [id, index]));
  const unscheduledIds = new Set([...scheduled.unscheduled, ...invalidStops.map((stop) => String(stop.id))]);
  const unscheduledNamesById = new Map();
  const result = dayRows.map((dayRow) => ({ dayRow, unroutedStops: [] }));
  if (manualOrder) {
    for (const [index, day] of result.entries()) {
      // The night's lodging is saved last, where the scheduler put it.
      const lodgingId = scheduled.days[index].stops.at(-1)?.id;
      const isLodging = (stop) => String(stop.id) === lodgingId && isLodgingStop(stop);
      const stops = manualOrder.stopsByDay[index];
      day.orderedStops = [...stops.filter((stop) => !isLodging(stop)), ...stops.filter(isLodging)];
    }
  }
  for (const stop of manualOrder?.stopsByDay.flat() ?? stopRows) {
    const stopId = String(stop.id);
    if (unscheduledIds.has(stopId)) {
      result[dayIndexById.get(String(stop.trip_day_id))].unroutedStops.push(stop);
      unscheduledNamesById.set(stopId, stop.name);
    }
  }

  let dayStartAnchor = startPoint;
  let previousIndex = matrixIndexById.get("start");
  const segmentCache = new Map();
  for (const [dayIndex, day] of result.entries()) {
    // After a night at a lodging the day starts there, not where the previous day's visits ended.
    const { startId } = scheduled.days[dayIndex];
    if (startId) {
      dayStartAnchor = toRouteAnchor(stopsById.get(startId)) ?? dayStartAnchor;
      previousIndex = matrixIndexById.get(startId);
    }
    day.visits = scheduled.days[dayIndex].stops.map((visit) => {
      const currentIndex = matrixIndexById.get(visit.id);
      const walkKm = matrix.walkKm[previousIndex]?.[currentIndex];
      previousIndex = currentIndex;
      return {
        ...visit,
        // The scheduler placed reservations itself; write its times as computed.
        scheduledTime: true,
        stop: stopsById.get(visit.id),
        mode: walkKm === visit.kmFromPrev ? "walk" : transportType,
      };
    });
    const orderedNodes = day.visits.map(({ stop }) => stop);
    day.routeSegments = await buildRouteSegments({
      orderedNodes,
      startAnchor: dayStartAnchor,
      transportType,
      travelRegion,
      segmentCache,
      incomingLegs: day.visits,
    });
    const { returnTo } = scheduled.days[dayIndex];
    const lodgingStop = returnTo && stopsById.get(returnTo.id);
    const lastAnchor = toRouteAnchor(orderedNodes.at(-1));
    if (lodgingStop && lastAnchor) {
      const lodgingIndex = matrixIndexById.get(returnTo.id);
      const [segment] = await buildRouteSegments({
        orderedNodes: [lodgingStop],
        startAnchor: lastAnchor,
        transportType,
        travelRegion,
        segmentCache,
        incomingLegs: [{
          ...returnTo,
          mode: matrix.walkKm[previousIndex]?.[lodgingIndex] === returnTo.kmFromPrev ? "walk" : transportType,
        }],
      });
      day.routeSegments.push({ ...segment, id: `${orderedNodes.at(-1).id}-return-${returnTo.id}` });
      day.returnLodging = toRouteAnchor(lodgingStop);
    }
    dayStartAnchor = lastAnchor ?? dayStartAnchor;
  }

  const extraWarnings = scheduled.notes.map(({ kind, ...note }) => ({
    ...note,
    kind: "briefing",
    noteKind: kind,
  }));
  if (unscheduledIds.size > 0) {
    extraWarnings.push({
      kind: "unscheduled",
      stopIds: [...unscheduledNamesById.keys()],
      stopNames: [...unscheduledNamesById.values()],
      message: "방문 시간을 배정하지 못한 장소를 원래 일차 끝에 보관했습니다.",
    });
  }
  return { days: result, extraWarnings };
}

async function optimizeWithPlan(userId, tripId, buildPlan) {
  const connection = await getDbPool().getConnection();

  try {
    await connection.beginTransaction();
    const input = await loadTripOptimization(connection, userId, tripId);
    if (!input) {
      await connection.rollback();
      return false;
    }

    const plan = await buildPlan(connection, input);
    await saveTripOptimization(connection, userId, tripId, plan);
    await connection.commit();
    return true;
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      connection.destroy();
    }
    throw error;
  } finally {
    connection.release();
  }
}

export function reorderTripRoute(userId, tripId, dayNumber, stopIds) {
  return optimizeWithPlan(userId, Number(tripId), async (connection, input) => {
    const { dayRows, stopRows, status } = input;
    const selectedIndex = dayRows.findIndex((day) => Number(day.day_number) === dayNumber);
    const dayIndexById = new Map(dayRows.map((day, index) => [String(day.id), index]));
    const stopsByDay = dayRows.map(() => []);
    for (const stop of stopRows) stopsByDay[dayIndexById.get(String(stop.trip_day_id))].push(stop);
    const selectedStops = new Map(stopsByDay[selectedIndex]?.map((stop) => [String(stop.id), stop]));
    if (
      selectedIndex === -1 || !Array.isArray(stopIds) ||
      stopIds.length !== selectedStops.size || new Set(stopIds).size !== selectedStops.size ||
      stopIds.some((id) => !selectedStops.has(id))
    ) {
      const error = new Error("장소 목록이 변경되었습니다. 일정을 새로고침해주세요.");
      error.status = 409;
      throw error;
    }

    const analysis = status === "draft" ? null : await getLatestTripAnalysis(connection, tripId);
    const warning = getAnalysisWarnings(analysis).find((item) => item?.kind === "unscheduled");
    const previouslyUnscheduled = new Set(Array.isArray(warning?.stopIds) ? warning.stopIds.map(String) : []);
    stopsByDay[selectedIndex] = stopIds.map((id) => selectedStops.get(id));
    const routedIdsByDay = stopsByDay.map((stops, index) =>
      stops.map(({ id }) => String(id)).filter((id) => index === selectedIndex || !previouslyUnscheduled.has(id)),
    );
    return buildRealisticPlan(connection, input, { stopsByDay, routedIdsByDay });
  });
}

// Manual reorder: the realistic path first, then the legacy optimiser with the same manual order.
// A changed stop list (409) is the caller's problem and is not retried.
export async function reorderWithFallback(userId, tripId, dayNumber, stopIds, { reorder = reorderTripRoute, fallback }) {
  // The legacy path tolerates a partial list, so a malformed one is rejected here for both paths.
  if (!Array.isArray(stopIds) || stopIds.some((id) => !id) || new Set(stopIds).size !== stopIds.length) {
    const error = new Error("장소 목록이 변경되었습니다. 일정을 새로고침해주세요.");
    error.status = 409;
    throw error;
  }
  if (process.env.TRIPFLOW_OPTIMIZER !== "legacy") {
    try {
      return await reorder(userId, tripId, dayNumber, stopIds);
    } catch (error) {
      if (error?.status === 409) throw error;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[trip-optimizer] Reorder falling back to legacy for trip ${tripId}: ${message.replace(/\s+/g, " ")}`);
    }
  }
  return fallback(userId, tripId, { manualOrderByDay: { [dayNumber]: stopIds } });
}

export async function runTripOptimization(userId, tripId, options, buildLegacyPlan) {
  const tripIdNumber = Number(tripId);
  const manualOrderByDay = options?.manualOrderByDay ?? {};
  if (process.env.TRIPFLOW_OPTIMIZER !== "legacy" && Object.keys(manualOrderByDay).length === 0) {
    try {
      return await optimizeWithPlan(userId, tripIdNumber, buildRealisticPlan);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(
        `[trip-optimizer] Falling back to legacy for trip ${tripIdNumber}: ${message.replace(/\s+/g, " ")}`,
      );
    }
  }

  return optimizeWithPlan(userId, tripIdNumber, (_connection, input) =>
    buildLegacyPlan(input, manualOrderByDay),
  );
}
