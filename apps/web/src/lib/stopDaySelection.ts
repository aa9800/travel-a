import type { PlannerStop } from "@travel/shared";
import type { StopTimeLock } from "./stopTimeLock.ts";

type StopDaySelection = Pick<PlannerStop, "categoryKey" | "dayNumber" | "dayLocked"> & StopTimeLock;

export function isStopDayFixed(stop: StopDaySelection) {
  return stop.categoryKey === "lodging" || stop.dayLocked === 1 || stop.timeLocked === 1;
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
