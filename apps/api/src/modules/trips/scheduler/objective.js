// Objective: cost of one simulated day plus trip-level terms. Lower is better.
import {
  BAR_EVENING_START_MINUTE,
  BREAKFAST_LATEST_MINUTE,
  FIRST_WAIT_GRACE_MINUTES,
  MAX_WAIT_FOR_MEAL_MINUTES,
  MIN_MINUTES_AFTER_LUNCH,
  OVERTIME_SOFT_LIMIT_MINUTES,
  W_BAR_BEFORE_EVENING,
  W_CAFE_AFTER_MEAL,
  W_CAFE_DEVIATION_PER_MINUTE,
  W_CLOSED_VISIT,
  W_CONSECUTIVE_MEAL,
  W_DAY_IMBALANCE,
  W_EXTENDED_MEAL_BREAK,
  W_FIRST_WAIT_EXCESS_PER_MINUTE,
  W_MEAL_BREAK_PER_MINUTE,
  W_MEAL_DEVIATION_PER_MINUTE,
  W_MEAL_MISS,
  W_MEAL_OFF_TIME,
  W_MEAL_TOO_SOON,
  W_OVERTIME_EXCESS_PER_MINUTE,
  W_OVERTIME_PER_MINUTE,
  W_TRAVEL_PER_MINUTE,
  W_UNSCHEDULED,
  W_WAIT_PER_MINUTE,
  W_WALK_OVER_PER_KM,
} from "./constants.js";
import { assignMeals } from "./meals.js";

export function evaluateDay(model, sim, slots) {
  const { places } = model;
  const meals = assignMeals(model, sim, slots);
  let mealHits = 0;
  let mealMisses = 0;
  let cost = 0;

  for (const [slotMinute, position] of [
    [slots.lunch, meals.lunch],
    [slots.dinner, meals.dinner],
  ]) {
    if (slotMinute === null) continue;
    if (position >= 0) {
      mealHits += 1;
      cost += Math.abs(sim.visits[position].arrive - slotMinute) * W_MEAL_DEVIATION_PER_MINUTE;
    } else {
      mealMisses += 1;
      cost += W_MEAL_MISS;
    }
  }

  let offTimeMeals = 0;
  let consecutiveMeals = 0;
  let mealBreakMinutes = 0;
  const lunchStart = sim.visits[meals.lunch]?.arrive;
  for (let position = 0; position < sim.visits.length; position += 1) {
    const visit = sim.visits[position];
    const place = places[visit.placeIndex];
    const servesMeal = position === meals.lunch || position === meals.dinner;
    const afterMeal =
      position > 0 && (position - 1 === meals.lunch || position - 1 === meals.dinner);
    const previous = position > 0 ? places[sim.visits[position - 1].placeIndex] : null;
    const isMealStop = place.isMealOnly || (place.isBar ? place.fitsDinner : place.isRestaurant);

    if (position > 0 && servesMeal && visit.isMealWait) {
      mealBreakMinutes += visit.wait;
      cost += Math.min(visit.wait, MAX_WAIT_FOR_MEAL_MINUTES) * W_MEAL_BREAK_PER_MINUTE;
      if (visit.wait > MAX_WAIT_FOR_MEAL_MINUTES) cost += W_EXTENDED_MEAL_BREAK;
    }
    if (isMealStop) {
      if (!servesMeal && !(place.fitsBreakfast && visit.arrive <= BREAKFAST_LATEST_MINUTE)) {
        offTimeMeals += 1;
      }
      if (
        lunchStart !== undefined &&
        position > meals.lunch &&
        visit.arrive - lunchStart < MIN_MINUTES_AFTER_LUNCH
      ) {
        cost += W_MEAL_TOO_SOON;
      }
    }
    if (place.isBar && visit.arrive < BAR_EVENING_START_MINUTE) {
      cost += W_BAR_BEFORE_EVENING;
    }
    if (place.isRestaurant && previous?.isRestaurant) {
      consecutiveMeals += 1;
    }
    if (place.isRest && !place.isMealOnly) {
      cost += Math.abs(visit.arrive - slots.cafe) * W_CAFE_DEVIATION_PER_MINUTE;
      if (afterMeal || previous?.isMealOnly) {
        cost += W_CAFE_AFTER_MEAL;
      }
    }
  }

  const walkOverKm = Math.max(0, sim.walkKm - model.prefs.maxWalkKmPerDay);
  const softOvertime = Math.min(sim.overtimeMinutes, OVERTIME_SOFT_LIMIT_MINUTES);
  const excessOvertime = sim.overtimeMinutes - softOvertime;
  const firstWait = sim.visits[0]?.wait ?? 0;
  const excessFirstWait = Math.max(0, firstWait - FIRST_WAIT_GRACE_MINUTES);

  cost +=
    sim.travelMinutes * W_TRAVEL_PER_MINUTE +
    sim.closedVisits * W_CLOSED_VISIT +
    offTimeMeals * W_MEAL_OFF_TIME +
    consecutiveMeals * W_CONSECUTIVE_MEAL +
    walkOverKm * W_WALK_OVER_PER_KM +
    softOvertime * W_OVERTIME_PER_MINUTE +
    excessOvertime * W_OVERTIME_EXCESS_PER_MINUTE +
    (sim.waitMinutes - excessFirstWait - mealBreakMinutes) * W_WAIT_PER_MINUTE +
    excessFirstWait * W_FIRST_WAIT_EXCESS_PER_MINUTE;

  return { cost, meals, mealHits, mealMisses, offTimeMeals, consecutiveMeals, walkOverKm };
}

// Trip-level terms: day balance by stop count and stops left unscheduled.
export function evaluateTripTerms(dayCounts, unscheduledCount) {
  const total = dayCounts.reduce((sum, count) => sum + count, 0);
  const mean = total / dayCounts.length;
  let imbalance = 0;
  for (const count of dayCounts) {
    imbalance += (count - mean) ** 2;
  }
  return imbalance * W_DAY_IMBALANCE + unscheduledCount * W_UNSCHEDULED;
}
