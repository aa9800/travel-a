import { DAY_END, DINNER, LUNCH, MEAL_MIN_STAY, OVERTIME_DAY_FLAG, isClosedVisit } from "./score.mjs";

function minute(stored) {
  const m = /^(-?)(\d{2,3}):([0-5]\d):([0-5]\d)(?:\.(\d+))?$/.exec(stored);
  if (!m) throw new Error(`Invalid stored TIME: ${stored}`);
  return (m[1] ? -1 : 1) * (+m[2] * 60 + +m[3] + Number(m[4] + "." + (m[5] ?? "0")) / 60);
}

// The two meal windows are disjoint, and a valid stop occurs once, so each
// stored-schedule slot can be counted independently with the same fit rule as scoreTrip.
export function scoreStored(trip, days, replay) {
  const byId = new Map(trip.stops.map((stop) => [stop.id, stop]));
  const score = { ...replay, m1Closed: 0, m2Hits: 0, m3Travel: 0, m5Overtime: 0, m5BadDays: 0 };
  for (const [d, day] of days.entries()) {
    const visits = day.map((row) => {
      const stop = byId.get(row.id);
      const start = minute(row.arrival), end = minute(row.leaveTime);
      score.m3Travel += Number(row.travel);
      return { stop, start, end, closed: isClosedVisit(stop, trip.days[d].weekday, start, end) };
    });
    score.m1Closed += visits.filter((v) => v.closed).length;
    for (const [meal, [open, close]] of [["lunch", LUNCH], ["dinner", DINNER]]) {
      if (visits.some(({ stop, start, end, closed }) => !closed && start >= open && start <= close &&
        end - start >= MEAL_MIN_STAY && stop.mealFit.includes(meal))) score.m2Hits++;
    }
    const overtime = Math.max(0, (visits.at(-1)?.end ?? DAY_END) - DAY_END);
    score.m5Overtime += overtime;
    score.m5BadDays += Number(overtime > OVERTIME_DAY_FLAG);
  }
  score.m2Rate = score.m2Opp ? score.m2Hits / score.m2Opp : null;
  return score;
}
