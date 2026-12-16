import type { PlannerTripConfig, TripPayload } from "./tripsApi";

export type TripFormState = Pick<
  PlannerTripConfig,
  "title" | "startDate" | "days" | "lunchTime" | "dinnerTime" | "travelRegion" | "startPoint"
> & {
  transportType: string;
};

export function createSetupTripForm(
  defaultTitle: string,
  trip?: PlannerTripConfig,
  transportType = "walk",
): TripFormState {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");

  return {
    title: trip?.title ?? defaultTitle,
    startDate: trip?.startDate ?? `${today.getFullYear()}-${month}-${day}`,
    days: trip?.days ?? 1,
    lunchTime: trip?.lunchTime ?? "12:00",
    dinnerTime: trip?.dinnerTime ?? "18:30",
    transportType,
    travelRegion: trip?.travelRegion ?? "korea",
    startPoint: trip?.startPoint ?? null,
  };
}

export function buildSetupTripPayload(form: TripFormState, destination: string): TripPayload {
  return {
    title: form.title.trim(),
    destination,
    startDate: form.startDate,
    days: form.days,
    lunchTime: form.lunchTime,
    dinnerTime: form.dinnerTime,
    tags: [],
    travelRegion: form.travelRegion,
    startPoint: form.startPoint,
    endPoint: null,
  };
}
