import type { PlannerStop } from "@travel/shared";
import { getStopDisplayDay, isStopDayFixed } from "./stopDaySelection.ts";
import { getReservationTime, type StopTimeLock } from "./stopTimeLock.ts";

type PinStop = Pick<PlannerStop, "categoryKey" | "dayNumber" | "dayLocked" | "time"> & StopTimeLock;

export type StopPin = { kind: "time"; day: number; time: string } | { kind: "day"; day: number };

/** What a stop row shows as its pin badge: a reservation time, a fixed day, or nothing. */
export function getStopPin(stop: PinStop): StopPin | null {
  if (!isStopDayFixed(stop)) return null;
  const day = getStopDisplayDay(stop, Number.POSITIVE_INFINITY) ?? 1;
  const time = getReservationTime(stop);
  return time ? { kind: "time", day, time } : { kind: "day", day };
}

const pad = (value: number) => String(value).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, hour) => pad(hour));
const MINUTES = Array.from({ length: 12 }, (_, step) => pad(step * 5));

export function splitTime(time: string | null) {
  const [hour = "", minute = ""] = time ? time.split(":") : [];
  return { hour, minute };
}

export function joinTime(hour: string, minute: string) {
  return `${hour}:${minute}`;
}

/** 24-hour picker options in 5-minute steps; an off-step current minute stays selectable. */
export function getTimeOptions(time: string | null) {
  const { minute } = splitTime(time);
  const minutes = minute && !MINUTES.includes(minute) ? [...MINUTES, minute].sort() : MINUTES;
  return { hours: HOURS, minutes };
}
