import type { PlannerStop } from "@travel/shared";
import { getStopOrderInDay } from "./setupStopGroups.ts";
import { getStopDisplayDay } from "./stopDaySelection.ts";
import { appliedTimeLock, getReservationTime, selectStopDayKeepingTime, selectStopTimeLock, type StopTimeLock } from "./stopTimeLock.ts";

type VisitTimeMode = "auto" | "manual";
type ScheduleChange = Partial<Pick<PlannerStop, "dayNumber" | "dayLocked" | "time">> & StopTimeLock & {
  visitTimeMode?: VisitTimeMode;
};
type ScheduleStop = Pick<PlannerStop, "id" | "categoryKey" | "dayNumber" | "dayLocked" | "stopOrder" | "time"> & StopTimeLock;

/** A time lock means a manual visit time; releasing it goes back to automatic placement. */
function withVisitTimeMode<Change extends StopTimeLock>(change: Change) {
  if (change.timeLocked === undefined) return change;
  return { ...change, visitTimeMode: (change.timeLocked === 1 ? "manual" : "auto") as VisitTimeMode };
}

/** A day choice from the form or a stop row; [auto] also releases the time lock and manual time. */
export function stopDayChange(dayNumber: number | null): ScheduleChange {
  return withVisitTimeMode(selectStopDayKeepingTime(dayNumber));
}

/** Turning the reservation time lock on or off, from the form or a stop row. */
export function stopTimeLockChange(stop: Pick<PlannerStop, "time" | "dayNumber">, locked: boolean): ScheduleChange {
  return withVisitTimeMode(selectStopTimeLock(stop, locked));
}

/** Applies a schedule change to one stop; moving it to another day puts it last there and re-requests travel. */
export function applyStopSchedule<Stop extends ScheduleStop>(
  stops: readonly Stop[],
  id: string,
  change: ScheduleChange,
  days: number,
): Stop[] {
  return stops.map((stop) => {
    if (stop.id !== id) return stop;
    const next = { ...stop, ...change };
    if (getStopDisplayDay(next, days) === getStopDisplayDay(stop, days)) return next;
    return { ...next, stopOrder: getStopOrderInDay(stops, next, days, id), travelPending: true };
  });
}

/** The first time-locked stop whose reserved time is missing or not HH:MM. */
export function findStopMissingReservationTime<Stop extends Pick<PlannerStop, "time"> & StopTimeLock & { categoryKey?: unknown }>(stops: readonly Stop[]) {
  return stops.find((stop) => appliedTimeLock(stop) === 1 && getReservationTime(stop) === null);
}
