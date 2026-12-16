import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useT } from "@/i18n/LanguageProvider";
import type { SetupPlannerStop } from "./setupStopForm.ts";
import { buildSetupStopsPayload, findSetupSubmitIssue } from "./setupSubmit.ts";
import { buildSetupTripPayload, type TripFormState } from "./setupTripForm.ts";
import { getTravelRegionLabel } from "./travelRegion";
import { createTrip, optimizeTrip, updateTrip } from "./tripsApi";

function deriveTripDestination(
  tripForm: Pick<TripFormState, "startPoint" | "travelRegion">,
  stops: readonly SetupPlannerStop[],
) {
  return (
    tripForm.startPoint?.name?.trim() ||
    stops[0]?.name?.trim() ||
    getTravelRegionLabel(tripForm.travelRegion)
  );
}

/**
 * [Optimize]: checks the form, saves the trip (a new trip is created once, then updated) and
 * opens the optimized planner.
 */
export function useSetupSubmit({
  editingTripId,
  loadedTripId,
  loadingTrip,
  tripForm,
  stops,
  editingStop,
  pendingStopName,
  setOptimizeError,
  onMissingStartDate,
}: {
  editingTripId: string | null;
  loadedTripId: string | null;
  loadingTrip: boolean;
  tripForm: TripFormState;
  stops: readonly SetupPlannerStop[];
  editingStop: boolean;
  pendingStopName: string;
  setOptimizeError: (message: string) => void;
  onMissingStartDate: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const createdDraftId = useRef<string | null>(null);
  const blocked = submitting || loadingTrip || Boolean(editingTripId && editingTripId !== loadedTripId);

  useEffect(() => {
    createdDraftId.current = null;
  }, [editingTripId]);

  async function handleOptimize() {
    if (blocked) return;
    const issue = findSetupSubmitIssue({
      startDate: tripForm.startDate,
      editingStop,
      pendingStopName,
      stops,
      days: tripForm.days,
    });
    if (issue) {
      if (issue.missingStartDate) onMissingStartDate();
      setOptimizeError(t(issue.key, issue.params));
      return;
    }

    setSubmitting(true);
    setOptimizeError("");

    try {
      const destination = deriveTripDestination(tripForm, stops);
      const payload = {
        ...buildSetupTripPayload(tripForm, destination),
        stops: buildSetupStopsPayload(stops, tripForm.days, tripForm.transportType),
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

  return { submitting, blocked, handleOptimize };
}
