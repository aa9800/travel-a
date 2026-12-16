// Solution state (stop order per day + unscheduled pool) with cached per-day costs.
import { OVERTIME_HARD_LIMIT_MINUTES } from "./constants.js";
import { evaluateDay, evaluateTripTerms } from "./objective.js";
import { simulateDay } from "./simulate.js";

export function createEvaluator(model, slots) {
  function measureDay(order, dayIndex, anchor) {
    const sim = simulateDay(model, dayIndex, order, anchor);
    const evaluation = evaluateDay(model, sim, slots[dayIndex]);
    // Walking over the cap and a short overrun are soft costs; only closed visits and running
    // past the hard overtime limit make a day infeasible.
    const feasible = sim.closedVisits === 0 && sim.overtimeMinutes <= OVERTIME_HARD_LIMIT_MINUTES;
    return { sim, evaluation, feasible, anchor };
  }

  function evaluate(days, pool, previous) {
    let anchor = model.startMatrixIndex;
    let total = 0;
    let invalidDays = 0;
    const counts = [];
    const results = days.map((order, dayIndex) => {
      // After a night at a lodging the day starts there; otherwise where the last day ended.
      const night = model.nights[dayIndex - 1];
      if (night) anchor = night.matrixIndex;
      const cached = previous?.results[dayIndex];
      // Changing the last stop can invalidate a following day, even across an empty day.
      const result =
        cached &&
        order === previous.days[dayIndex] &&
        ((order.length === 0 && !model.nights[dayIndex]?.own) || anchor === cached.anchor)
          ? cached
          : measureDay(order, dayIndex, anchor);
      counts.push(order.length);
      if (order.length > 0) anchor = model.places[order[order.length - 1]].matrixIndex;
      total += result.evaluation.cost;
      if (!result.feasible) invalidDays += 1;
      return result;
    });
    return {
      days,
      pool,
      results,
      invalidDays,
      total: total + evaluateTripTerms(counts, pool.length),
    };
  }

  function propose(state, changes, pool) {
    const days = state.days.slice();
    for (const [dayIndex, order] of changes) days[dayIndex] = order;
    return evaluate(days, pool, state);
  }

  return { createState: evaluate, propose };
}

export function allowedOnDay(place, dayIndex) {
  return dayIndex < 0 || place.allowedDays[dayIndex];
}
