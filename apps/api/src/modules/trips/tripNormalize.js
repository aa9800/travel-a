// Request input normalisation for trips and stops: pure, no database access.
import { addDaysToDate, todayLocal } from "../../lib/dateOnly.js";
import { toStorableHttpUrl } from "../../lib/safeUrl.js";
import { parseJsonValue } from "./tripRouteInputs.js";

export const CATEGORY_LABELS = {
  restaurant: "restaurant",
  cafe: "cafe",
  attraction: "attraction",
  shopping: "shopping",
  transport: "transport",
  lodging: "lodging",
  activity: "activity",
  view: "view",
};

export const CATEGORY_KEYS = new Set(Object.keys(CATEGORY_LABELS));

export function createId() {
  const suffix = Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, "0");

  return Number(`${Date.now()}${suffix}`);
}

export function addDays(baseDate, offset) {
  return addDaysToDate(baseDate, offset);
}

export function normalizeTags(tags) {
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

export function normalizeDays(days) {
  const numericDays = Number(days ?? 1);

  if (!Number.isFinite(numericDays)) {
    return 1;
  }

  return Math.max(1, Math.min(14, Math.floor(numericDays)));
}

export function normalizeDate(value, fallback = todayLocal()) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return fallback;
  }

  return value;
}

export function normalizeTime(value, fallback) {
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmed = value.trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) {
    return fallback;
  }

  return trimmed;
}

export function normalizeCategoryKey(value) {
  if (CATEGORY_KEYS.has(value)) {
    return value;
  }

  return "activity";
}

export function normalizeTransportType(value) {
  if (typeof value !== "string" || !value.trim()) {
    return "walk";
  }

  return value.trim().slice(0, 40);
}

export function normalizePlaceProvider(value) {
  if (value === "kakao" || value === "google" || value === "internal") {
    return value;
  }

  return "internal";
}

export function normalizeTravelRegion(value) {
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

export function normalizeInteger(value, { min = 0, max = 999 } = {}) {
  const numeric = Number(value ?? 0);

  if (!Number.isFinite(numeric)) {
    return min;
  }

  return Math.max(min, Math.min(max, Math.floor(numeric)));
}

export function normalizeDecimal(value, { min = 0, max = 999, precision = 2 } = {}) {
  const numeric = Number(value ?? 0);

  if (!Number.isFinite(numeric)) {
    return min;
  }

  return Math.max(min, Math.min(max, Number(numeric.toFixed(precision))));
}

export function normalizeLocationPoint(value) {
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

export function buildThemeJson({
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

export function getStopList(stops) {
  if (stops === undefined) return null;
  if (Array.isArray(stops) && stops.every((stop) => stop && typeof stop === "object" && !Array.isArray(stop))) {
    return stops;
  }

  const error = new Error("장소 목록 형식이 올바르지 않습니다.");
  error.status = 400;
  throw error;
}

export function normalizeTripStopPlace(payload) {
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
