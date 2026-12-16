import type { MessageKey } from "@/i18n/ko";
import type { TranslateParams } from "@/i18n/LanguageProvider";
import type { SetupPlannerStop } from "./setupStopForm.ts";
import { findStopMissingReservationTime } from "./setupStopSchedule.ts";
import { getStopDisplayDay, toStopDayPayload } from "./stopDaySelection.ts";
import { appliedTimeLock, toStopTimePayload } from "./stopTimeLock.ts";

export type SetupSubmitIssue = {
  key: MessageKey;
  params?: TranslateParams;
  missingStartDate?: boolean;
};

/** Why [optimize] cannot run yet, checked in the order the user sees them; null when it can. */
export function findSetupSubmitIssue(input: {
  startDate: string;
  editingStop: boolean;
  pendingStopName: string;
  stops: readonly SetupPlannerStop[];
  days: number;
}): SetupSubmitIssue | null {
  if (!input.startDate) return { key: "setup.needStartDate", missingStartDate: true };
  if (input.editingStop || input.pendingStopName.trim()) {
    return { key: input.editingStop ? "setup.pendingStopEdit" : "setup.pendingNewStop" };
  }
  if (input.stops.length === 0) return { key: "setup.needStop" };
  const outOfRangeStop = input.stops.find((stop) => (getStopDisplayDay(stop, input.days) ?? 1) > input.days);
  if (outOfRangeStop) return { key: "setup.lockedDayOutOfRange", params: { name: outOfRangeStop.name } };
  const untimedStop = findStopMissingReservationTime(input.stops);
  if (untimedStop) return { key: "setup.reservationTimeRequired", params: { name: untimedStop.name } };
  return null;
}

/** The `stops` of the save request, in display order. */
export function buildSetupStopsPayload(
  stops: readonly SetupPlannerStop[],
  days: number,
  transportType: string,
) {
  return stops.map((stop, index) => ({
    id: stop.id,
    ...toStopDayPayload(stop, days),
    ...toStopTimePayload(stop),
    name: stop.name,
    categoryKey: stop.categoryKey,
    // A time is kept only when its lock applies (never for a lodging; see appliedTimeLock).
    time: stop.visitTimeMode === "manual" && appliedTimeLock(stop) === 1 ? stop.time : "10:00",
    stayMinutes: stop.stayMinutes,
    travelMinutes: 0,
    distanceKm: 0,
    congestion: 0,
    transportType,
    stopOrder: index + 1,
    forked: Boolean(stop.forked),
    address: stop.address ?? "",
    lat: stop.lat ?? null,
    lng: stop.lng ?? null,
    provider: stop.provider,
    providerPlaceId: stop.providerPlaceId,
    phone: stop.phone,
    websiteUrl: stop.websiteUrl,
    providerUrl: stop.providerUrl,
    openingHours: stop.openingHours,
  }));
}
