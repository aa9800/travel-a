import { localizeServerMessage } from "@/i18n/serverMessages";
import { apiFetch } from "@/lib/http";
import { translate } from "@/i18n/LanguageProvider";
import type { PlaceCategoryKey, PlaceProvider, PlannerStop, TravelRegion } from "@travel/shared";
import { API_BASE_URL } from "./authApi";
import type { StopTimeLock } from "./stopTimeLock";

type PlannerInsight = {
  iconKey: "footprints" | "clock";
  title: string;
  description: string;
};

type PlannerSummary = {
  totalDistanceKm: number;
  totalTravelMinutes: number;
  optimizationScore: number;
};

export type TripLocationPoint = {
  name: string;
  address: string;
  lat: number | null;
  lng: number | null;
  /** Day 2 onward: the previous night's lodging, or the previous day's last stop when there is none. */
  kind?: "lodging" | "carryOver";
};

export type TripListItem = {
  id: string;
  title: string;
  destination: string;
  startDate: string;
  endDate: string;
  days: number;
  status: string;
  isSaved?: boolean;
};

export type PlannerDay = {
  id: string;
  dayNumber: number;
  date: string;
};

export type PlannerTripConfig = {
  title: string;
  destination: string;
  startDate: string;
  days: number;
  lunchTime: string;
  dinnerTime: string;
  tags: string[];
  travelRegion: TravelRegion;
  startPoint: TripLocationPoint | null;
  endPoint: TripLocationPoint | null;
};

export type PlannerRouteSegment = {
  id: string;
  label: string;
  mode: string;
  distanceKm: number;
  travelMinutes: number;
  dayNumber?: number;
  path: Array<{
    lat: number;
    lng: number;
  }>;
};

export type MealSlot = "lunch" | "dinner";

type BriefingNoteDetails = {
  meal: { placeName: string; meal: MealSlot; time: string };
  meal_missing: { count: number };
  wait: { placeName: string; reason: MealSlot | "opening" | "reservation"; time: string; minutes: number };
  closed_day: { placeName: string; closedWeekdays: readonly number[] };
  walk: { km: number };
  overtime: { endTime: string; minutes: number };
  walk_over: { km: number; capKm: number; suggestTransit: boolean };
  fixed_time_ignored: { placeName: string; time: string };
};

export type PlannerBriefingNote = {
  [Kind in keyof BriefingNoteDetails]: {
    kind: "briefing";
    day: number;
    stopId?: string;
    message: string;
    noteKind: Kind;
    details?: BriefingNoteDetails[Kind];
  };
}[keyof BriefingNoteDetails];

export type PlannerUnscheduled = {
  kind: "unscheduled";
  stopIds: string[];
  stopNames?: string[];
  message: string;
};

export type PlannerTripDetail = {
  trip: TripListItem;
  tripConfig: PlannerTripConfig;
  days: PlannerDay[];
  selectedDayNumber: number;
  stops: Array<PlannerStop & StopTimeLock>;
  summary: PlannerSummary;
  insights: PlannerInsight[];
  briefingNotes?: PlannerBriefingNote[];
  unscheduled?: PlannerUnscheduled | null;
  routeSegments: PlannerRouteSegment[];
};

export type TripPayload = {
  title: string;
  destination: string;
  startDate: string;
  days: number;
  lunchTime: string;
  dinnerTime: string;
  tags: string[];
  travelRegion: TravelRegion;
  startPoint?: TripLocationPoint | null;
  endPoint?: TripLocationPoint | null;
  selectedDayNumber?: number;
  stops?: Array<TripStopPayload & { id?: string }>;
};

export type TripStopPayload = {
  dayNumber: number;
  dayLocked?: PlannerStop["dayLocked"];
  timeLocked?: StopTimeLock["timeLocked"];
  name: string;
  categoryKey: PlaceCategoryKey;
  address?: string;
  lat?: number | null;
  lng?: number | null;
  provider?: PlaceProvider;
  providerPlaceId?: string;
  phone?: string;
  websiteUrl?: string;
  providerUrl?: string;
  openingHours?: string[];
  time: string;
  stayMinutes: number;
  travelMinutes: number;
  distanceKm: number;
  congestion: number;
  transportType: string;
  stopOrder: number;
  forked: boolean;
};

async function parseJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message =
      typeof data.message === "string"
        ? localizeServerMessage(data.message, "common.tripError")
        : translate("common.tripError");

    throw new Error(message);
  }

  return data as T;
}

export async function fetchTrips() {
  const response = await apiFetch(`${API_BASE_URL}/trips`, {
    method: "GET",
    credentials: "include",
  });

  return parseJson<{ items: TripListItem[] }>(response);
}

export async function fetchTripDetail(tripId: string, dayNumber: number) {
  const response = await apiFetch(`${API_BASE_URL}/trips/${tripId}?day=${dayNumber}`, {
    method: "GET",
    credentials: "include",
  });

  return parseJson<PlannerTripDetail>(response);
}

export async function createTrip(payload: TripPayload) {
  const response = await apiFetch(`${API_BASE_URL}/trips`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(payload),
  });

  return parseJson<{
    message: string;
    trip: PlannerTripDetail;
  }>(response);
}

export async function updateTrip(tripId: string, payload: TripPayload) {
  const response = await apiFetch(`${API_BASE_URL}/trips/${tripId}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(payload),
  });

  return parseJson<{
    message: string;
    trip: PlannerTripDetail;
  }>(response);
}

export async function saveTrip(tripId: string, selectedDayNumber?: number) {
  const response = await apiFetch(`${API_BASE_URL}/trips/${tripId}/save`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify({
      selectedDayNumber,
    }),
  });

  return parseJson<{
    message: string;
    trip: PlannerTripDetail;
  }>(response);
}

export async function optimizeTrip(tripId: string, selectedDayNumber?: number) {
  const response = await apiFetch(`${API_BASE_URL}/trips/${tripId}/optimize`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify({
      selectedDayNumber,
    }),
  });

  return parseJson<{
    message: string;
    trip: PlannerTripDetail;
  }>(response);
}

export async function reorderTripStops(
  tripId: string,
  dayNumber: number,
  stopIds: string[],
) {
  const response = await apiFetch(`${API_BASE_URL}/trips/${tripId}/reorder`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify({
      dayNumber,
      stopIds,
    }),
  });

  return parseJson<{
    message: string;
    trip: PlannerTripDetail;
  }>(response);
}

export async function deleteTrip(tripId: string) {
  const response = await apiFetch(`${API_BASE_URL}/trips/${tripId}`, {
    method: "DELETE",
    credentials: "include",
  });

  return parseJson<{ message: string }>(response);
}

export async function createTripStop(tripId: string, payload: TripStopPayload) {
  const response = await apiFetch(`${API_BASE_URL}/trips/${tripId}/stops`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(payload),
  });

  return parseJson<{
    message: string;
    stopId: string;
    trip: PlannerTripDetail;
  }>(response);
}

export async function updateTripStop(
  tripId: string,
  stopId: string,
  payload: TripStopPayload,
) {
  const response = await apiFetch(`${API_BASE_URL}/trips/${tripId}/stops/${stopId}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify(payload),
  });

  return parseJson<{
    message: string;
    trip: PlannerTripDetail;
  }>(response);
}

export async function deleteTripStop(tripId: string, stopId: string, dayNumber: number) {
  const response = await apiFetch(`${API_BASE_URL}/trips/${tripId}/stops/${stopId}?day=${dayNumber}`, {
    method: "DELETE",
    credentials: "include",
  });

  return parseJson<{
    message: string;
    trip: PlannerTripDetail | null;
  }>(response);
}
