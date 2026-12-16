// Initial solution: seeded cheapest insertion, most constrained stops first.
import { allowedOnDay } from "./solution.js";

export function buildInitialState(model, evaluator, random) {
  const order = random.shuffle(model.places.map((place) => place.index));
  order.sort(
    (left, right) => model.places[left].allowedDayCount - model.places[right].allowedDayCount,
  );

  let state = evaluator.createState(
    model.days.map(() => []),
    [],
  );
  for (const placeIndex of order) {
    state = insertCheapest(model, evaluator, state, placeIndex);
  }
  return state;
}

// Inserts a place (not currently in state) at its cheapest day/position or in the pool.
function insertCheapest(model, evaluator, state, placeIndex) {
  const place = model.places[placeIndex];
  let best = evaluator.propose(state, [], [...state.pool, placeIndex]);
  for (let dayIndex = 0; dayIndex < model.days.length; dayIndex += 1) {
    if (!allowedOnDay(place, dayIndex)) continue;
    const current = state.days[dayIndex];
    for (let position = 0; position <= current.length; position += 1) {
      const next = [...current.slice(0, position), placeIndex, ...current.slice(position)];
      const proposal = evaluator.propose(state, [[dayIndex, next]], state.pool);
      if (proposal.total < best.total) best = proposal;
    }
  }
  return best;
}
