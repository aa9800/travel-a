import { placeCategoryLabels } from "./placeCategories";
import type { PlaceDetail } from "./placesApi";
import type { SetupPlannerStop, StopFormState } from "./setupStopForm.ts";
import { appliedTimeLock } from "./stopTimeLock.ts";

const MAP_POSITIONS = [
  { x: 18, y: 52 },
  { x: 56, y: 32 },
  { x: 50, y: 56 },
  { x: 63, y: 76 },
  { x: 30, y: 28 },
  { x: 72, y: 46 },
  { x: 42, y: 72 },
];

function createTempId() {
  return `temp-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

/** The unsaved stop shown in the setup list for a form; travel is filled in after saving. */
export function mapStopPreview(
  form: StopFormState,
  transportType: string,
  index: number,
  stopOrder: number,
  id = createTempId(),
): SetupPlannerStop {
  const position = MAP_POSITIONS[index] ?? {
    x: 24 + (index % 4) * 14,
    y: 28 + Math.floor(index / 4) * 18,
  };

  return {
    id,
    placeId: form.placeId || form.providerPlaceId || undefined,
    name: form.name.trim(),
    category: placeCategoryLabels[form.categoryKey],
    categoryKey: form.categoryKey,
    address: form.address,
    lat: form.lat ?? undefined,
    lng: form.lng ?? undefined,
    provider: form.provider ?? undefined,
    providerPlaceId: form.providerPlaceId || undefined,
    phone: form.phone || undefined,
    websiteUrl: form.websiteUrl || undefined,
    providerUrl: form.providerUrl || undefined,
    openingHours: form.openingHours,
    time: form.visitTimeMode === "manual" && appliedTimeLock(form) === 1 ? form.time : "자동 배정",
    congestion: 0,
    stayMinutes: form.stayMinutes,
    travelMinutes: 0,
    travelPending: true,
    transportType,
    stopOrder,
    dayNumber: form.dayNumber,
    dayLocked: form.dayLocked,
    timeLocked: form.timeLocked,
    distanceKm: 0,
    forked: form.forked,
    visitTimeMode: form.visitTimeMode,
    position,
  };
}

/** Place details for the detail sheet, built from the form so no lookup is needed. */
export function createLocalPlaceDetailFromForm(form: StopFormState): PlaceDetail {
  return {
    id: form.placeId || form.providerPlaceId,
    name: form.name,
    category: placeCategoryLabels[form.categoryKey],
    categoryKey: form.categoryKey,
    address: form.address,
    lat: form.lat ?? 0,
    lng: form.lng ?? 0,
    region: "",
    provider: form.provider ?? "internal",
    providerPlaceId: form.providerPlaceId,
    phone: form.phone,
    websiteUrl: form.websiteUrl,
    providerUrl: form.providerUrl,
    openingHours: form.openingHours,
    sourceType: "search",
    lastSyncedAt: null,
  };
}
