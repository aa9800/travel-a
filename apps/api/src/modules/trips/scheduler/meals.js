// Meal slots per day and matching of meal places to those slots.
import {
  CUSTOM_MEAL_WINDOW_MINUTES,
  DINNER_WINDOW,
  LUNCH_WINDOW,
  MAX_WAIT_FOR_MEAL_MINUTES,
  MEAL_SLOT_MIN_OVERLAP_MINUTES,
  MEAL_WAIT_WINDOW_LEAD_MINUTES,
} from "./constants.js";
import { earliestVisitStart } from "./openingHours.js";

// Match the scorecard's meal fit: an explicit tag, or a restaurant with no tags.
export function mealFitFor(mealFit, categoryKey, meal) {
  return mealFit?.length > 0 ? mealFit.includes(meal) : categoryKey === "restaurant";
}

export function inWindow(minute, { start, end }) {
  return minute >= start && minute <= end;
}

export function mealWindow(minute, standard) {
  return inWindow(minute, standard)
    ? standard
    : { start: minute - CUSTOM_MEAL_WINDOW_MINUTES, end: minute + CUSTOM_MEAL_WINDOW_MINUTES };
}

function eligibleWindowStart(reached, stay, intervals, endMinute, mealMinute, standard, canTakeBreak) {
  if (mealMinute === null) return Infinity;
  const window = mealWindow(mealMinute, standard);
  const earliest = window === standard ? window.start : mealMinute - MEAL_WAIT_WINDOW_LEAD_MINUTES;
  const wait = earliest - reached;
  const maxWait = canTakeBreak && window === DINNER_WINDOW
    ? window.end - reached : MAX_WAIT_FOR_MEAL_MINUTES;
  if (wait <= 0 || wait > maxWait || earliest + stay > endMinute) return Infinity;
  const { start, closed } = earliestVisitStart(
    intervals,
    earliest,
    stay,
    maxWait - wait,
  );
  return closed || start > window.end || start + stay > endMinute ? Infinity : start;
}

// Use the raw arrival after travel and the visit day's opening intervals (null if unknown).
// Pass null for a meal the place does not fit.
// A final dinner can follow a longer afternoon break. Other visits use the normal wait cap.
// Return the earliest eligible start and its meal, or null to use the ordinary opening rule.
export function findMealWait(
  reached,
  stay,
  intervals,
  endMinute,
  lunchMinute,
  dinnerMinute,
  canTakeDinnerBreak = false,
) {
  const lunch = eligibleWindowStart(reached, stay, intervals, endMinute, lunchMinute, LUNCH_WINDOW);
  const dinner = eligibleWindowStart(
    reached, stay, intervals, endMinute, dinnerMinute, DINNER_WINDOW, canTakeDinnerBreak,
  );
  if (lunch === Infinity && dinner === Infinity) return null;
  return lunch <= dinner ? { start: lunch, meal: "lunch" } : { start: dinner, meal: "dinner" };
}

export function mealWaitStart(...args) {
  return findMealWait(...args)?.start ?? null;
}

function slotIsActive({ start, end }, day) {
  const overlap = Math.min(end, day.endMinute) - Math.max(start, day.startMinute);
  return overlap >= MEAL_SLOT_MIN_OVERLAP_MINUTES;
}

// Per day, a null meal target means no slot is active in that window.
export function buildMealSlots(model) {
  const { lunchMinute, dinnerMinute } = model.prefs;
  const lunchWindow = mealWindow(lunchMinute, LUNCH_WINDOW);
  const dinnerWindow = mealWindow(dinnerMinute, DINNER_WINDOW);
  return model.days.map((day) => {
    const lunch = slotIsActive(lunchWindow, day) ? lunchMinute : null;
    const dinner = slotIsActive(dinnerWindow, day) ? dinnerMinute : null;
    let cafe;
    if (lunch !== null && dinner !== null) cafe = Math.round((lunch + dinner) / 2);
    else if (lunch !== null) cafe = lunch + 150;
    else cafe = Math.round((day.startMinute + day.endMinute) / 2);
    return { lunch, dinner, cafe, lunchWindow, dinnerWindow };
  });
}

function pickClosest(sim, places, target, window, fits, taken) {
  let best = -1;
  let bestGap = Infinity;
  for (let position = 0; position < sim.visits.length; position += 1) {
    if (position === taken) continue;
    const visit = sim.visits[position];
    if (visit.closed || !fits(places[visit.placeIndex]) || !inWindow(visit.arrive, window)) continue;
    const gap = Math.abs(visit.arrive - target);
    if (gap < bestGap) {
      best = position;
      bestGap = gap;
    }
  }
  return best;
}

// Returns visit positions serving lunch/dinner (-1 when none) for a simulated day.
export function assignMeals(model, sim, slots) {
  const { places } = model;
  const fitsLunch = (place) => place.fitsLunch;
  const fitsDinner = (place) => place.fitsDinner;
  const lunch =
    slots.lunch === null
      ? -1
      : pickClosest(sim, places, slots.lunch, slots.lunchWindow, fitsLunch, -1);
  const dinner =
    slots.dinner === null
      ? -1
      : pickClosest(sim, places, slots.dinner, slots.dinnerWindow, fitsDinner, -1);
  if (lunch !== dinner || lunch < 0) return { lunch, dinner };

  // When meal windows overlap, a stop can serve at most one of them. Prefer serving both.
  const otherLunch = pickClosest(sim, places, slots.lunch, slots.lunchWindow, fitsLunch, lunch);
  const otherDinner = pickClosest(sim, places, slots.dinner, slots.dinnerWindow, fitsDinner, dinner);
  const gap = (position, target) =>
    position < 0 ? Infinity : Math.abs(sim.visits[position].arrive - target);
  const lunchGap = gap(lunch, slots.lunch);
  const dinnerGap = gap(dinner, slots.dinner);
  const costKeepingLunch = lunchGap + gap(otherDinner, slots.dinner);
  const costKeepingDinner = dinnerGap + gap(otherLunch, slots.lunch);
  if (
    costKeepingDinner < costKeepingLunch ||
    (costKeepingDinner === costKeepingLunch && dinnerGap < lunchGap)
  ) {
    return { lunch: otherLunch, dinner };
  }
  return { lunch, dinner: otherDinner };
}
