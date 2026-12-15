import { translate, useT } from "@/i18n/LanguageProvider";
﻿import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronDown, MapPin, Plus, Search } from "lucide-react";
import type { PlaceCategoryKey, PlaceProvider, PlannerStop, TravelRegion } from "@travel/shared";
import { useNavigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { PlaceDetailSheet } from "@/components/places/PlaceDetailSheet";
import { JourneyAnchorCard } from "@/components/planner/JourneyAnchorCard";
import { StopDayChips } from "@/components/planner/StopDayChips";
import { StopSchedulePopover } from "@/components/planner/StopSchedulePopover";
import { TimelineStopCard } from "@/components/planner/TimelineStopCard";
import type { PlaceDetail } from "@/lib/placesApi";
import {
  fetchPlaceDetailsByRegion,
  fetchPlaceSuggestionsByRegion,
  type PlaceSuggestion,
} from "@/lib/mapProvider";
import {
  editablePlaceCategories,
  normalizePlaceCategoryKey,
  placeCategoryLabels,
} from "@/lib/placeCategories";
import { buildTimelineLegs } from "@/lib/plannerTimeline";
import { getSetupDayGroups, getStopOrderInDay, isSetupDayOpen } from "@/lib/setupStopGroups";
import { buildSetupTripPayload, createSetupTripForm, type TripFormState } from "@/lib/setupTripForm";
import { getMapProvider, getTravelRegionLabel, travelRegionOptions } from "@/lib/travelRegion";
import { getStopDisplayDay, selectStopDay, toStopDayPayload } from "@/lib/stopDaySelection";
import { selectStopDayKeepingTime, selectStopTimeLock, toStopTimePayload, type StopTimeLock } from "@/lib/stopTimeLock";
import {
  createTrip,
  fetchTripDetail,
  optimizeTrip,
  type TripLocationPoint,
  type PlannerRouteSegment,
  updateTrip,
} from "@/lib/tripsApi";

type StopFormState = {
  placeId: string;
  name: string;
  categoryKey: PlaceCategoryKey;
  visitTimeMode: "auto" | "manual";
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

type SetupPlannerStop = PlannerStop & StopTimeLock & {
  visitTimeMode?: "auto" | "manual";
  travelPending?: boolean;
};

type JourneyPointField = "start";

const MAP_POSITIONS = [
  { x: 18, y: 52 },
  { x: 56, y: 32 },
  { x: 50, y: 56 },
  { x: 63, y: 76 },
  { x: 30, y: 28 },
  { x: 72, y: 46 },
  { x: 42, y: 72 },
];

const CATEGORY_LABELS = placeCategoryLabels;

function isBroadRegionQuery(value: string) {
  const query = value.trim();
  if (query.length < 2) return false;
  return new Set([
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
  ]).has(query);
}

function shouldShowBroadRegionHint(region: TravelRegion, query: string) {
  return getMapProvider(region) === "kakao" && isBroadRegionQuery(query);
}

function createDefaultStopForm(): StopFormState {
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

function normalizeCategoryKeyForCommunity(value: string): PlaceCategoryKey {
  return normalizePlaceCategoryKey(value);
}

function createTempId() {
  return `temp-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function deriveTripDestination(
  tripForm: Pick<TripFormState, "startPoint" | "travelRegion">,
  stops: SetupPlannerStop[],
) {
  return (
    tripForm.startPoint?.name?.trim() ||
    stops[0]?.name?.trim() ||
    getTravelRegionLabel(tripForm.travelRegion)
  );
}

function createLocalPlaceDetailFromForm(form: StopFormState): PlaceDetail {
  return {
    id: form.placeId || form.providerPlaceId,
    name: form.name,
    category: CATEGORY_LABELS[form.categoryKey],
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

function createLocalPlaceDetailFromStop(stop: SetupPlannerStop): PlaceDetail {
  return {
    id: stop.placeId ?? stop.providerPlaceId ?? stop.id,
    name: stop.name,
    category: stop.category,
    categoryKey: stop.categoryKey,
    address: stop.address ?? "",
    lat: stop.lat ?? 0,
    lng: stop.lng ?? 0,
    region: "",
    provider: stop.provider ?? "internal",
    providerPlaceId: stop.providerPlaceId ?? "",
    phone: stop.phone ?? "",
    websiteUrl: stop.websiteUrl ?? "",
    providerUrl: stop.providerUrl ?? "",
    openingHours: stop.openingHours ?? [],
    sourceType: "search",
    lastSyncedAt: null,
  };
}

function mapStopPreview(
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
    category: CATEGORY_LABELS[form.categoryKey],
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
    time: form.visitTimeMode === "manual" ? form.time : "자동 배정",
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

function mapFormFromStop(stop: SetupPlannerStop): StopFormState {
  return {
    placeId: stop.placeId ?? "",
    name: stop.name,
    categoryKey: stop.categoryKey,
    visitTimeMode: stop.visitTimeMode ?? (stop.timeLocked === 1 ? "manual" : "auto"),
    time: stop.time && stop.time !== "자동 배정" ? stop.time : "10:00",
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

function getPlaceSearchPlaceholder(region: TravelRegion) {
  if (region === "korea") return translate("setup.search.placeholder");
  if (region === "japan") return translate("setup.search.placeholderJapan");
  if (region === "europe") return translate("setup.search.placeholderEurope");
  if (region === "america") return translate("setup.search.placeholderAmerica");
  return translate("setup.search.placeholder");
}

export function SetupPage() {
  const t = useT();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const editingTripId = searchParams.get("tripId");
  const communityPlaceId = searchParams.get("communityPlaceId");
  const communityPlaceName = searchParams.get("communityPlaceName") ?? "";
  const communityPlaceAddress = searchParams.get("communityPlaceAddress") ?? "";
  const communityPlaceCategoryKey =
    (searchParams.get("communityPlaceCategoryKey") as StopFormState["categoryKey"] | null) ??
    "activity";
  const communityPlaceLat = searchParams.get("communityPlaceLat");
  const communityPlaceLng = searchParams.get("communityPlaceLng");
  const communityPlaceDayNumber = searchParams.get("communityPlaceDayNumber");
  const [tripForm, setTripForm] = useState(() => createSetupTripForm(translate("setup.defaultTitle")));
  const [stopForm, setStopForm] = useState<StopFormState>(createDefaultStopForm());
  const [plannedStops, setPlannedStops] = useState<SetupPlannerStop[]>([]);
  const [savedSegments, setSavedSegments] = useState<PlannerRouteSegment[]>([]);
  const [unscheduledIds, setUnscheduledIds] = useState<string[]>([]);
  const [editingStopId, setEditingStopId] = useState<string | null>(null);
  const [showTripBasics, setShowTripBasics] = useState(!editingTripId);
  const [expandedDays, setExpandedDays] = useState(new Map<number | undefined, boolean>());
  const startDateInput = useRef<HTMLInputElement>(null);
  const stopEditor = useRef<HTMLElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loadingTrip, setLoadingTrip] = useState(false);
  const [loadedTripId, setLoadedTripId] = useState<string | null>(null);
  const createdDraftId = useRef<string | null>(null);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [journeyPointField, setJourneyPointField] = useState<JourneyPointField | null>(null);
  const [journeyPointQuery, setJourneyPointQuery] = useState("");
  const [journeyPointSuggestions, setJourneyPointSuggestions] = useState<PlaceSuggestion[]>([]);
  const [searchingJourneyPoints, setSearchingJourneyPoints] = useState(false);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [selectedPlaceDetail, setSelectedPlaceDetail] = useState<PlaceDetail | null>(null);
  const [error, setError] = useState("");
  const [optimizeError, setOptimizeError] = useState("");
  const [injectedCommunityPlaceId, setInjectedCommunityPlaceId] = useState<string | null>(null);
  const isEditMode = Boolean(editingTripId);

  const dayNumbers = Array.from({ length: tripForm.days }, (_, index) => index + 1);
  const dayGroups = useMemo(
    () => getSetupDayGroups(plannedStops, tripForm.days),
    [plannedStops, tripForm.days],
  );
  const sortedStops = dayGroups.flatMap(({ stops }) => stops);
  const activeProvider = getMapProvider(tripForm.travelRegion);

  useEffect(() => {
    let isMounted = true;

    async function loadTripForEdit() {
      createdDraftId.current = null;
      setShowTripBasics(!editingTripId);
      setExpandedDays(new Map());
      if (!editingTripId) {
        setTripForm(createSetupTripForm(translate("setup.defaultTitle")));
        setStopForm(createDefaultStopForm());
        setPlannedStops([]);
        setSavedSegments([]);
        setUnscheduledIds([]);
        setLoadingTrip(false);
        setLoadedTripId(null);
        setJourneyPointQuery("");
        return;
      }

      setLoadingTrip(true);
      setError("");

      try {
        const firstDay = await fetchTripDetail(editingTripId, 1);
        const remainingDays = firstDay.days
          .filter((day) => day.dayNumber !== 1)
          .map((day) => fetchTripDetail(editingTripId, day.dayNumber));
        const remainingDetails = await Promise.all(remainingDays);
        const allDetails = [firstDay, ...remainingDetails];
        const allStops = allDetails.flatMap((detail) => detail.stops);

        if (!isMounted) return;

        setTripForm(createSetupTripForm(
          translate("setup.defaultTitle"), firstDay.tripConfig, allStops[0]?.transportType,
        ));
        setPlannedStops(allStops.map((stop) => ({ ...stop, visitTimeMode: stop.timeLocked === 1 ? "manual" : "auto" })));
        setSavedSegments(allDetails.flatMap(({ routeSegments }) => routeSegments));
        setUnscheduledIds(firstDay.unscheduled?.stopIds ?? []);
        setLoadedTripId(editingTripId);
        setStopForm(createDefaultStopForm());
        setJourneyPointQuery(firstDay.tripConfig.startPoint?.name ?? "");
      } catch (loadError) {
        if (isMounted) {
          setError(loadError instanceof Error ? loadError.message : t("setup.loadError"));
        }
      } finally {
        if (isMounted) setLoadingTrip(false);
      }
    }

    void loadTripForEdit();
    return () => {
      isMounted = false;
    };
  }, [editingTripId]);

  useEffect(() => {
    if (
      !communityPlaceId ||
      !communityPlaceName.trim() ||
      injectedCommunityPlaceId === communityPlaceId
    ) {
      return;
    }

    if (editingTripId && loadedTripId !== editingTripId) {
      return;
    }

    setPlannedStops((current) => {
      const injectedId = `community-${communityPlaceId}`;
      const requestedDayNumber = communityPlaceDayNumber
        ? Math.max(1, Math.min(tripForm.days, Number(communityPlaceDayNumber) || 1))
        : null;

      if (
        current.some(
          (stop) => stop.id === injectedId || stop.placeId === communityPlaceId,
        )
      ) {
        return current;
      }

      const form = {
        ...createDefaultStopForm(),
        placeId: communityPlaceId,
        name: communityPlaceName.trim(),
        address: communityPlaceAddress,
        categoryKey: normalizeCategoryKeyForCommunity(communityPlaceCategoryKey),
        ...selectStopDay(requestedDayNumber),
        lat: communityPlaceLat ? Number(communityPlaceLat) : null,
        lng: communityPlaceLng ? Number(communityPlaceLng) : null,
      };

      return [
        ...current,
        mapStopPreview(
          form,
          tripForm.transportType,
          current.length,
          getStopOrderInDay(current, form, tripForm.days),
          injectedId,
        ),
      ];
    });

    setInjectedCommunityPlaceId(communityPlaceId);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("communityPlaceId");
      next.delete("communityPlaceName");
      next.delete("communityPlaceAddress");
      next.delete("communityPlaceCategoryKey");
      next.delete("communityPlaceLat");
      next.delete("communityPlaceLng");
      next.delete("communityPlaceDayNumber");
      return next;
    });
  }, [
    communityPlaceAddress,
    communityPlaceCategoryKey,
    communityPlaceDayNumber,
    communityPlaceId,
    communityPlaceLat,
    communityPlaceLng,
    communityPlaceName,
    editingTripId,
    injectedCommunityPlaceId,
    loadedTripId,
    setSearchParams,
    tripForm.transportType,
  ]);

  useEffect(() => {
    let isMounted = true;
    const query = stopForm.name.trim();

    if (query.length < 2) {
      setSuggestions([]);
      setSearchingPlaces(false);
      return;
    }

    if (shouldShowBroadRegionHint(tripForm.travelRegion, query)) {
      setSuggestions([]);
      setSearchingPlaces(false);
      return;
    }

    const timeoutId = window.setTimeout(async () => {
      setSearchingPlaces(true);

      try {
        const nextSuggestions = await fetchPlaceSuggestionsByRegion(
          tripForm.travelRegion,
          query,
          { center: tripForm.startPoint },
        );

        if (isMounted) {
          setSuggestions(nextSuggestions.slice(0, 8));
          setError("");
        }
      } catch (searchError) {
        if (isMounted) {
          setSuggestions([]);
          setError(searchError instanceof Error ? searchError.message : t("setup.searchError"));
        }
      } finally {
        if (isMounted) {
          setSearchingPlaces(false);
        }
      }
    }, 250);

    return () => {
      isMounted = false;
      window.clearTimeout(timeoutId);
    };
  }, [stopForm.name, tripForm.startPoint, tripForm.travelRegion]);

  useEffect(() => {
    let isMounted = true;

    if (!journeyPointField) {
      setJourneyPointSuggestions([]);
      setSearchingJourneyPoints(false);
      return;
    }

    const query = journeyPointQuery.trim();

    if (query.length < 2) {
      setJourneyPointSuggestions([]);
      setSearchingJourneyPoints(false);
      return;
    }

    const timeoutId = window.setTimeout(async () => {
      setSearchingJourneyPoints(true);

      try {
        const nextSuggestions = await fetchPlaceSuggestionsByRegion(tripForm.travelRegion, query);

        if (isMounted) {
          setJourneyPointSuggestions(nextSuggestions.slice(0, 6));
          setError("");
        }
      } catch (searchError) {
        if (isMounted) {
          setJourneyPointSuggestions([]);
          setError(
            searchError instanceof Error ? searchError.message : t("setup.startSearchError"),
          );
        }
      } finally {
        if (isMounted) {
          setSearchingJourneyPoints(false);
        }
      }
    }, 250);

    return () => {
      isMounted = false;
      window.clearTimeout(timeoutId);
    };
  }, [journeyPointField, journeyPointQuery, tripForm.travelRegion]);

  function setDayExpanded(day: number | undefined, expanded: boolean) {
    setExpandedDays((current) => new Map(current).set(day, expanded));
  }

  function handleAddOrUpdateStop() {
    if (!stopForm.name.trim()) {
      setError(t("setup.nameRequired"));
      return;
    }

    setError("");

    if (editingStopId) {
      setPlannedStops((current) =>
        current.map((stop, index) =>
          stop.id === editingStopId
            ? mapStopPreview(
                stopForm,
                tripForm.transportType,
                index,
                getStopOrderInDay(current, stopForm, tripForm.days, editingStopId),
                editingStopId,
              )
            : stop,
        ),
      );
      setEditingStopId(null);
    } else {
      setPlannedStops((current) => [
        ...current,
        mapStopPreview(
          stopForm,
          tripForm.transportType,
          current.length,
          getStopOrderInDay(current, stopForm, tripForm.days),
        ),
      ]);
    }

    setDayExpanded(getStopDisplayDay(stopForm, tripForm.days), true);
    setStopForm(createDefaultStopForm());
    setOptimizeError("");
    setSuggestions([]);
  }

  async function handleSelectSuggestion(suggestion: PlaceSuggestion) {
    try {
      const details = await fetchPlaceDetailsByRegion(tripForm.travelRegion, suggestion.placeId);

      setStopForm((current) => ({
        ...current,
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
      }));
      setSuggestions([]);
      setError("");
    } catch (selectError) {
      setError(selectError instanceof Error ? selectError.message : t("setup.selectError"));
    }
  }

  function handleJourneyPointInput(field: JourneyPointField, value: string) {
    setError("");
    setJourneyPointField(field);
    setJourneyPointQuery(value);
    setTripForm((current) => ({ ...current, startPoint: null }));
  }

  async function handleSelectJourneyPoint(_field: JourneyPointField, suggestion: PlaceSuggestion) {
    try {
      const details = await fetchPlaceDetailsByRegion(tripForm.travelRegion, suggestion.placeId);
      const nextPoint = {
        name: details.name || suggestion.title,
        address: details.address,
        lat: details.lat,
        lng: details.lng,
      };

      setTripForm((current) => ({ ...current, startPoint: nextPoint }));
      setJourneyPointQuery(nextPoint.name);
      setJourneyPointField(null);
      setJourneyPointSuggestions([]);
      setError("");
    } catch (selectError) {
      setError(selectError instanceof Error ? selectError.message : t("setup.selectStartError"));
    }
  }

  function handleEditStop(stop: SetupPlannerStop) {
    setEditingStopId(stop.id);
    setStopForm(mapFormFromStop(stop));
    setSuggestions([]);
    setError("");
    stopEditor.current?.focus({ preventScroll: true });
    stopEditor.current?.scrollIntoView({ block: "nearest" });
  }

  function handleDeleteStop(stop: SetupPlannerStop) {
    setPlannedStops((current) => current.filter((item) => item.id !== stop.id));

    if (editingStopId === stop.id) {
      setEditingStopId(null);
      setStopForm(createDefaultStopForm());
    }
  }

  function handleResetStopForm() {
    setEditingStopId(null);
    setStopForm(createDefaultStopForm());
    setSuggestions([]);
    setOptimizeError("");
  }

  function handleStopDayChange(stop: SetupPlannerStop, day: number | null) {
    const selection = selectStopDayKeepingTime(day);
    setPlannedStops((current) => current.map((item) => item.id === stop.id ? { ...item, ...selection } : item));
    setDayExpanded(getStopDisplayDay({ ...stop, ...selection }, tripForm.days), true);
    if (editingStopId === stop.id) {
      setStopForm((current) => ({ ...current, ...selection }));
    }
    setOptimizeError("");
  }

  function handleStopTimeLockChange(stop: SetupPlannerStop, locked: boolean) {
    const change = {
      ...selectStopTimeLock(stop, locked),
      visitTimeMode: locked ? "manual" as const : "auto" as const,
    };
    setPlannedStops((current) => current.map((item) => item.id === stop.id ? { ...item, ...change } : item));
    if (change.dayNumber !== undefined) setDayExpanded(getStopDisplayDay({ ...stop, ...change }, tripForm.days), true);
    if (editingStopId === stop.id) {
      setStopForm((current) => ({ ...current, ...change }));
    }
    setOptimizeError("");
  }

  function handleStopTimeChange(stop: SetupPlannerStop, time: string) {
    setPlannedStops((current) => current.map((item) => item.id === stop.id ? { ...item, time } : item));
    if (editingStopId === stop.id) {
      setStopForm((current) => ({ ...current, time }));
    }
    setOptimizeError("");
  }

  async function handleOptimize() {
    if (submitting || loadingTrip || (editingTripId && editingTripId !== loadedTripId)) return;
    if (!tripForm.startDate) {
      setShowTripBasics(true);
      setOptimizeError(t("setup.needStartDate"));
      requestAnimationFrame(() => startDateInput.current?.focus());
      return;
    }
    if (editingStopId || stopForm.name.trim()) {
      setOptimizeError(t(editingStopId ? "setup.pendingStopEdit" : "setup.pendingNewStop"));
      return;
    }
    if (plannedStops.length === 0) {
      setOptimizeError(t("setup.needStop"));
      return;
    }
    const outOfRangeStop = sortedStops.find((stop) => (getStopDisplayDay(stop, tripForm.days) ?? 1) > tripForm.days);
    if (outOfRangeStop) {
      setOptimizeError(t("setup.lockedDayOutOfRange", { name: outOfRangeStop.name }));
      return;
    }

    setSubmitting(true);
    setOptimizeError("");

    try {
      const destination = deriveTripDestination(tripForm, sortedStops);
      const payload = {
        ...buildSetupTripPayload(tripForm, destination),
        stops: sortedStops.map((stop, index) => ({
          id: stop.id,
          ...toStopDayPayload(stop, tripForm.days),
          ...toStopTimePayload(stop),
          name: stop.name,
          categoryKey: stop.categoryKey,
          time: stop.visitTimeMode === "manual" ? stop.time : "10:00",
          stayMinutes: stop.stayMinutes,
          travelMinutes: 0,
          distanceKm: 0,
          congestion: 0,
          transportType: tripForm.transportType,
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
        })),
      };
      const existingTripId = editingTripId ?? createdDraftId.current;
      const saved = existingTripId
        ? await updateTrip(existingTripId, payload)
        : await createTrip(payload);
      const tripId = saved.trip.trip.id;
      if (!editingTripId) createdDraftId.current = tripId;

      await optimizeTrip(tripId, 1);
      navigate(`/planner?tripId=${tripId}&day=1`);
    } catch (saveError) {
      setOptimizeError(saveError instanceof Error ? saveError.message : t("setup.saveError"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="single-column-page setup-page">
      <PageHeader
        eyebrow={isEditMode ? t("setup.eyebrowEdit") : t("setup.eyebrowNew")}
        title={isEditMode ? t("setup.titleEdit") : t("setup.titleNew")}
        description={
          isEditMode
            ? t("setup.descEdit")
            : t("setup.descNew")
        }
      />

      {error ? <p className="form-feedback form-feedback--error">{error}</p> : null}

      <div className="setup-builder">
        <section className="planner-editor-card setup-basics">
          <div className="planner-section-title setup-basics__heading">
            <h2>{t("setup.basics")}</h2>
            {!showTripBasics && loadedTripId === editingTripId && !loadingTrip ? (
              <span className="planner-muted setup-basics__summary">
                {t("setup.basicsSummary", { title: tripForm.title, date: tripForm.startDate, days: tripForm.days })}
              </span>
            ) : null}
            {isEditMode ? (
              <button
                type="button"
                className="button button--secondary button--compact"
                aria-expanded={showTripBasics}
                aria-controls="setup-basics-fields"
                onClick={() => setShowTripBasics((current) => !current)}
              >
                {t(showTripBasics ? "common.collapse" : "common.edit")}
              </button>
            ) : null}
          </div>

          <div id="setup-basics-fields" className="setup-basics__content" hidden={!showTripBasics}>
            <div className="planner-field">
              <span>{t("setup.region")}</span>
              <div className="travel-region-grid">
                {travelRegionOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={
                      tripForm.travelRegion === option.value
                        ? "travel-region-card is-active"
                        : "travel-region-card"
                    }
                      onClick={() => {
                        setTripForm((current) => ({ ...current, travelRegion: option.value }));
                        setSuggestions([]);
                        setJourneyPointSuggestions([]);
                        setError("");
                      }}
                  >
                    <strong>{option.label}</strong>
                    <p>{option.description}</p>
                  </button>
                ))}
              </div>
              <p className="planner-field__hint">
                {t("setup.regionHint", { region: getTravelRegionLabel(tripForm.travelRegion) })}
                {activeProvider === "kakao"
                  ? ` ${t("setup.providerKakao")}`
                  : ` ${t("setup.providerGoogle")}`}
              </p>
            </div>

            <div className="planner-form setup-basics__fields">
              <label className="planner-field">
                <span>{t("setup.tripTitle")}</span>
                <input
                  value={tripForm.title}
                  onChange={(event) =>
                    setTripForm((current) => ({ ...current, title: event.target.value }))
                  }
                />
              </label>

              <label className="planner-field">
                <span>{t("setup.startDate")}</span>
                <input
                  type="date"
                  ref={startDateInput}
                  required
                  value={tripForm.startDate}
                  onChange={(event) =>
                    setTripForm((current) => ({ ...current, startDate: event.target.value }))
                  }
                />
              </label>

              <label className="planner-field">
                <span>{t("setup.days")}</span>
                <input
                  type="number"
                  min={1}
                  max={14}
                  value={tripForm.days}
                  onChange={(event) =>
                    setTripForm((current) => ({
                      ...current,
                      days: Math.max(1, Math.min(14, Math.floor(Number(event.target.value) || 1))),
                    }))
                  }
                />
              </label>

              <label className="planner-field">
                <span>{t("setup.lunch")}</span>
                <input
                  type="time"
                  value={tripForm.lunchTime}
                  onChange={(event) =>
                    setTripForm((current) => ({ ...current, lunchTime: event.target.value }))
                  }
                />
              </label>

              <label className="planner-field">
                <span>{t("setup.dinner")}</span>
                <input
                  type="time"
                  value={tripForm.dinnerTime}
                  onChange={(event) =>
                    setTripForm((current) => ({ ...current, dinnerTime: event.target.value }))
                  }
                />
              </label>

              <label className="planner-field">
                <span>{t("setup.transport")}</span>
                <select
                  value={tripForm.transportType}
                  onChange={(event) =>
                    setTripForm((current) => ({ ...current, transportType: event.target.value }))
                  }
                >
                  <option value="walk">{t("planner.mode.walk")}</option>
                  <option value="subway">{t("planner.mode.subway")}</option>
                  <option value="bus">{t("planner.mode.bus")}</option>
                  <option value="car">{t("planner.mode.car")}</option>
                  <option value="taxi">{t("planner.mode.taxi")}</option>
                </select>
              </label>
            </div>

            <div className="journey-point-card">
              <div className="journey-point-card__header">
                <div>
                  <strong>{t("setup.startTitle")}</strong>
                  <p>{t("setup.startHint")}</p>
                </div>
              </div>

              <label className="planner-field">
                <span>{t("setup.start")}</span>
                <div className="place-search-card__input">
                  <Search size={18} />
                  <input
                    value={journeyPointQuery}
                    placeholder={t("setup.startPlaceholder", { region: getTravelRegionLabel(tripForm.travelRegion) })}
                    onFocus={() => setJourneyPointField("start")}
                    onChange={(event) => handleJourneyPointInput("start", event.target.value)}
                  />
                </div>
              </label>

              {journeyPointField === "start" ? (
                <div className="journey-point-card__suggestions">
                  {searchingJourneyPoints ? (
                    <div className="place-suggestion-row__empty">{t("setup.startSearching")}</div>
                  ) : journeyPointSuggestions.length > 0 ? (
                    <div className="place-suggestion-row">
                      {journeyPointSuggestions.map((suggestion) => (
                        <button
                          key={suggestion.placeId}
                          type="button"
                          className="place-suggestion-card place-suggestion-card--compact"
                          onClick={() => handleSelectJourneyPoint("start", suggestion)}
                        >
                          <span className="place-suggestion-card__label">{t("setup.startSuggested")}</span>
                          <strong>{suggestion.title}</strong>
                          <p>{suggestion.subtitle || suggestion.description}</p>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="place-suggestion-row__empty">
                      {t("setup.startMinChars")}
                    </div>
                  )}
                </div>
              ) : null}

              {tripForm.startPoint ? (
                <div className="place-selected-card place-selected-card--compact">
                  <MapPin size={16} />
                  <div>
                    <strong>{tripForm.startPoint.name}</strong>
                    <p>{tripForm.startPoint.address}</p>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </section>

        <div className="setup-builder__grid">
          <section
            className="planner-editor-card setup-stop-editor"
            ref={stopEditor}
            tabIndex={-1}
            aria-labelledby="setup-stop-editor-title"
          >
            <div className="planner-section-title">
              <h2 id="setup-stop-editor-title">{editingStopId ? t("setup.editPlace") : t("setup.addPlace")}</h2>
              <div className="planner-inline-actions">
                {editingStopId ? (
                  <button type="button" className="button button--secondary" onClick={handleResetStopForm}>
                    {t("common.cancel")}
                  </button>
                ) : null}
                <button type="button" className="button button--primary" onClick={handleAddOrUpdateStop}>
                  <Plus size={16} />
                  {editingStopId ? t("setup.applyEdit") : t("setup.addToTrip")}
                </button>
              </div>
            </div>

            <div className="place-search-card">
              <label className="planner-field place-search-card__field">
                <span>{t("setup.placeSearch")}</span>
                <div className="place-search-card__input">
                  <Search size={18} />
                  <input
                    value={stopForm.name}
                    placeholder={getPlaceSearchPlaceholder(tripForm.travelRegion)}
                    onChange={(event) =>
                      {
                        setError("");
                        setStopForm((current) => ({
                          ...current,
                          placeId: "",
                          name: event.target.value,
                          address: "",
                          lat: null,
                          lng: null,
                          provider: null,
                          providerPlaceId: "",
                          phone: "",
                          websiteUrl: "",
                          providerUrl: "",
                          openingHours: [],
                        }));
                      }
                    }
                  />
                </div>
              </label>

              <div className="place-suggestion-row">
                {searchingPlaces ? (
                  <div className="place-suggestion-row__empty">{t("setup.placeSearching")}</div>
                ) : suggestions.length > 0 ? (
                  suggestions.map((suggestion) => (
                    <button
                      key={suggestion.placeId}
                      type="button"
                      className="place-suggestion-card"
                      onClick={() => handleSelectSuggestion(suggestion)}
                    >
                      <span className="place-suggestion-card__label">{t("setup.suggested")}</span>
                      <strong>{suggestion.title}</strong>
                      <p>{suggestion.subtitle || suggestion.description}</p>
                    </button>
                  ))
                ) : shouldShowBroadRegionHint(tripForm.travelRegion, stopForm.name) ? (
                  <div className="place-suggestion-row__empty">
                    {t("setup.broadHint")}
                  </div>
                ) : null}
              </div>

              {stopForm.address ? (
                <div className="place-selected-card">
                  <MapPin size={16} />
                  <div>
                    <strong>{stopForm.name}</strong>
                    <p>{stopForm.address}</p>
                  </div>
                  <select
                    className="place-category-chip"
                    value={stopForm.categoryKey}
                    aria-label={t("setup.category")}
                    onChange={(event) =>
                      setStopForm((current) => ({
                        ...current,
                        categoryKey: normalizePlaceCategoryKey(event.target.value),
                      }))
                    }
                  >
                    {editablePlaceCategories.map((categoryKey) => (
                      <option key={categoryKey} value={categoryKey}>
                        {CATEGORY_LABELS[categoryKey]}
                      </option>
                    ))}
                  </select>
                  {stopForm.placeId ? (
                    <button
                      type="button"
                      className="button button--ghost button--compact"
                      onClick={() => {
                        setSelectedPlaceId(stopForm.placeId);
                        setSelectedPlaceDetail(createLocalPlaceDetailFromForm(stopForm));
                      }}
                    >
                      {t("planner.stop.details")}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="planner-form planner-form--two-column">
              <div className="planner-field">
                <span>{t("setup.day")}</span>
                <StopDayChips
                  stop={stopForm}
                  days={dayNumbers}
                  onChange={(day) => setStopForm((current) => ({ ...current, ...selectStopDayKeepingTime(day) }))}
                />
              </div>

              <label className="planner-field">
                <span>{t("setup.visitTime")}</span>
                <div className="visit-time-mode">
                  <button
                    type="button"
                    aria-pressed={stopForm.visitTimeMode === "auto"}
                    className={
                      stopForm.visitTimeMode === "auto"
                        ? "visit-time-mode__button is-active"
                        : "visit-time-mode__button"
                    }
                    onClick={() => setStopForm((current) => ({ ...current, visitTimeMode: "auto", timeLocked: 0 }))}
                  >
                    {t("setup.auto")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={stopForm.visitTimeMode === "manual"}
                    className={
                      stopForm.visitTimeMode === "manual"
                        ? "visit-time-mode__button is-active"
                        : "visit-time-mode__button"
                    }
                    onClick={() => setStopForm((current) => ({ ...current, visitTimeMode: "manual" }))}
                  >
                    {t("setup.manual")}
                  </button>
                </div>
                {stopForm.visitTimeMode === "manual" ? (
                  <input
                    type="time"
                    value={stopForm.time}
                    onChange={(event) => setStopForm((current) => ({ ...current, time: event.target.value }))}
                  />
                ) : (
                  <p className="planner-field__hint">{t("setup.autoHint")}</p>
                )}
              </label>

              <label className="planner-field">
                <span>{t("setup.stay")}</span>
                <input
                  type="number"
                  min={0}
                  value={stopForm.stayMinutes}
                  onChange={(event) =>
                    setStopForm((current) => ({
                      ...current,
                      stayMinutes: Math.max(0, Number(event.target.value) || 0),
                    }))
                  }
                />
              </label>
            </div>

            <label className="planner-checkbox">
              <input
                type="checkbox"
                checked={stopForm.forked}
                onChange={(event) => setStopForm((current) => ({ ...current, forked: event.target.checked }))}
              />
              <span>{t("setup.markForked")}</span>
            </label>
          </section>

          <section className="planner-editor-card setup-stop-list">
            <div className="planner-section-title">
              <h2>{t("setup.tripPlaces")}</h2>
              <span className="planner-muted">{loadingTrip ? t("common.loading") : t("setup.registered", { count: sortedStops.length })}</span>
            </div>

            {tripForm.startPoint ? (
              <JourneyAnchorCard title={tripForm.startPoint.name} address={tripForm.startPoint.address} />
            ) : null}
            {loadingTrip ? null : sortedStops.length === 0 ? (
              <div className="planner-empty">
                <strong>{t("setup.noPlaces")}</strong>
                <p>{t("setup.noPlacesHint")}</p>
              </div>
            ) : (
              <div className="setup-day-groups">
                {dayGroups.map(({ day, stops, fixedCount }) => {
                  const expanded = isSetupDayOpen(stops.length, expandedDays.get(day));
                  const groupId = `setup-day-${day ?? "auto"}`;
                  const legs = expanded ? buildTimelineLegs(stops, savedSegments, [], unscheduledIds) : [];
                  return (
                    <section key={day ?? "auto"} className="setup-day-group">
                      <h3>
                        <button
                          type="button"
                          className="setup-day-group__toggle"
                          aria-expanded={expanded}
                          aria-controls={groupId}
                          onClick={() => setDayExpanded(day, !expanded)}
                        >
                          <ChevronDown size={16} aria-hidden="true" />
                          <span>{day === undefined ? t("setup.automaticDayGroup") : t("setup.dayN", { day })}</span>
                          <span className="planner-muted">
                            {t("planner.placeCount", { count: stops.length })} · {t("setup.fixedCount", { count: fixedCount })}
                          </span>
                        </button>
                      </h3>
                      <div id={groupId} className="setup-day-group__stops" hidden={!expanded}>
                        {expanded && stops.map((stop, index) => (
                          <TimelineStopCard
                            key={stop.id}
                            stop={stop}
                            index={index + 1}
                            last={index === stops.length - 1}
                            moveMinutes={legs[index].travelMinutes}
                            unscheduled={unscheduledIds.includes(stop.id)}
                            editing={editingStopId === stop.id}
                            onEdit={handleEditStop}
                            onDelete={handleDeleteStop}
                            renderTime={(label) => (
                              <StopSchedulePopover
                                stop={stop}
                                days={dayNumbers}
                                onDayChange={(day) => handleStopDayChange(stop, day)}
                                onLockChange={(locked) => handleStopTimeLockChange(stop, locked)}
                                onTimeChange={(time) => handleStopTimeChange(stop, time)}
                              >
                                {label}
                              </StopSchedulePopover>
                            )}
                          />
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </section>
        </div>
        <div className="setup-builder__footer">
          {optimizeError ? <p className="form-feedback form-feedback--error" role="alert">{optimizeError}</p> : null}
          <button
            type="button"
            className="button button--primary"
            onClick={handleOptimize}
            disabled={submitting || loadingTrip || Boolean(editingTripId && editingTripId !== loadedTripId)}
          >
            {t(submitting ? "setup.optimizing" : "setup.optimize")}
            <ArrowRight size={16} />
          </button>
        </div>
      </div>
      <PlaceDetailSheet
        placeId={selectedPlaceId}
        open={Boolean(selectedPlaceId)}
        providedPlace={selectedPlaceDetail}
        onClose={() => {
          setSelectedPlaceId(null);
          setSelectedPlaceDetail(null);
        }}
      />
    </div>
  );
}
