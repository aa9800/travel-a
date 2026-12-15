// Objective weights and scheduling defaults. Lower total cost is better.
// Units: per minute, per km or per occurrence as named.

// Travel and the meal weights (meal fit, spacing and meal breaks) were doubled together (2026-12-15): meals keep their trade-off
// against travel, while waiting, overtime and day balance weigh less against travel. On dev seed
// 7100 travel went from 1.058x to 1.021x the old optimizer (median; p90 1.375x -> 1.289x).
export const W_TRAVEL_PER_MINUTE = 2;
// A visit that cannot start and finish inside opening hours. Effectively forbidden.
export const W_CLOSED_VISIT = 100000;
// Matching a restaurant can fill a slot and remove an off-time visit. Cap their
// combined reward at 30 travel minutes before any other itinerary changes.
export const W_MEAL_MISS = 20;
export const W_MEAL_OFF_TIME = 40;
// An hour from the preferred time within a valid meal window costs six minutes.
export const W_MEAL_DEVIATION_PER_MINUTE = 0.2;
// Give a modest preference to breaking up restaurant visits and spacing meals.
export const W_CONSECUTIVE_MEAL = 56;
export const W_MEAL_TOO_SOON = 40;
// Cafe timing is a secondary preference. An hour from its target costs three minutes.
export const W_CAFE_AFTER_MEAL = 8;
export const W_CAFE_DEVIATION_PER_MINUTE = 0.05;
// Per km walked above prefs.maxWalkKmPerDay on a day. The cap is soft: ten km over costs as
// much as leaving a stop out, so a stop is kept and the briefing suggests transit instead.
export const W_WALK_OVER_PER_KM = 250;
// Per minute the last departure is past day.endMinute, up to OVERTIME_SOFT_LIMIT_MINUTES.
export const W_OVERTIME_PER_MINUTE = 20;
// Per minute past day.endMinute beyond OVERTIME_SOFT_LIMIT_MINUTES. Running up to
// OVERTIME_HARD_LIMIT_MINUTES late costs less than leaving one stop out (W_UNSCHEDULED).
export const W_OVERTIME_EXCESS_PER_MINUTE = 30;
// Waiting for a nearby place costs less than spending that time in transit.
export const W_WAIT_PER_MINUTE = 0.2;
// A meal break between visits can be spent at leisure once the day is under way.
export const W_MEAL_BREAK_PER_MINUTE = 0.15;
// Prefer a meal reached within the usual wait cap. A longer free period still
// makes sense on a sparse day, so charge a fixed cost for going beyond the cap.
export const W_EXTENDED_MEAL_BREAK = 36;
// A long wait at the first stop costs more than other waits.
export const W_FIRST_WAIT_EXCESS_PER_MINUTE = 0.75;
// A daytime bar visit can justify a short detour to reach it after 17:00.
export const W_BAR_BEFORE_EVENING = 30;
// Moving one stop from a 7-stop day to a 3-stop day saves 30 travel minutes.
export const W_DAY_IMBALANCE = 5;
// Per stop left out of the schedule.
export const W_UNSCHEDULED = 2500;

export const OVERTIME_SOFT_LIMIT_MINUTES = 30;
// A day may not end later than this past day.endMinute; beyond it a stop is left out.
export const OVERTIME_HARD_LIMIT_MINUTES = 90;
export const FIRST_WAIT_GRACE_MINUTES = 30;
export const MIN_MINUTES_AFTER_LUNCH = 240;
// Tolerance for floating-point noise when adding fractional walking distances.
export const WALK_LIMIT_EPSILON_KM = 1e-9;
// Default meal windows and the radius used for preferences outside them.
export const LUNCH_WINDOW = Object.freeze({ start: 11 * 60 + 30, end: 13 * 60 + 30 });
export const DINNER_WINDOW = Object.freeze({ start: 17 * 60 + 30, end: 19 * 60 + 30 });
export const CUSTOM_MEAL_WINDOW_MINUTES = 75;
// Minimum minutes a meal slot must overlap the day window to be active.
export const MEAL_SLOT_MIN_OVERLAP_MINUTES = 45;
// Breakfast-fit places visited before this minute are not "off-time".
export const BREAKFAST_LATEST_MINUTE = 630;

// Known-hours places: arriving at most this many minutes before opening means waiting to enter;
// earlier arrival is treated as a closed visit (matches the evaluation replay rule).
export const MAX_WAIT_FOR_OPENING_MINUTES = 60;
export const MAX_WAIT_FOR_MEAL_MINUTES = 90;
export const MEAL_WAIT_WINDOW_LEAD_MINUTES = 30;
export const BAR_EVENING_START_MINUTE = 17 * 60;

export const DEFAULT_STAY_MINUTES = 60;
export const DEFAULT_PREFS = Object.freeze({
  lunchMinute: 720,
  dinnerMinute: 1110,
  seed: 1,
});
export const DEFAULT_MAX_WALK_KM = Object.freeze({ walk: 8, transit: 5, car: 5 });

// Search budget (iteration counts, never wall-clock, so results stay deterministic).
export const ANNEAL_ITERATIONS_PER_STOP = 600;
export const ANNEAL_MAX_ITERATIONS = 30000;
export const ANNEAL_START_TEMPERATURE = 60;
export const ANNEAL_END_TEMPERATURE = 0.5;
export const DESCENT_MAX_PASSES = 30;
