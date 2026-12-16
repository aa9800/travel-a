// Timeline simulation of one day: arrival, departure, travel and walking for an ordered stop list.
import { LUNCH_WINDOW, MAX_WAIT_FOR_OPENING_MINUTES } from "./constants.js";
import { findMealWait, inWindow, mealWindow } from "./meals.js";
import { earliestVisitStart } from "./openingHours.js";

// order: place indices; anchor: matrix index the day starts from, or -1 (start at the first stop).
// Visits can wait for a meal window or opening time. A visit outside opening hours is marked closed.
export function simulateDay(model, dayIndex, order, anchor) {
  const day = model.days[dayIndex];
  const { places, minutes, km, walkKm: walkTable, prefs } = model;
  const count = order.length;
  const visits = new Array(count);
  const lunchWindow = mealWindow(prefs.lunchMinute, LUNCH_WINDOW);
  let clock = day.startMinute;
  let previous = anchor;
  let travelMinutes = 0;
  let walkKm = 0;
  let waitMinutes = 0;
  let closedVisits = 0;
  let hasLunch = false;

  for (let position = 0; position < count; position += 1) {
    const place = places[order[position]];
    const target = place.matrixIndex;
    let legMinutes = 0;
    let legKm = 0;
    let legWalkKm = 0;
    if (previous >= 0) {
      legMinutes = minutes[previous][target];
      legKm = km[previous][target];
      legWalkKm = walkTable ? walkTable[previous][target] : 0;
    }
    const reached = clock + legMinutes;
    const intervals = place.intervals === null ? null : place.intervals[day.weekday];
    const canTakeDinnerBreak =
      position > 0 && position === count - 1 && (hasLunch || reached >= lunchWindow.end);
    // A reservation waits for its time however early the stop is reached; arriving late is closed.
    const reserved = place.fixedStart !== null;
    const mealWait = reserved ? null : findMealWait(
      reached,
      place.stay,
      intervals,
      day.endMinute,
      place.canWaitForLunch ? prefs.lunchMinute : null,
      place.fitsDinner ? prefs.dinnerMinute : null,
      canTakeDinnerBreak,
    );
    const { start, closed } = reserved
      ? {
        start: Math.max(reached, place.fixedStart),
        // Late, or the booked slot falls outside opening hours.
        closed: reached > place.fixedStart ||
          earliestVisitStart(intervals, place.fixedStart, place.stay, 0).closed,
      }
      : mealWait === null
        ? earliestVisitStart(intervals, reached, place.stay, MAX_WAIT_FOR_OPENING_MINUTES)
        : { start: mealWait.start, closed: false };
    const wait = start - reached;
    visits[position] = {
      placeIndex: order[position],
      arrive: start,
      depart: start + place.stay,
      travelMinutes: legMinutes,
      km: legKm,
      wait,
      isMealWait: mealWait !== null,
      waitReason: reserved ? "reservation" : (mealWait?.meal ?? "opening"),
      closed,
    };
    travelMinutes += legMinutes;
    walkKm += legWalkKm;
    waitMinutes += wait;
    if (closed) closedVisits += 1;
    if (!closed && place.fitsLunch && inWindow(start, lunchWindow)) hasLunch = true;
    clock = start + place.stay;
    previous = target;
  }

  // The way back to the night's lodging counts as travel and walking, not as overtime.
  const night = model.nights?.[dayIndex];
  let lodging = null;
  if (night && (count > 0 || night.own)) {
    const back = previous >= 0 ? minutes[previous][night.matrixIndex] : 0;
    lodging = {
      arrive: clock + back,
      travelMinutes: back,
      km: previous >= 0 ? km[previous][night.matrixIndex] : 0,
    };
    travelMinutes += back;
    walkKm += previous >= 0 && walkTable ? walkTable[previous][night.matrixIndex] : 0;
  }

  return {
    visits,
    lodging,
    travelMinutes,
    walkKm,
    waitMinutes,
    closedVisits,
    overtimeMinutes: count > 0 ? Math.max(0, clock - day.endMinute) : 0,
  };
}
