import type { PlannerStop } from "@travel/shared";
import { isDayFixed } from "@travel/shared/stopRules";

type StopDaySelection = Pick<PlannerStop, "categoryKey" | "dayNumber" | "dayLocked" | "timeLocked">;

export function isStopDayFixed(stop: StopDaySelection) {
  return isDayFixed(stop.categoryKey, stop.dayLocked, stop.timeLocked);
}

export function selectStopDay(dayNumber: number | null): Pick<PlannerStop, "dayNumber" | "dayLocked"> {
  return {
    dayNumber: dayNumber ?? undefined,
    dayLocked: dayNumber === null ? 0 : 1,
  };
}

export function getStopDisplayDay(stop: StopDaySelection, days: number) {
  if (isStopDayFixed(stop)) return stop.dayNumber ?? 1;
  return stop.dayNumber !== undefined && stop.dayNumber <= days ? stop.dayNumber : undefined;
}

export function toStopDayPayload(stop: StopDaySelection, days: number) {
  return {
    dayNumber: getStopDisplayDay(stop, days) ?? 1,
    dayLocked: stop.dayLocked ?? 0,
  };
}
