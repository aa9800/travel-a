import { buildInitialState } from "./construct.js";
import { anneal, descend, removeInfeasibleVisits, repairFeasibility } from "./localSearch.js";
import { buildMealSlots } from "./meals.js";
import { buildModel } from "./model.js";
import { buildNotes } from "./notes.js";
import { createRandom } from "./random.js";
import { allowedOnDay, createEvaluator } from "./solution.js";

export {
  BAR_EVENING_START_MINUTE,
  MAX_WAIT_FOR_MEAL_MINUTES,
  MEAL_WAIT_WINDOW_LEAD_MINUTES,
  W_BAR_BEFORE_EVENING,
  W_CAFE_AFTER_MEAL,
  W_CAFE_DEVIATION_PER_MINUTE,
  W_CLOSED_VISIT,
  W_CONSECUTIVE_MEAL,
  W_DAY_IMBALANCE,
  W_MEAL_DEVIATION_PER_MINUTE,
  W_MEAL_MISS,
  W_MEAL_OFF_TIME,
  W_OVERTIME_EXCESS_PER_MINUTE,
  W_OVERTIME_PER_MINUTE,
  W_TRAVEL_PER_MINUTE,
  W_UNSCHEDULED,
  W_WAIT_PER_MINUTE,
  W_WALK_OVER_PER_KM,
} from "./constants.js";
export { mealFitFor, mealWaitStart } from "./meals.js";

export function scheduleTrip(input) {
  const model = buildModel(input);
  const random = createRandom(model.prefs.seed);
  const evaluator = createEvaluator(model, buildMealSlots(model));
  let state = buildInitialState(model, evaluator, random);
  state = descend(model, evaluator, state);
  state = anneal(model, evaluator, state, random);
  state = descend(model, evaluator, state);
  state = repairFeasibility(model, evaluator, state);
  return buildSchedule(model, state);
}

export function scheduleOrderedTrip(input, orderedStopIdsByDay) {
  const model = buildModel(input);
  const indexById = new Map(model.places.map(({ id, index }) => [String(id), index]));
  // Keep the requested order; a stop pinned to another day (or unknown) goes to the pool.
  const days = orderedStopIdsByDay.map((ids, dayIndex) =>
    ids
      .map((id) => indexById.get(String(id)))
      .filter((index) => index !== undefined && allowedOnDay(model.places[index], dayIndex)),
  );
  const scheduled = new Set(days.flat());
  const pool = model.places.filter(({ index }) => !scheduled.has(index)).map(({ index }) => index);
  const evaluator = createEvaluator(model, buildMealSlots(model));
  const state = evaluator.createState(days, pool);
  return buildSchedule(model, removeInfeasibleVisits(model, evaluator, state));
}

function buildSchedule(model, state) {
  const score = {
    travelMinutes: 0,
    walkKm: 0,
    mealHits: 0,
    mealMisses: 0,
    closedVisits: 0,
    overtimeMinutes: 0,
    total: state.total,
  };
  const days = state.results.map(({ sim, evaluation }, dayIndex) => {
    score.travelMinutes += sim.travelMinutes;
    score.walkKm += sim.walkKm;
    score.mealHits += evaluation.mealHits;
    score.mealMisses += evaluation.mealMisses;
    score.closedVisits += sim.closedVisits;
    score.overtimeMinutes += sim.overtimeMinutes;
    const night = model.nights[dayIndex];
    const stops = sim.visits.map((visit) => ({
      id: model.places[visit.placeIndex].id,
      arrive: visit.arrive,
      depart: visit.depart,
      travelMinutesFromPrev: visit.travelMinutes,
      kmFromPrev: visit.km,
    }));
    // A day's own lodging closes the day as its last stop (arrival only).
    if (night?.own && sim.lodging) {
      stops.push({
        id: night.id,
        arrive: sim.lodging.arrive,
        depart: sim.lodging.arrive,
        travelMinutesFromPrev: sim.lodging.travelMinutes,
        kmFromPrev: sim.lodging.km,
      });
    }
    // A day that carries the previous night's lodging walks back to it after the last visit.
    const returnTo = !night?.own && sim.lodging
      ? { id: night.id, arrive: sim.lodging.arrive, travelMinutesFromPrev: sim.lodging.travelMinutes, kmFromPrev: sim.lodging.km }
      : null;
    // Where the day starts: the previous night's lodging, or null (day 1, or no lodging yet).
    return { startId: model.nights[dayIndex - 1]?.id ?? null, stops, ...(returnTo && { returnTo }) };
  });
  const pool = new Set(state.pool);
  const unscheduled = model.places.filter(({ index }) => pool.has(index));
  return {
    days,
    unscheduled: unscheduled.map(({ id }) => id),
    score,
    notes: buildNotes(model, state.results, unscheduled),
  };
}
