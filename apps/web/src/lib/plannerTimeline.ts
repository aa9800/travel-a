import type { PlannerStop } from "@travel/shared";
import type { MealSlot, PlannerBriefingNote, PlannerRouteSegment } from "@/lib/tripsApi";

export type TimelineFreeTime = { minutes: number; meal?: MealSlot | "meal" };

function parseTimeToMinutes(time: string) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

function getMealWait(
  wait: Extract<PlannerBriefingNote, { noteKind: "wait" }> | undefined,
  notes: readonly PlannerBriefingNote[],
): TimelineFreeTime["meal"] {
  if (wait?.details) {
    const { reason } = wait.details;
    return reason === "opening" || reason === "reservation" ? undefined : reason;
  }
  // Older analyses stored the wait reason and meal label only in the Korean messages.
  if (!wait || !/ 식사 시간\(\d{2}:\d{2}\)까지 \d+분 대기$/.test(wait.message)) return;
  const meal = notes.find((note) => note.noteKind === "meal" && note.stopId === wait.stopId);
  if (meal?.noteKind === "meal" && meal.details) return meal.details.meal;
  const label = /^\d+일차 (점심|저녁):/.exec(meal?.message ?? "")?.[1];
  return label === "저녁" ? "dinner" : label === "점심" ? "lunch" : "meal";
}

/** A stop edited in setup has no calculated travel until the trip is optimized. */
export type TimelineStop = PlannerStop & { travelPending?: boolean };

export function getVisitStops<Stop extends PlannerStop>(stops: readonly Stop[], unscheduledIds: readonly string[] = []) {
  const unscheduled = new Set(unscheduledIds);
  return stops.filter((stop) => !unscheduled.has(stop.id));
}

export function buildTimelineLegs(
  stops: TimelineStop[],
  segments: PlannerRouteSegment[],
  notes: readonly PlannerBriefingNote[] = [],
  unscheduledIds: string[] = [],
) {
  const segmentsById = new Map(segments.map((segment) => [segment.id, segment]));
  const waitsByStopId = new Map(notes.flatMap((note) =>
    note.noteKind === "wait" && note.stopId ? [[note.stopId, note] as const] : [],
  ));
  const visits = getVisitStops(stops, unscheduledIds);
  const visitIndices = new Map(visits.map((stop, index) => [stop.id, index]));

  return stops.map((stop) => {
    const visitIndex = visitIndices.get(stop.id);
    const previous = visitIndex === undefined ? undefined : visits[visitIndex - 1];
    const next = visitIndex === undefined ? undefined : visits[visitIndex + 1];
    const incoming = visitIndex === undefined ? undefined : segmentsById.get(`${previous?.id ?? "start"}-${stop.id}`);
    const segment = next ? segmentsById.get(`${stop.id}-${next.id}`) : undefined;
    const parkAndWalk = incoming?.mode === "car" && segment?.mode === "walk";
    const travelMinutes = segment?.travelMinutes ?? (next?.travelPending ? null : next?.travelMinutes) ?? null;
    let freeTime: TimelineFreeTime | null = null;

    if (next && travelMinutes !== null && travelMinutes >= 0) {
      const departure = stop.departureTime
        ? parseTimeToMinutes(stop.departureTime)
        : parseTimeToMinutes(stop.time) + stop.stayMinutes;
      const minutes = parseTimeToMinutes(next.time) - departure - travelMinutes;
      if (minutes > 30) {
        const meal = getMealWait(waitsByStopId.get(next.id), notes);
        freeTime = meal ? { minutes, meal } : { minutes };
      }
    }

    return { segment, parkAndWalk, travelMinutes, freeTime };
  });
}
