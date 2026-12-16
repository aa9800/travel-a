import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useSearchParams } from "react-router-dom";
import { normalizePlaceCategoryKey } from "./placeCategories";
import { getStopOrderInDay } from "./setupStopGroups.ts";
import { createDefaultStopForm, type SetupPlannerStop, type StopFormState } from "./setupStopForm.ts";
import { mapStopPreview } from "./setupStopPreview.ts";
import { selectStopDay } from "./stopDaySelection.ts";

const COMMUNITY_PARAMS = [
  "communityPlaceId",
  "communityPlaceName",
  "communityPlaceAddress",
  "communityPlaceCategoryKey",
  "communityPlaceLat",
  "communityPlaceLng",
  "communityPlaceDayNumber",
] as const;

/**
 * Adds the place passed by the community page in `?communityPlace*=` to the setup stops once
 * (after the edited trip has loaded), then removes those parameters from the URL.
 */
export function useCommunityPlaceInjection({
  editingTripId,
  loadedTripId,
  days,
  transportType,
  setPlannedStops,
}: {
  editingTripId: string | null;
  loadedTripId: string | null;
  days: number;
  transportType: string;
  setPlannedStops: Dispatch<SetStateAction<SetupPlannerStop[]>>;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const communityPlaceId = searchParams.get("communityPlaceId");
  const communityPlaceName = searchParams.get("communityPlaceName") ?? "";
  const communityPlaceAddress = searchParams.get("communityPlaceAddress") ?? "";
  const communityPlaceCategoryKey =
    (searchParams.get("communityPlaceCategoryKey") as StopFormState["categoryKey"] | null) ??
    "activity";
  const communityPlaceLat = searchParams.get("communityPlaceLat");
  const communityPlaceLng = searchParams.get("communityPlaceLng");
  const communityPlaceDayNumber = searchParams.get("communityPlaceDayNumber");
  const [injectedCommunityPlaceId, setInjectedCommunityPlaceId] = useState<string | null>(null);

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
        ? Math.max(1, Math.min(days, Number(communityPlaceDayNumber) || 1))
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
        categoryKey: normalizePlaceCategoryKey(communityPlaceCategoryKey),
        ...selectStopDay(requestedDayNumber),
        lat: communityPlaceLat ? Number(communityPlaceLat) : null,
        lng: communityPlaceLng ? Number(communityPlaceLng) : null,
      };

      return [
        ...current,
        mapStopPreview(
          form,
          transportType,
          current.length,
          getStopOrderInDay(current, form, days),
          injectedId,
        ),
      ];
    });

    setInjectedCommunityPlaceId(communityPlaceId);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const name of COMMUNITY_PARAMS) next.delete(name);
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
    transportType,
  ]);
}
