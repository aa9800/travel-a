// Normalises scheduleTrip input into index-based arrays used by simulation and search.
import { isLodgingCategoryKey } from "@travel/shared/stopRules";
import { DEFAULT_MAX_WALK_KM, DEFAULT_PREFS, DEFAULT_STAY_MINUTES } from "./constants.js";
import { mealFitFor } from "./meals.js";
import { buildWeekdayIntervals } from "./openingHours.js";

const CATEGORY_MEAL_FIT = {
  restaurant: ["lunch", "dinner"],
  cafe: ["dessert"],
};

const MEAL_ONLY_FITS = new Set(["breakfast", "brunch", "lunch", "dinner"]);

function resolveMealFit(stop) {
  const fromProfile = stop.profile?.mealFit;
  if (Array.isArray(fromProfile) && fromProfile.length > 0) {
    return fromProfile.map(String);
  }
  return CATEGORY_MEAL_FIT[stop.categoryKey] ?? [];
}

// stayMinutes null/invalid -> DEFAULT_STAY_MINUTES (same rule as the evaluation replay).
function resolveStayMinutes(stop) {
  const value = stop.stayMinutes;
  const number = Number(value);
  if (value !== null && value !== undefined && Number.isFinite(number) && number >= 0) {
    return number;
  }
  return DEFAULT_STAY_MINUTES;
}

const MINUTES_PER_DAY = 24 * 60;

function buildPlace(stop, index, days) {
  const mealFit = resolveMealFit(stop);
  const canWaitForLunch = mealFitFor(mealFit, stop.categoryKey, "lunch");
  const fixedDay = Number(stop.fixedDay);
  const hasFixedDay = Number.isInteger(fixedDay) && fixedDay >= 1 && fixedDay <= days.length;
  const stay = resolveStayMinutes(stop);
  const intervals = buildWeekdayIntervals(stop.profile);
  // A reservation: the visit starts exactly at this minute on the fixed day. buildModel has already
  // stretched that day's window around it, so it is ignored only without a fixed day.
  const fixedStartRaw = stop.fixedStartMinute;
  const fixedStartGiven = fixedStartRaw !== undefined && fixedStartRaw !== null;
  const fixedStartNumber = Number(fixedStartRaw);
  const fixedStartDay = hasFixedDay ? days[fixedDay - 1] : null;
  const hasFixedStart = fixedStartGiven && Number.isInteger(fixedStartNumber) && fixedStartDay !== null &&
    fixedStartNumber >= fixedStartDay.startMinute && fixedStartNumber < fixedStartDay.endMinute;
  const allowedDays = days.map((day, dayIndex) => {
    if (hasFixedDay && dayIndex + 1 !== fixedDay) return false;
    if (day.startMinute + stay > day.endMinute) return false;
    if (intervals === null) return true;
    return intervals[day.weekday].some(({ open, close }) => {
      const start = Math.max(day.startMinute, open);
      return start < close && start + stay <= Math.min(close, day.endMinute);
    });
  });
  return {
    index,
    id: stop.id,
    name: stop.name ? String(stop.name) : String(stop.id),
    stay,
    // 1-based day number; null when absent or out of range.
    fixedDay: hasFixedDay ? fixedDay : null,
    fixedDayInvalid: stop.fixedDay !== undefined && stop.fixedDay !== null && !hasFixedDay,
    fixedStart: hasFixedStart ? fixedStartNumber : null,
    fixedStartInvalid: fixedStartGiven && !hasFixedStart,
    fixedStartRequested: fixedStartGiven && Number.isFinite(fixedStartNumber) ? fixedStartNumber : null,
    intervals,
    allowedDays,
    allowedDayCount: allowedDays.filter(Boolean).length,
    canWaitForLunch,
    fitsLunch: canWaitForLunch || mealFit.includes("brunch"),
    fitsDinner: mealFitFor(mealFit, stop.categoryKey, "dinner"),
    fitsBreakfast: mealFit.includes("breakfast"),
    isBar: mealFit.includes("bar"),
    isRest: stop.categoryKey === "cafe" || mealFit.includes("dessert"),
    isRestaurant: stop.categoryKey === "restaurant",
    // Restaurant-like places that only make sense as a meal.
    isMealOnly:
      mealFit.length > 0 &&
      mealFit.every((fit) => MEAL_ONLY_FITS.has(fit)) &&
      stop.categoryKey !== "cafe",
    matrixIndex: -1,
  };
}

function buildMatrixLookup(matrix, requiredIds) {
  if (!matrix || !Array.isArray(matrix.ids)) {
    throw new TypeError("scheduleTrip: matrix.ids is required");
  }
  const indexById = new Map(matrix.ids.map((id, index) => [String(id), index]));
  for (const id of requiredIds) {
    if (!indexById.has(id)) {
      throw new TypeError(`scheduleTrip: matrix has no entry for "${id}"`);
    }
  }
  const size = matrix.ids.length;
  const keys = matrix.walkKm ? ["minutes", "km", "walkKm"] : ["minutes", "km"];
  for (const key of keys) {
    const table = matrix[key];
    if (!Array.isArray(table) || table.length !== size) {
      throw new TypeError(`scheduleTrip: matrix.${key} must be ${size}x${size}`);
    }
    for (const id of requiredIds) {
      const row = table[indexById.get(id)];
      for (const other of requiredIds) {
        if (!Number.isFinite(row?.[indexById.get(other)])) {
          throw new TypeError(`scheduleTrip: matrix.${key}[${id}][${other}] is not a number`);
        }
      }
    }
  }
  return indexById;
}

export function buildModel(input) {
  const daysInput = Array.isArray(input?.days) ? input.days : [];
  const days = daysInput.map((day) => ({
    weekday: ((Number(day.weekday) % 7) + 7) % 7,
    startMinute: Number(day.startMinute),
    endMinute: Number(day.endMinute),
  }));
  if (days.length === 0) {
    throw new TypeError("scheduleTrip: days must not be empty");
  }
  const mode = input.mode === "transit" || input.mode === "car" ? input.mode : "walk";
  const stopsInput = Array.isArray(input.stops) ? input.stops : [];
  // The last lodging pinned to a day is where that night is spent: the day ends there and the next
  // day starts there. It is not a visit. A night without its own lodging stays at the previous one,
  // except the last night of the trip.
  const lodgingByDay = new Map();
  for (const stop of stopsInput) {
    const fixedDay = Number(stop.fixedDay);
    if (isLodgingCategoryKey(stop.categoryKey) && Number.isInteger(fixedDay) && fixedDay >= 1 && fixedDay <= days.length) {
      lodgingByDay.set(fixedDay - 1, stop);
    }
  }
  const lodgings = new Set(lodgingByDay.values());
  const visitStops = stopsInput.filter((stop) => !lodgings.has(stop));

  const hasStart = Boolean(input.startPoint);
  const seen = new Set(hasStart ? ["start"] : []);
  for (const stop of [...visitStops, ...lodgings]) {
    const id = String(stop.id);
    if (seen.has(id)) {
      throw new TypeError(`scheduleTrip: duplicate stop id "${stop.id}"`);
    }
    seen.add(id);
  }

  const indexById = seen.size > (hasStart ? 1 : 0) ? buildMatrixLookup(input.matrix, seen) : new Map();
  const nights = [];
  for (let dayIndex = 0; dayIndex < days.length; dayIndex += 1) {
    const own = lodgingByDay.get(dayIndex);
    const previous = nights[dayIndex - 1] ?? null;
    // The last day ends at a lodging only if one is booked for that night.
    const isLastDay = dayIndex === days.length - 1;
    nights.push(own
      ? { id: own.id, matrixIndex: indexById.get(String(own.id)), own: true }
      : (!isLastDay && previous) ? { ...previous, own: false } : null);
  }

  // A reservation outranks the day window (user decision 2026-12-16): the day stretches to end after
  // its latest reservation and to start early enough to reach its earliest one from where the day
  // starts (the night's lodging or the start point; from any stop when the day carries on).
  const minutes = input.matrix?.minutes ?? [];
  for (const stop of visitStops) {
    const fixedDay = Number(stop.fixedDay);
    const fixedStart = stop.fixedStartMinute;
    if (fixedStart === undefined || fixedStart === null) continue;
    const start = Number(fixedStart);
    if (!Number.isInteger(fixedDay) || fixedDay < 1 || fixedDay > days.length) continue;
    if (!Number.isInteger(start) || start < 0 || start >= MINUTES_PER_DAY) continue;
    const day = days[fixedDay - 1];
    const target = indexById.get(String(stop.id));
    const base = fixedDay > 1 ? nights[fixedDay - 2]?.matrixIndex : indexById.get("start");
    const lead = target === undefined ? 0 : base !== undefined
      ? Number(minutes[base]?.[target] ?? 0)
      : Math.max(0, ...minutes.map((row) => Number(row?.[target] ?? 0)));
    day.startMinute = Math.min(day.startMinute, Math.max(0, start - Math.ceil(lead)));
    day.endMinute = Math.max(day.endMinute, Math.min(MINUTES_PER_DAY, start + Math.max(1, resolveStayMinutes(stop))));
  }

  const places = visitStops.map((stop, index) => buildPlace(stop, index, days));
  for (const place of places) {
    place.matrixIndex = indexById.get(String(place.id));
  }

  const prefsInput = input.prefs ?? {};
  const maxWalk = prefsInput.maxWalkKmPerDay ?? DEFAULT_MAX_WALK_KM[mode];
  const prefs = {
    lunchMinute: Number.isFinite(Number(prefsInput.lunchMinute))
      ? Number(prefsInput.lunchMinute)
      : DEFAULT_PREFS.lunchMinute,
    dinnerMinute: Number.isFinite(Number(prefsInput.dinnerMinute))
      ? Number(prefsInput.dinnerMinute)
      : DEFAULT_PREFS.dinnerMinute,
    maxWalkKmPerDay: Number.isFinite(maxWalk) && maxWalk >= 0 ? maxWalk : DEFAULT_MAX_WALK_KM[mode],
    seed: Number.isFinite(Number(prefsInput.seed)) ? Number(prefsInput.seed) : DEFAULT_PREFS.seed,
  };

  return {
    days,
    places,
    startMatrixIndex: hasStart ? (indexById.get("start") ?? -1) : -1,
    // Per day: the lodging the night is spent at ({ id, matrixIndex, own }) or null.
    nights,
    minutes: input.matrix?.minutes ?? [],
    km: input.matrix?.km ?? [],
    // Walked km per leg: matrix.walkKm when given, else whole leg in walk mode, else 0.
    walkKm: input.matrix?.walkKm ?? (mode === "walk" ? (input.matrix?.km ?? []) : null),
    mode,
    prefs,
  };
}
