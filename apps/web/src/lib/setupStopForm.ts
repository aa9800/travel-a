import type { PlaceCategoryKey, PlaceProvider, PlannerStop } from "@travel/shared";
import type { PlaceDetails, PlaceSuggestion } from "./mapTypes";
import { selectStopDay } from "./stopDaySelection.ts";
import type { StopTimeLock } from "./stopTimeLock.ts";

export type VisitTimeMode = "auto" | "manual";

/** The setup page's add/edit place form. */
export type StopFormState = {
  placeId: string;
  name: string;
  categoryKey: PlaceCategoryKey;
  visitTimeMode: VisitTimeMode;
  time: string;
  stayMinutes: number;
  forked: boolean;
  dayNumber?: number;
  dayLocked?: PlannerStop["dayLocked"];
  timeLocked?: StopTimeLock["timeLocked"];
  address: string;
  lat: number | null;
  lng: number | null;
  provider: PlaceProvider | null;
  providerPlaceId: string;
  phone: string;
  websiteUrl: string;
  providerUrl: string;
  openingHours: string[];
};

export type SetupPlannerStop = PlannerStop & {
  visitTimeMode?: VisitTimeMode;
  travelPending?: boolean;
};

const BROAD_REGION_QUERIES = new Set([
  "서울",
  "부산",
  "대구",
  "인천",
  "광주",
  "대전",
  "울산",
  "세종",
  "경기",
  "강원",
  "충북",
  "충남",
  "전북",
  "전남",
  "경북",
  "경남",
  "제주",
  "강남",
  "홍대",
  "성수",
]);

/** A query that names a whole city or district, which Kakao keyword search cannot narrow to a place. */
export function isBroadRegionQuery(value: string) {
  const query = value.trim();
  if (query.length < 2) return false;
  return BROAD_REGION_QUERIES.has(query);
}

export function createDefaultStopForm(): StopFormState {
  return {
    placeId: "",
    name: "",
    categoryKey: "activity",
    visitTimeMode: "auto",
    time: "10:00",
    stayMinutes: 60,
    forked: false,
    ...selectStopDay(null),
    address: "",
    lat: null,
    lng: null,
    provider: null,
    providerPlaceId: "",
    phone: "",
    websiteUrl: "",
    providerUrl: "",
    openingHours: [],
  };
}

/** Typing a new search query drops the previously selected place. */
export function withSearchQuery(form: StopFormState, name: string): StopFormState {
  return {
    ...form,
    placeId: "",
    name,
    address: "",
    lat: null,
    lng: null,
    provider: null,
    providerPlaceId: "",
    phone: "",
    websiteUrl: "",
    providerUrl: "",
    openingHours: [],
  };
}

/** Fills the form with a picked search suggestion's place details. */
export function withSelectedPlace(
  form: StopFormState,
  details: PlaceDetails,
  suggestion: PlaceSuggestion,
): StopFormState {
  return {
    ...form,
    placeId: details.placeId,
    name: details.name || suggestion.title,
    address: details.address,
    lat: details.lat,
    lng: details.lng,
    provider: details.provider,
    providerPlaceId: details.providerPlaceId,
    categoryKey: details.categoryKey ?? suggestion.categoryKey ?? "activity",
    phone: details.phone ?? "",
    websiteUrl: details.websiteUrl ?? "",
    providerUrl: details.providerUrl ?? "",
    openingHours: details.openingHours ?? [],
  };
}

export function mapFormFromStop(stop: SetupPlannerStop): StopFormState {
  return {
    placeId: stop.placeId ?? "",
    name: stop.name,
    categoryKey: stop.categoryKey,
    visitTimeMode: stop.visitTimeMode ?? (stop.timeLocked === 1 ? "manual" : "auto"),
    // Only a real "HH:MM" goes back into the time input; labels such as "자동 배정" fall back to 10:00.
    time: /^\d{2}:\d{2}$/.test(stop.time ?? "") ? stop.time : "10:00",
    stayMinutes: stop.stayMinutes,
    forked: Boolean(stop.forked),
    dayNumber: stop.dayNumber,
    dayLocked: stop.dayLocked,
    timeLocked: stop.timeLocked,
    address: stop.address ?? "",
    lat: stop.lat ?? null,
    lng: stop.lng ?? null,
    provider: stop.provider ?? null,
    providerPlaceId: stop.providerPlaceId ?? "",
    phone: stop.phone ?? "",
    websiteUrl: stop.websiteUrl ?? "",
    providerUrl: stop.providerUrl ?? "",
    openingHours: stop.openingHours ?? [],
  };
}
