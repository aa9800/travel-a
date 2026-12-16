/// <reference lib="es2021.intl" />

import type { PlannerStop } from "@travel/shared";
import type { Language, TranslateParams } from "@/i18n/LanguageProvider";
import { getVisitStops } from "./plannerTimeline.ts";
import type { PlannerBriefingNote, PlannerRouteSegment, PlannerUnscheduled, TripLocationPoint } from "@/lib/tripsApi";
import { en } from "../i18n/en.ts";
import { ko, type MessageKey } from "../i18n/ko.ts";
import { formatDuration } from "./duration.ts";

export type RouteBriefing = {
  stopCount: number;
  /** The selected day's travel, from its route segments (or the stops when there are none). */
  travel: { distanceKm: number; minutes: number } | null;
  /** Longest leg by travel time; only when there are at least two legs to compare. */
  longestLeg: { label: string; distanceKm: number; minutes: number } | null;
  start: { name: string; kind: StartKind } | null;
  /** The carried lodging the scheduler walked a middle day back to; its own lodging is already the last stop. */
  end: { name: string } | null;
};

type RouteBriefingInput = {
  stops: PlannerStop[];
  routeSegments: PlannerRouteSegment[];
  startPoint: TripLocationPoint | null;
  startKind: StartKind;
  endPoint?: TripLocationPoint | null;
  /** Stops the scheduler could not place; they are not visits. */
  unscheduledIds?: readonly string[];
};

/** One decimal place: the briefing's single rule for showing a distance in km. */
export const formatBriefingKm = (km: number) => km.toFixed(1);

const toNumber = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
/** Where a day starts: the trip's start point, the previous night's lodging, or the previous day's last stop. */
export type StartKind = "start" | "lodging" | "carryOver";

export function getStartKind(dayNumber: number, startPoint: TripLocationPoint | null): StartKind {
  return dayNumber > 1 && startPoint?.kind ? startPoint.kind : "start";
}

const MONDAY_UTC = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;

/** Facts about one day's route, computed only from data the planner already has. */
export function buildRouteBriefing({
  stops,
  routeSegments,
  startPoint,
  startKind,
  endPoint = null,
  unscheduledIds = [],
}: RouteBriefingInput): RouteBriefing {
  const visits = getVisitStops(stops, unscheduledIds);
  const legs = routeSegments.length > 0
    ? routeSegments.map((segment) => ({
        distanceKm: toNumber(segment.distanceKm),
        minutes: toNumber(segment.travelMinutes),
      }))
    : visits.map((stop) => ({
        distanceKm: toNumber(stop.distanceKm),
        minutes: toNumber(stop.travelMinutes),
      }));
  const distanceKm = legs.reduce((sum, leg) => sum + leg.distanceKm, 0);
  const minutes = legs.reduce((sum, leg) => sum + leg.minutes, 0);

  let longestLeg: RouteBriefing["longestLeg"] = null;
  if (routeSegments.length >= 2) {
    const longest = routeSegments.reduce((best, segment) =>
      toNumber(segment.travelMinutes) > toNumber(best.travelMinutes) ? segment : best,
    );
    if (toNumber(longest.travelMinutes) > 0 && longest.label) {
      longestLeg = {
        label: longest.label,
        distanceKm: toNumber(longest.distanceKm),
        minutes: toNumber(longest.travelMinutes),
      };
    }
  }

  return {
    stopCount: visits.length,
    travel: distanceKm > 0 || minutes > 0 ? { distanceKm, minutes } : null,
    longestLeg,
    // Start and end frame the day's visits, so a day without visits names neither.
    start: startPoint?.name && visits.length > 0 ? { name: startPoint.name, kind: startKind } : null,
    end: endPoint?.name && visits.length > 0 ? { name: endPoint.name } : null,
  };
}

/** The trip-wide unscheduled list, cut down to the stops shown for the selected day. */
export function narrowUnscheduledToStops(
  unscheduled: PlannerUnscheduled | null | undefined,
  stops: readonly PlannerStop[],
): PlannerUnscheduled | null {
  if (!unscheduled) return null;
  const dayIds = new Set(stops.map(({ id }) => id));
  const keep = unscheduled.stopIds.map((id) => dayIds.has(id));
  if (!keep.includes(true)) return null;
  const named = unscheduled.stopNames?.length === unscheduled.stopIds.length;
  return {
    ...unscheduled,
    stopIds: unscheduled.stopIds.filter((_, index) => keep[index]),
    stopNames: named ? unscheduled.stopNames?.filter((_, index) => keep[index]) : undefined,
  };
}

/** The walking total repeats the travel line on an all-walking day, so it is shown only when it differs. */
export function dropRepeatedWalkNotes(
  notes: readonly PlannerBriefingNote[],
  travel: RouteBriefing["travel"],
): readonly PlannerBriefingNote[] {
  if (!travel) return notes;
  const travelKm = formatBriefingKm(travel.distanceKm);
  return notes.filter((note) => !(note.noteKind === "walk" && note.details && formatBriefingKm(note.details.km) === travelKm));
}

export type BriefingLineContent = { key: MessageKey; params: TranslateParams } | { text: string };

export function buildServerBriefingLines(
  notes: readonly PlannerBriefingNote[],
  unscheduled: PlannerUnscheduled | null | undefined,
  lang: Language,
): BriefingLineContent[] {
  const dictionary = lang === "ko" ? ko : en;
  const list = new Intl.ListFormat(lang);
  const weekday = new Intl.DateTimeFormat(lang, { weekday: "long", timeZone: "UTC" });
  const lines = notes.map((note): BriefingLineContent => {
    const { details, noteKind, message } = note;
    if (!details) return { text: message };

    switch (noteKind) {
      case "meal":
        return {
          key: "planner.briefing.meal",
          params: {
            name: details.placeName,
            time: details.time,
            meal: dictionary[`planner.briefing.${details.meal}`],
          },
        };
      case "meal_missing":
        return { key: "planner.briefing.mealMissing", params: { count: details.count } };
      case "wait": {
        const { placeName: name, time, minutes, reason } = details;
        const params = { name, time, duration: formatDuration(minutes, lang) };
        if (reason === "opening") return { key: "planner.briefing.waitOpening", params };
        if (reason === "reservation") return { key: "planner.briefing.waitReservation", params };
        return {
          key: "planner.briefing.waitMeal",
          params: { ...params, meal: dictionary[`planner.briefing.${reason}`].toLowerCase() },
        };
      }
      case "closed_day":
        return {
          key: "planner.briefing.closedDay",
          params: {
            name: details.placeName,
            day: note.day,
            weekdays: list.format(details.closedWeekdays.map((day) => weekday.format(MONDAY_UTC + day * DAY_MS))),
          },
        };
      case "walk":
        return { key: "planner.briefing.walk", params: { km: formatBriefingKm(details.km) } };
      case "overtime":
        return {
          key: "planner.briefing.overtime",
          params: { time: details.endTime, duration: formatDuration(details.minutes, lang) },
        };
      case "walk_over":
        return {
          key: details.suggestTransit ? "planner.briefing.walkOverTransit" : "planner.briefing.walkOver",
          params: { km: formatBriefingKm(details.km), cap: formatBriefingKm(details.capKm) },
        };
      case "fixed_time_ignored":
        return { key: "planner.briefing.fixedTimeIgnored", params: { name: details.placeName, time: details.time } };
      default:
        return { text: message };
    }
  });

  if (unscheduled?.stopIds.length) {
    lines.push(unscheduled.stopNames?.length === unscheduled.stopIds.length
      ? { key: "planner.briefing.unscheduled", params: { names: list.format(unscheduled.stopNames) } }
      : { key: "planner.briefing.unscheduledCount", params: { count: unscheduled.stopIds.length } });
  }

  return lines;
}
