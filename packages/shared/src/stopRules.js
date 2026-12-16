// Stop rules shared by the API (plain Node, snake_case rows), the scheduler and the web app.
// Plain JS on purpose: the API runs without a TS loader. Types live in stopRules.d.ts.

export const LODGING_CATEGORY_KEY = "lodging";

export function isLodgingCategoryKey(categoryKey) {
  return categoryKey === LODGING_CATEGORY_KEY;
}

// A stop's day is fixed when it is a lodging, pinned to a day, or has a reserved time.
// dayLocked and timeLocked are the 0 | 1 flags.
export function isDayFixed(categoryKey, dayLocked, timeLocked) {
  return isLodgingCategoryKey(categoryKey) || dayLocked === 1 || timeLocked === 1;
}
