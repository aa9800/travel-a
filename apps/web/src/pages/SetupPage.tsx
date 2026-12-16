import { useMemo, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { translate, useT } from "@/i18n/LanguageProvider";
import { PageHeader } from "@/components/PageHeader";
import { PlaceDetailSheet } from "@/components/places/PlaceDetailSheet";
import { PlaceSearchPanel } from "@/components/setup/PlaceSearchPanel";
import { SetupStartPointCard } from "@/components/setup/SetupStartPointCard";
import { SetupStopEditor } from "@/components/setup/SetupStopEditor";
import { SetupStopList } from "@/components/setup/SetupStopList";
import { SetupTripBasics } from "@/components/setup/SetupTripBasics";
import { fetchPlaceDetailsByRegion, type PlaceSuggestion } from "@/lib/mapProvider";
import type { PlaceDetail } from "@/lib/placesApi";
import { getSetupDayGroups, getStopOrderInDay } from "@/lib/setupStopGroups";
import {
  createDefaultStopForm,
  mapFormFromStop,
  withSearchQuery,
  withSelectedPlace,
  type SetupPlannerStop,
  type StopFormState,
} from "@/lib/setupStopForm";
import { createLocalPlaceDetailFromForm, mapStopPreview } from "@/lib/setupStopPreview";
import { applyStopSchedule, findStopMissingReservationTime, stopDayChange } from "@/lib/setupStopSchedule";
import { createSetupTripForm } from "@/lib/setupTripForm";
import { getStopDisplayDay } from "@/lib/stopDaySelection";
import { useCommunityPlaceInjection } from "@/lib/useCommunityPlaceInjection";
import { useJourneyPointSearch } from "@/lib/useJourneyPointSearch";
import { usePlaceSuggestions } from "@/lib/usePlaceSuggestions";
import { useSetupSubmit } from "@/lib/useSetupSubmit";
import { useSetupTripLoader } from "@/lib/useSetupTripLoader";

export function SetupPage() {
  const t = useT();
  const [searchParams] = useSearchParams();
  const editingTripId = searchParams.get("tripId");
  const isEditMode = Boolean(editingTripId);
  const [tripForm, setTripForm] = useState(() => createSetupTripForm(translate("setup.defaultTitle")));
  const [stopForm, setStopForm] = useState<StopFormState>(createDefaultStopForm());
  const [plannedStops, setPlannedStops] = useState<SetupPlannerStop[]>([]);
  const [editingStopId, setEditingStopId] = useState<string | null>(null);
  const [showTripBasics, setShowTripBasics] = useState(!editingTripId);
  const [expandedDays, setExpandedDays] = useState(new Map<number | undefined, boolean>());
  const startDateInput = useRef<HTMLInputElement>(null);
  const stopEditor = useRef<HTMLElement>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [selectedPlaceDetail, setSelectedPlaceDetail] = useState<PlaceDetail | null>(null);
  const [error, setError] = useState("");
  const [optimizeError, setOptimizeError] = useState("");

  const journey = useJourneyPointSearch(
    tripForm.travelRegion,
    (startPoint) => setTripForm((current) => ({ ...current, startPoint })),
    setError,
  );
  const search = usePlaceSuggestions(stopForm.name, tripForm.travelRegion, tripForm.startPoint, setError);
  const { savedSegments, unscheduledIds, loadingTrip, loadedTripId } = useSetupTripLoader({
    editingTripId,
    onStart: (tripId) => {
      setShowTripBasics(!tripId);
      setExpandedDays(new Map());
      if (tripId) return;
      setTripForm(createSetupTripForm(translate("setup.defaultTitle")));
      setStopForm(createDefaultStopForm());
      setPlannedStops([]);
      journey.setQuery("");
    },
    onLoaded: (trip) => {
      setTripForm(trip.tripForm);
      setPlannedStops(trip.stops);
      setStopForm(createDefaultStopForm());
      journey.setQuery(trip.startPointName);
    },
    setError,
  });
  useCommunityPlaceInjection({
    editingTripId,
    loadedTripId,
    days: tripForm.days,
    transportType: tripForm.transportType,
    setPlannedStops,
  });

  const dayNumbers = Array.from({ length: tripForm.days }, (_, index) => index + 1);
  const dayGroups = useMemo(
    () => getSetupDayGroups(plannedStops, tripForm.days),
    [plannedStops, tripForm.days],
  );
  const sortedStops = dayGroups.flatMap(({ stops }) => stops);

  const { submitting, blocked, handleOptimize } = useSetupSubmit({
    editingTripId,
    loadedTripId,
    loadingTrip,
    tripForm,
    stops: sortedStops,
    editingStop: Boolean(editingStopId),
    pendingStopName: stopForm.name,
    setOptimizeError,
    onMissingStartDate: () => {
      setShowTripBasics(true);
      requestAnimationFrame(() => startDateInput.current?.focus());
    },
  });

  function setDayExpanded(day: number | undefined, expanded: boolean) {
    setExpandedDays((current) => new Map(current).set(day, expanded));
  }

  function handleAddOrUpdateStop() {
    if (!stopForm.name.trim()) {
      setError(t("setup.nameRequired"));
      return;
    }
    if (findStopMissingReservationTime([stopForm])) {
      setError(t("setup.reservationTimeRequired", { name: stopForm.name.trim() }));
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
    search.clearSuggestions();
  }

  async function handleSelectSuggestion(suggestion: PlaceSuggestion) {
    try {
      const details = await fetchPlaceDetailsByRegion(tripForm.travelRegion, suggestion.placeId);

      setStopForm((current) => withSelectedPlace(current, details, suggestion));
      search.clearSuggestions();
      setError("");
    } catch (selectError) {
      setError(selectError instanceof Error ? selectError.message : t("setup.selectError"));
    }
  }

  function handleEditStop(stop: SetupPlannerStop) {
    setEditingStopId(stop.id);
    setStopForm(mapFormFromStop(stop));
    search.clearSuggestions();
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
    search.clearSuggestions();
    setOptimizeError("");
  }

  function handleStopScheduleChange(stop: SetupPlannerStop, change: ReturnType<typeof stopDayChange>) {
    setPlannedStops((current) => applyStopSchedule(current, stop.id, change, tripForm.days));
    setDayExpanded(getStopDisplayDay({ ...stop, ...change }, tripForm.days), true);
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
        <SetupTripBasics
          tripForm={tripForm}
          setTripForm={setTripForm}
          isEditMode={isEditMode}
          expanded={showTripBasics}
          showSummary={!showTripBasics && loadedTripId === editingTripId && !loadingTrip}
          onToggle={() => setShowTripBasics((current) => !current)}
          onRegionChange={(travelRegion) => {
            setTripForm((current) => ({ ...current, travelRegion }));
            search.clearSuggestions();
            journey.clearSuggestions();
            setError("");
          }}
          startDateInput={startDateInput}
          startPointCard={<SetupStartPointCard tripForm={tripForm} journey={journey} />}
        />

        <div className="setup-builder__grid">
          <SetupStopEditor
            sectionRef={stopEditor}
            editing={Boolean(editingStopId)}
            stopForm={stopForm}
            setStopForm={setStopForm}
            dayNumbers={dayNumbers}
            onCancel={handleResetStopForm}
            onSubmit={handleAddOrUpdateStop}
            searchPanel={
              <PlaceSearchPanel
                stopForm={stopForm}
                setStopForm={setStopForm}
                region={tripForm.travelRegion}
                search={search}
                onQueryChange={(name) => {
                  setError("");
                  setStopForm((current) => withSearchQuery(current, name));
                }}
                onSelectSuggestion={handleSelectSuggestion}
                onOpenDetail={() => {
                  setSelectedPlaceId(stopForm.placeId);
                  setSelectedPlaceDetail(createLocalPlaceDetailFromForm(stopForm));
                }}
              />
            }
          />

          <SetupStopList
            loadingTrip={loadingTrip}
            startPoint={tripForm.startPoint}
            dayGroups={dayGroups}
            stopCount={sortedStops.length}
            expandedDays={expandedDays}
            savedSegments={savedSegments}
            unscheduledIds={unscheduledIds}
            editingStopId={editingStopId}
            dayNumbers={dayNumbers}
            onDayExpandedChange={setDayExpanded}
            onEdit={handleEditStop}
            onDelete={handleDeleteStop}
            onScheduleChange={handleStopScheduleChange}
            onTimeChange={handleStopTimeChange}
          />
        </div>
        <div className="setup-builder__footer">
          {optimizeError ? <p className="form-feedback form-feedback--error" role="alert">{optimizeError}</p> : null}
          <p className="planner-field__hint">{t("setup.optimizeHint")}</p>
          <button
            type="button"
            className="button button--primary"
            onClick={handleOptimize}
            disabled={blocked}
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
