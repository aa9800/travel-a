// Rows and the latest analysis turned into the trip detail the planner reads: pure, no database access.
import { toDateOnly } from "../../lib/dateOnly.js";
import { toSafeHttpUrl } from "../../lib/safeUrl.js";
import { normalizeDayLocked, normalizeTimeLocked, parseJsonValue } from "./tripRouteInputs.js";
import { normalizeLocationPoint, normalizePlaceProvider } from "./tripNormalize.js";

export function getSelectedDayEndPoint(analysisRow, selectedDayNumber) {
  const payload = parseJsonValue(analysisRow?.warning_json, {});
  const point = normalizeLocationPoint(payload?.returnLodgingByDay?.[String(selectedDayNumber)] ?? null);
  return point ? { ...point, kind: "lodging" } : null;
}

export function mapTripListItem(row) {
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

export function mapStop(row) {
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

export function buildSummary(stopRows, analysisRow) {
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

export function toMinimalInsight(iconKey) {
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

export function buildInsights(stopRows, summary, warnings) {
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

export function getRouteSegmentsForDay(analysisRow, dayNumber) {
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
