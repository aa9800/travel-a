import { effectiveTimeLock, isDayFixed, isLodgingCategoryKey } from "@travel/shared/stopRules";
import { parseJsonValue } from "../../lib/json.js";

export { parseJsonValue };

export const DEFAULT_DAY_START_MINUTE = 10 * 60;
export const DEFAULT_DAY_END_MINUTE = 20 * 60;

const MAP_POSITIONS = [
  { x: 18, y: 52 },
  { x: 56, y: 32 },
  { x: 50, y: 56 },
  { x: 63, y: 76 },
  { x: 30, y: 28 },
  { x: 72, y: 46 },
  { x: 42, y: 72 },
];

export function mapPositionForIndex(index) {
  return MAP_POSITIONS[index] ?? {
    x: 24 + (index % 4) * 14,
    y: 28 + Math.floor(index / 4) * 18,
  };
}

export function hasValidCoordinates(point) {
  if (!point || typeof point !== "object") {
    return false;
  }

  const lat = Number(point.lat);
  const lng = Number(point.lng);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return false;
  }

  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return false;
  }

  return !(lat === 0 && lng === 0);
}

export function normalizeLocationPoint(value) {
  if (!hasValidCoordinates(value)) {
    return null;
  }

  return {
    name: typeof value.name === "string" ? value.name : "지점",
    address: typeof value.address === "string" ? value.address : "",
    lat: Number(value.lat),
    lng: Number(value.lng),
  };
}

export function parseTimeToMinutes(value, fallback = DEFAULT_DAY_START_MINUTE) {
  const [hours, minutes] = String(value).slice(0, 5).split(":").map(Number);

  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
    return fallback;
  }

  return hours * 60 + minutes;
}

export function formatMinutesToTime(totalMinutes) {
  const normalized = Math.max(0, Math.round(totalMinutes));
  const hours = String(Math.floor(normalized / 60) % 24).padStart(2, "0");
  const minutes = String(normalized % 60).padStart(2, "0");

  return `${hours}:${minutes}:00`;
}

export function normalizeDayLocked(value) {
  return value === 1 || value === "1" || value === true ? 1 : 0;
}

export function isLodgingStop(stop) {
  return isLodgingCategoryKey(stop?.category_key);
}

// 1 when the stop's arrival time is a reservation the optimizer must keep.
export function normalizeTimeLocked(value) {
  return normalizeDayLocked(value);
}

// Pins for a saved stop. An omitted value keeps the previous one; a reserved time also pins the day.
// previous: { dayLocked, timeLocked } of the stored stop, or undefined for a new stop.
export function resolveStopLocks(payload, previous, categoryKey) {
  const timeLocked = effectiveTimeLock(categoryKey, normalizeTimeLocked(payload?.timeLocked ?? previous?.timeLocked));
  const dayLocked = normalizeDayLocked(payload?.dayLocked ?? previous?.dayLocked) || timeLocked;
  return { dayLocked, timeLocked };
}

// The time lock that applies to a stored stop row (a lodging's stored flag is ignored).
export function stopTimeLock(stop) {
  return effectiveTimeLock(stop?.category_key, normalizeTimeLocked(stop?.time_locked));
}

export function isFixedDayStop(stop) {
  return isDayFixed(stop?.category_key, normalizeDayLocked(stop?.day_locked), stopTimeLock(stop));
}

export function toRouteAnchor(point) {
  if (!hasValidCoordinates(point)) {
    return null;
  }

  const lat = Number(point.lat);
  const lng = Number(point.lng);

  return {
    name: String(point.name ?? "").trim() || String(point.address ?? "").trim() || "이전 장소",
    address: String(point.address ?? "").trim(),
    lat,
    lng,
  };
}

export function getDominantTransportType(stops) {
  if (!Array.isArray(stops) || stops.length === 0) {
    return "walk";
  }

  const counts = new Map();
  let bestMode = stops[0].transport_type ?? "walk";
  let bestCount = 0;

  for (const stop of stops) {
    const mode = stop.transport_type ?? "walk";
    const nextCount = (counts.get(mode) ?? 0) + 1;
    counts.set(mode, nextCount);
    if (nextCount > bestCount) {
      bestCount = nextCount;
      bestMode = mode;
    }
  }

  return bestMode;
}

export function splitDayStopsForRouting(rawStops) {
  const validStops = [];
  const invalidStops = [];

  for (const stop of rawStops) {
    if (!hasValidCoordinates(stop)) {
      invalidStops.push(stop);
      continue;
    }
    validStops.push({
      ...stop,
      lat: Number(stop.lat),
      lng: Number(stop.lng),
    });
  }

  return { validStops, invalidStops };
}
