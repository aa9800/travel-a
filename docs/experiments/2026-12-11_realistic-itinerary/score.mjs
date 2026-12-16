// Traveller's scorecard (design: ../2026-12-11_realistic-itinerary_design.md). Pure; no DB, no network.
// trip = { days: [{ weekday 0=Mon..6=Sun }], start: {id,lat,lng}|null, mode, stops: [{ id, categoryKey,
//          stay, hoursKnown, hours: [{weekday, open, close}], mealFit: [] }] }
// orders = [[stopId, ...], ...] per day; unscheduled = [stopId]
// leg(fromId, toId) -> { minutes, walkKm }

export const DAY_START = 600, DAY_END = 1260, WAIT_MAX = 60;
export const LUNCH = [690, 810], DINNER = [1050, 1170], MEAL_MIN_STAY = 30;
export const WALK_CAP = { walk: 8.0, transit: 5.0, car: 5.0 };
export const OVERTIME_DAY_FLAG = 30;
export const MEAL_WAIT_MAX = 90; // a meal-fit place reached up to 90 min before its window start waits for it

const fits = (s, meal) => (s.mealFit ?? []).includes(meal);
const mealFitFor = (s, meal) => fits(s, meal) || (!(s.mealFit ?? []).length && s.categoryKey === "restaurant");

// Intervals that apply on a given weekday, incl. the previous weekday's past-midnight part (shifted by -1440).
function intervalsFor(stop, weekday) {
  const prev = (weekday + 6) % 7;
  return [
    ...stop.hours.filter((h) => h.weekday === weekday).map((h) => [h.open, h.close]),
    ...stop.hours.filter((h) => h.weekday === prev && h.close > 1440).map((h) => [h.open - 1440, h.close - 1440]),
  ];
}
export function isClosedVisit(stop, weekday, start, end) {
  if (!stop.hoursKnown) return false;
  const d = start >= 1440 ? 1 : 0; // visit starting past midnight belongs to the next weekday
  const iv = intervalsFor(stop, (weekday + d) % 7);
  return !iv.some(([o, c]) => o <= start - d * 1440 && end - d * 1440 <= c);
}
function waitUntilOpen(stop, weekday, t) {
  if (!stop.hoursKnown) return t;
  const iv = intervalsFor(stop, weekday);
  if (iv.some(([o, c]) => o <= t && t < c)) return t;
  const next = iv.map(([o]) => o).filter((o) => o > t && o - t <= WAIT_MAX).sort((a, b) => a - b)[0];
  return next ?? t;
}

// Kuhn matching; left = slots, right candidates by predicate.
function maxMatching(slots, rights, ok) {
  const owner = new Map();
  const tryK = (i, seen) => { for (let j = 0; j < rights.length; j++) { if (seen.has(j) || !ok(slots[i], rights[j])) continue; seen.add(j);
    if (!owner.has(j) || tryK(owner.get(j), seen)) { owner.set(j, i); return true; } } return false; };
  let n = 0; for (let i = 0; i < slots.length; i++) if (tryK(i, new Set())) n++; return n;
}

export function mealOpportunities(trip) {
  const slots = trip.days.flatMap((_, d) => [{ d, meal: "lunch" }, { d, meal: "dinner" }]);
  return maxMatching(slots, trip.stops, (sl, s) => mealFitFor(s, sl.meal));
}

export function replay(trip, orders, leg) {
  const byId = new Map(trip.stops.map((s) => [s.id, s]));
  let anchor = trip.start ? trip.start.id : null; const days = [];
  orders.forEach((ids, d) => {
    const wd = trip.days[d].weekday; let t = DAY_START, prev = d === 0 ? (trip.start ? trip.start.id : null) : anchor;
    const visits = []; let walkKm = 0, travel = 0;
    for (const id of ids) { const s = byId.get(id);
      if (prev !== null) { const l = leg(prev, id); t += l.minutes; travel += l.minutes; walkKm += l.walkKm; }
      let start = t;
      for (const [meal, w] of [["lunch", LUNCH], ["dinner", DINNER]])
        if (mealFitFor(s, meal) && start < w[0] && w[0] - start <= MEAL_WAIT_MAX) { start = w[0]; break; }
      start = waitUntilOpen(s, wd, start); const end = start + s.stay;
      visits.push({ id, start, end, closed: isClosedVisit(s, wd, start, end) }); t = end; prev = id; }
    if (ids.length) anchor = ids[ids.length - 1];
    days.push({ weekday: wd, visits, walkKm, travel, lastDepart: ids.length ? t : null });
  });
  return days;
}

export function scoreTrip(trip, orders, unscheduled, leg) {
  const byId = new Map(trip.stops.map((s) => [s.id, s]));
  const seen = [...orders.flat(), ...unscheduled];
  const valid = seen.length === trip.stops.length && new Set(seen).size === seen.length && seen.every((id) => byId.has(id));
  if (!valid) return { valid: false };
  const days = replay(trip, orders, leg);
  const visits = days.flatMap((day, d) => day.visits.map((v) => ({ ...v, d, stop: byId.get(v.id) })));
  const slots = days.flatMap((_, d) => [{ d, meal: "lunch", w: LUNCH }, { d, meal: "dinner", w: DINNER }]);
  const hits = maxMatching(slots, visits, (sl, v) => v.d === sl.d && mealFitFor(v.stop, sl.meal) && !v.closed &&
    v.start >= sl.w[0] && v.start <= sl.w[1] && v.end - v.start >= MEAL_MIN_STAY);
  const opp = mealOpportunities(trip);
  const cap = WALK_CAP[trip.mode];
  const over = days.map((x) => (x.lastDepart === null ? 0 : Math.max(0, x.lastDepart - DAY_END)));
  let foodRow = 0; for (const day of days) for (let i = 1; i < day.visits.length; i++)
    if (byId.get(day.visits[i].id).categoryKey === "restaurant" && byId.get(day.visits[i - 1].id).categoryKey === "restaurant") foodRow++;
  return {
    valid: true,
    knownVisits: visits.filter((v) => v.stop.hoursKnown).length,
    m1Closed: visits.filter((v) => v.closed).length,
    m2Hits: hits, m2Opp: opp, m2Rate: opp ? hits / opp : null,
    m3Travel: days.reduce((a, x) => a + x.travel, 0),
    m4WalkOverDays: days.filter((x) => x.walkKm > cap + 1e-9).length,
    m5Overtime: over.reduce((a, b) => a + b, 0), m5BadDays: over.filter((o) => o > OVERTIME_DAY_FLAG).length,
    m6Dropped: unscheduled.length, m7FoodInRow: foodRow,
    walkKmByDay: days.map((x) => x.walkKm),
  };
}
