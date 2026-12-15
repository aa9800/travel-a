import type { PlannerStop } from "@travel/shared";
import { selectStopDay } from "./stopDaySelection.ts";

/** The API's `timeLocked` flag; kept here until the shared PlannerStop type carries it. */
export type StopTimeLock = { timeLocked?: 0 | 1 };

type TimeLockStop = Pick<PlannerStop, "time" | "dayNumber"> & StopTimeLock;

const DEFAULT_RESERVATION_TIME = "10:00";
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The reserved "HH:MM" of a time-locked stop, or null. */
export function getReservationTime(stop: Pick<PlannerStop, "time"> & StopTimeLock) {
  return stop.timeLocked === 1 && HHMM.test(stop.time) ? stop.time : null;
}

/** Locking pins the stop's current time (and its day); unlocking leaves the day pin as it is. */
export function selectStopTimeLock(stop: TimeLockStop, locked: boolean) {
  if (!locked) return { timeLocked: 0 as const };
  return {
    timeLocked: 1 as const,
    dayLocked: 1 as const,
    dayNumber: stop.dayNumber ?? 1,
    time: HHMM.test(stop.time) ? stop.time : DEFAULT_RESERVATION_TIME,
  };
}

/** A day chip choice; [auto] also releases the time lock, since a reservation needs a fixed day. */
export function selectStopDayKeepingTime(dayNumber: number | null) {
  return { ...selectStopDay(dayNumber), ...(dayNumber === null ? { timeLocked: 0 as const } : {}) };
}

export function toStopTimePayload(stop: StopTimeLock) {
  return { timeLocked: stop.timeLocked ?? 0 };
}
