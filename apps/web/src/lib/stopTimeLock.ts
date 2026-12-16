import type { PlannerStop } from "@travel/shared";
import { effectiveTimeLock } from "@travel/shared/stopRules";
import { selectStopDay } from "./stopDaySelection.ts";

/** The API's `timeLocked` flag, as carried by the shared PlannerStop type. */
export type StopTimeLock = Pick<PlannerStop, "timeLocked">;

type TimeLockStop = Pick<PlannerStop, "time" | "dayNumber"> & StopTimeLock;

const DEFAULT_RESERVATION_TIME = "10:00";
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** True for a valid "HH:MM" clock time (00:00-23:59), the only form a time input accepts. */
export const isClockTime = (value: unknown): value is string => typeof value === "string" && HHMM.test(value);

/** A stop as far as its time lock goes; a lodging's flag never applies (shared stopRules). */
type LockedStop = StopTimeLock & { categoryKey?: unknown };

/** The time lock that applies: a lodging left time-locked by the form counts as unlocked. */
export function appliedTimeLock(stop: LockedStop) {
  return effectiveTimeLock(stop.categoryKey, stop.timeLocked);
}

/** The time a setup stop shows and saves: its own only in manual mode with an applied lock. */
export function resolveManualStopTime(
  stop: LockedStop & { visitTimeMode?: "auto" | "manual"; time: string },
  fallback: string,
) {
  return stop.visitTimeMode === "manual" && appliedTimeLock(stop) === 1 ? stop.time : fallback;
}

/** The reserved "HH:MM" of a time-locked stop, or null. */
export function getReservationTime(stop: Pick<PlannerStop, "time"> & LockedStop) {
  return appliedTimeLock(stop) === 1 && HHMM.test(stop.time) ? stop.time : null;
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

export function toStopTimePayload(stop: LockedStop) {
  return { timeLocked: appliedTimeLock(stop) };
}
