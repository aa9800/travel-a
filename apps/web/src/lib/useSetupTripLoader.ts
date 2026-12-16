import { useEffect, useState } from "react";
import { translate, useT } from "@/i18n/LanguageProvider";
import type { SetupPlannerStop } from "./setupStopForm.ts";
import { createSetupTripForm, type TripFormState } from "./setupTripForm.ts";
import { fetchTripDetail, type PlannerRouteSegment } from "./tripsApi";

export type LoadedSetupTrip = {
  tripForm: TripFormState;
  stops: SetupPlannerStop[];
  startPointName: string;
};

/**
 * Loads every day of `?tripId=` for editing. `onStart` runs on each tripId change (null for a
 * new trip, which the page resets), `onLoaded` once the trip arrives.
 */
export function useSetupTripLoader({
  editingTripId,
  onStart,
  onLoaded,
  setError,
}: {
  editingTripId: string | null;
  onStart: (editingTripId: string | null) => void;
  onLoaded: (trip: LoadedSetupTrip) => void;
  setError: (message: string) => void;
}) {
  const t = useT();
  const [savedSegments, setSavedSegments] = useState<PlannerRouteSegment[]>([]);
  const [unscheduledIds, setUnscheduledIds] = useState<string[]>([]);
  const [loadingTrip, setLoadingTrip] = useState(false);
  const [loadedTripId, setLoadedTripId] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function loadTripForEdit() {
      onStart(editingTripId);
      if (!editingTripId) {
        setSavedSegments([]);
        setUnscheduledIds([]);
        setLoadingTrip(false);
        setLoadedTripId(null);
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

        onLoaded({
          tripForm: createSetupTripForm(
            translate("setup.defaultTitle"), firstDay.tripConfig, allStops[0]?.transportType,
          ),
          stops: allStops.map((stop) => ({ ...stop, visitTimeMode: stop.timeLocked === 1 ? "manual" : "auto" })),
          startPointName: firstDay.tripConfig.startPoint?.name ?? "",
        });
        setSavedSegments(allDetails.flatMap(({ routeSegments }) => routeSegments));
        setUnscheduledIds(firstDay.unscheduled?.stopIds ?? []);
        setLoadedTripId(editingTripId);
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

  return { savedSegments, unscheduledIds, loadingTrip, loadedTripId };
}
