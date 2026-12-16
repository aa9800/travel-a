// Local search on the full simulated schedule: relocate (across days and to/from the pool),
// swap, 2-opt, or-opt and cross-day tail exchange; descent plus seeded simulated annealing.
import {
  ANNEAL_END_TEMPERATURE,
  ANNEAL_ITERATIONS_PER_STOP,
  ANNEAL_MAX_ITERATIONS,
  ANNEAL_START_TEMPERATURE,
  DESCENT_MAX_PASSES,
} from "./constants.js";
import { allowedOnDay } from "./solution.js";

const POOL = -1;
const EPSILON = 1e-9;

function listOf(state, dayIndex) {
  return dayIndex === POOL ? state.pool : state.days[dayIndex];
}

// Builds a move result { changes, pool } from edited day/pool lists.
function finish(state, edited) {
  const changes = [];
  let pool = state.pool;
  for (const [dayIndex, list] of edited) {
    if (dayIndex === POOL) pool = list;
    else changes.push([dayIndex, list]);
  }
  return { changes, pool };
}

// Move the stop at (fromDay, fromPos) to (toDay, toPos); toPos indexes the list after removal.
function relocate(model, state, fromDay, fromPos, toDay, toPos) {
  const placeIndex = listOf(state, fromDay)[fromPos];
  if (!allowedOnDay(model.places[placeIndex], toDay)) return null;
  if (fromDay === toDay) {
    const list = listOf(state, fromDay).slice();
    list.splice(fromPos, 1);
    if (toPos === fromPos || fromDay === POOL) return null;
    list.splice(toPos, 0, placeIndex);
    return finish(state, [[fromDay, list]]);
  }
  const from = listOf(state, fromDay).slice();
  from.splice(fromPos, 1);
  const to = listOf(state, toDay).slice();
  to.splice(toPos, 0, placeIndex);
  return finish(state, [
    [fromDay, from],
    [toDay, to],
  ]);
}

function swap(model, state, dayA, posA, dayB, posB) {
  const a = listOf(state, dayA)[posA];
  const b = listOf(state, dayB)[posB];
  if (!allowedOnDay(model.places[a], dayB) || !allowedOnDay(model.places[b], dayA)) return null;
  if (dayA === dayB) {
    if (dayA === POOL) return null;
    const list = state.days[dayA].slice();
    list[posA] = b;
    list[posB] = a;
    return finish(state, [[dayA, list]]);
  }
  const listA = listOf(state, dayA).slice();
  const listB = listOf(state, dayB).slice();
  listA[posA] = b;
  listB[posB] = a;
  return finish(state, [
    [dayA, listA],
    [dayB, listB],
  ]);
}

function twoOpt(state, dayIndex, i, j) {
  const list = state.days[dayIndex].slice();
  const segment = list.slice(i, j + 1).reverse();
  list.splice(i, segment.length, ...segment);
  return finish(state, [[dayIndex, list]]);
}

// Move a segment of `length` stops starting at `start` in fromDay to toPos of toDay (after removal).
function orOpt(model, state, fromDay, start, length, toDay, toPos, reversed) {
  const source = state.days[fromDay];
  let segment = source.slice(start, start + length);
  if (segment.some((placeIndex) => !allowedOnDay(model.places[placeIndex], toDay))) return null;
  if (reversed) segment = segment.reverse();
  const from = source.slice();
  from.splice(start, length);
  if (fromDay === toDay) {
    if (toPos === start && !reversed) return null;
    from.splice(toPos, 0, ...segment);
    return finish(state, [[fromDay, from]]);
  }
  const to = state.days[toDay].slice();
  to.splice(toPos, 0, ...segment);
  return finish(state, [
    [fromDay, from],
    [toDay, to],
  ]);
}

// Exchange two tails together so nearby stops can move without splitting either group.
function exchangeTails(model, state, dayA, cutA, dayB, cutB) {
  const a = state.days[dayA];
  const b = state.days[dayB];
  if (a.length - cutA === 1 && b.length - cutB === 1) return null; // Covered by swap.
  const tailA = a.slice(cutA);
  const tailB = b.slice(cutB);
  if (
    tailA.some((index) => !allowedOnDay(model.places[index], dayB)) ||
    tailB.some((index) => !allowedOnDay(model.places[index], dayA))
  ) return null;
  return finish(state, [
    [dayA, [...a.slice(0, cutA), ...tailB]],
    [dayB, [...b.slice(0, cutB), ...tailA]],
  ]);
}

function tryMove(evaluator, state, move, feasibleOnly) {
  if (!move) return null;
  const proposal = evaluator.propose(state, move.changes, move.pool);
  if (feasibleOnly && proposal.invalidDays > 0) return null;
  return proposal.total < state.total - EPSILON ? proposal : null;
}

function locations(state) {
  const result = [];
  state.days.forEach((list, dayIndex) => list.forEach((_, pos) => result.push([dayIndex, pos])));
  state.pool.forEach((_, pos) => result.push([POOL, pos]));
  return result;
}

function relocatePass(model, evaluator, state, feasibleOnly) {
  const dayCount = state.days.length;
  for (const [fromDay, fromPos] of locations(state)) {
    for (let toDay = POOL; toDay < dayCount; toDay += 1) {
      const size = listOf(state, toDay).length - (toDay === fromDay ? 1 : 0);
      const positions = toDay === POOL ? 1 : size + 1;
      for (let toPos = 0; toPos < positions; toPos += 1) {
        const target = toDay === POOL ? state.pool.length - (fromDay === POOL ? 1 : 0) : toPos;
        const move = relocate(model, state, fromDay, fromPos, toDay, target);
        const next = tryMove(evaluator, state, move, feasibleOnly);
        if (next) return next;
      }
    }
  }
  return null;
}

function swapPass(model, evaluator, state, feasibleOnly) {
  const all = locations(state);
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const [dayA, posA] = all[i];
      const [dayB, posB] = all[j];
      if (dayA === POOL && dayB === POOL) continue;
      const move = swap(model, state, dayA, posA, dayB, posB);
      const next = tryMove(evaluator, state, move, feasibleOnly);
      if (next) return next;
    }
  }
  return null;
}

function twoOptPass(model, evaluator, state, feasibleOnly) {
  for (let dayIndex = 0; dayIndex < state.days.length; dayIndex += 1) {
    const size = state.days[dayIndex].length;
    for (let i = 0; i < size - 1; i += 1) {
      for (let j = i + 1; j < size; j += 1) {
        const next = tryMove(evaluator, state, twoOpt(state, dayIndex, i, j), feasibleOnly);
        if (next) return next;
      }
    }
  }
  return null;
}

function orOptPass(model, evaluator, state, feasibleOnly) {
  const dayCount = state.days.length;
  for (let fromDay = 0; fromDay < dayCount; fromDay += 1) {
    for (let length = 2; length <= 3; length += 1) {
      for (let start = 0; start + length <= state.days[fromDay].length; start += 1) {
        for (let toDay = 0; toDay < dayCount; toDay += 1) {
          const size = state.days[toDay].length - (toDay === fromDay ? length : 0);
          for (let toPos = 0; toPos <= size; toPos += 1) {
            for (const reversed of [false, true]) {
              const move = orOpt(model, state, fromDay, start, length, toDay, toPos, reversed);
              const next = tryMove(evaluator, state, move, feasibleOnly);
              if (next) return next;
            }
          }
        }
      }
    }
  }
  return null;
}

function exchangeTailsPass(model, evaluator, state, feasibleOnly) {
  for (let dayA = 0; dayA < state.days.length - 1; dayA += 1) {
    for (let dayB = dayA + 1; dayB < state.days.length; dayB += 1) {
      for (let cutA = 0; cutA < state.days[dayA].length; cutA += 1) {
        for (let cutB = 0; cutB < state.days[dayB].length; cutB += 1) {
          const move = exchangeTails(model, state, dayA, cutA, dayB, cutB);
          const next = tryMove(evaluator, state, move, feasibleOnly);
          if (next) return next;
        }
      }
    }
  }
  return null;
}

const neighbourhoods = [relocatePass, swapPass, twoOptPass, orOptPass, exchangeTailsPass];

export function descend(model, evaluator, state, feasibleOnly = false) {
  for (let pass = 0; pass < DESCENT_MAX_PASSES; pass += 1) {
    const before = state;
    for (const search of neighbourhoods) {
      state = search(model, evaluator, state, feasibleOnly) ?? state;
    }
    if (state === before) break;
  }
  return state;
}

function randomLocation(model, state, random) {
  let rank = random.int(model.places.length);
  for (let dayIndex = 0; dayIndex < state.days.length; dayIndex += 1) {
    const size = state.days[dayIndex].length;
    if (rank < size) return [dayIndex, rank];
    rank -= size;
  }
  return [POOL, rank];
}

function randomMove(model, state, random) {
  const dayCount = state.days.length;
  const kind = random.int(dayCount > 1 ? 5 : 4);
  if (kind === 0 || kind === 1) {
    const [fromDay, fromPos] = randomLocation(model, state, random);
    if (kind === 0) {
      const toDay = random.int(dayCount + 1) - 1;
      if (toDay === POOL) {
        return fromDay === POOL
          ? null
          : relocate(model, state, fromDay, fromPos, POOL, state.pool.length);
      }
      const size = state.days[toDay].length - (toDay === fromDay ? 1 : 0);
      return relocate(model, state, fromDay, fromPos, toDay, random.int(size + 1));
    }
    const [dayB, posB] = randomLocation(model, state, random);
    if ((fromDay === dayB && fromPos === posB) || (fromDay === POOL && dayB === POOL)) return null;
    return swap(model, state, fromDay, fromPos, dayB, posB);
  }
  const dayIndex = random.int(dayCount);
  const size = state.days[dayIndex].length;
  if (kind === 2) {
    if (size < 2) return null;
    const i = random.int(size - 1);
    const j = i + 1 + random.int(size - i - 1);
    return twoOpt(state, dayIndex, i, j);
  }
  if (kind === 4) {
    const otherDay = random.int(dayCount);
    const otherSize = state.days[otherDay].length;
    if (otherDay === dayIndex || size === 0 || otherSize === 0) return null;
    return exchangeTails(model, state, dayIndex, random.int(size), otherDay, random.int(otherSize));
  }
  const length = 2 + random.int(2);
  if (size < length) return null;
  const start = random.int(size - length + 1);
  const toDay = random.int(dayCount);
  const toSize = state.days[toDay].length - (toDay === dayIndex ? length : 0);
  return orOpt(
    model,
    state,
    dayIndex,
    start,
    length,
    toDay,
    random.int(toSize + 1),
    random.int(2) === 1,
  );
}

export function anneal(model, evaluator, state, random) {
  const iterations = Math.min(
    ANNEAL_MAX_ITERATIONS,
    ANNEAL_ITERATIONS_PER_STOP * model.places.length,
  );
  let best = state;
  const ratio = ANNEAL_END_TEMPERATURE / ANNEAL_START_TEMPERATURE;
  for (let step = 0; step < iterations; step += 1) {
    const temperature = ANNEAL_START_TEMPERATURE * ratio ** (step / iterations);
    const move = randomMove(model, state, random);
    if (!move) continue;
    const proposal = evaluator.propose(state, move.changes, move.pool);
    const delta = proposal.total - state.total;
    if (delta < 0 || random.next() < Math.exp(-delta / temperature)) {
      state = proposal;
      if (state.total < best.total - EPSILON) best = state;
    }
  }
  return best;
}

// Dropping visits retains the relative order of all visits that remain.
export function removeInfeasibleVisits(model, evaluator, state) {
  while (state.invalidDays > 0) {
    let best = null;
    state.days.forEach((order, dayIndex) => {
      order.forEach((_, position) => {
        const move = relocate(model, state, dayIndex, position, POOL, state.pool.length);
        const next = evaluator.propose(state, move.changes, move.pool);
        if (
          best === null ||
          next.invalidDays < best.invalidDays ||
          (next.invalidDays === best.invalidDays && next.total < best.total)
        ) {
          best = next;
        }
      });
    });
    state = best;
  }
  return state;
}

export function repairFeasibility(model, evaluator, state) {
  if (state.invalidDays === 0) return state;
  return descend(model, evaluator, removeInfeasibleVisits(model, evaluator, state), true);
}
