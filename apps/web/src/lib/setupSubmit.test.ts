import assert from "node:assert/strict";
import { test } from "node:test";
import type { SetupPlannerStop } from "./setupStopForm.ts";
import { buildSetupStopsPayload, findSetupSubmitIssue } from "./setupSubmit.ts";

const stop: SetupPlannerStop = {
  id: "s1",
  name: "Museum",
  category: "Attraction",
  categoryKey: "attraction",
  time: "자동 배정",
  congestion: 3,
  stayMinutes: 90,
  travelMinutes: 12,
  dayNumber: 2,
  dayLocked: 1,
  position: { x: 0, y: 0 },
  visitTimeMode: "auto",
};
const ready = { startDate: "2027-01-04", editingStop: false, pendingStopName: "", stops: [stop], days: 3 };

test("optimize needs a start date first, then no unfinished stop edit", () => {
  assert.deepEqual(findSetupSubmitIssue({ ...ready, startDate: "", editingStop: true }), {
    key: "setup.needStartDate",
    missingStartDate: true,
  });
  assert.deepEqual(findSetupSubmitIssue({ ...ready, editingStop: true }), { key: "setup.pendingStopEdit" });
  assert.deepEqual(findSetupSubmitIssue({ ...ready, pendingStopName: " Cafe " }), { key: "setup.pendingNewStop" });
  assert.equal(findSetupSubmitIssue({ ...ready, pendingStopName: "  " }), null);
});

test("optimize needs a stop, every fixed day inside the trip and every reservation timed", () => {
  assert.deepEqual(findSetupSubmitIssue({ ...ready, stops: [] }), { key: "setup.needStop" });
  assert.deepEqual(findSetupSubmitIssue({ ...ready, days: 1 }), {
    key: "setup.lockedDayOutOfRange",
    params: { name: "Museum" },
  });
  assert.deepEqual(findSetupSubmitIssue({ ...ready, stops: [{ ...stop, timeLocked: 1, time: "자동 배정" }] }), {
    key: "setup.reservationTimeRequired",
    params: { name: "Museum" },
  });
  assert.equal(findSetupSubmitIssue(ready), null);
});

test("the saved stops carry display order, the trip's transport and a default time when automatic", () => {
  const manual = { ...stop, id: "s2", time: "15:00", visitTimeMode: "manual" as const, timeLocked: 1 as const, forked: true };
  assert.deepEqual(buildSetupStopsPayload([stop, manual], 3, "car"), [
    {
      id: "s1",
      dayNumber: 2,
      dayLocked: 1,
      timeLocked: 0,
      name: "Museum",
      categoryKey: "attraction",
      time: "10:00",
      stayMinutes: 90,
      travelMinutes: 0,
      distanceKm: 0,
      congestion: 0,
      transportType: "car",
      stopOrder: 1,
      forked: false,
      address: "",
      lat: null,
      lng: null,
      provider: undefined,
      providerPlaceId: undefined,
      phone: undefined,
      websiteUrl: undefined,
      providerUrl: undefined,
      openingHours: undefined,
    },
    {
      id: "s2",
      dayNumber: 2,
      dayLocked: 1,
      timeLocked: 1,
      name: "Museum",
      categoryKey: "attraction",
      time: "15:00",
      stayMinutes: 90,
      travelMinutes: 0,
      distanceKm: 0,
      congestion: 0,
      transportType: "car",
      stopOrder: 2,
      forked: true,
      address: "",
      lat: null,
      lng: null,
      provider: undefined,
      providerPlaceId: undefined,
      phone: undefined,
      websiteUrl: undefined,
      providerUrl: undefined,
      openingHours: undefined,
    },
  ]);
});

test("a lodging left in manual time mode is saved with the automatic default time and no lock", () => {
  const lodging = { ...stop, categoryKey: "lodging" as const, visitTimeMode: "manual" as const, timeLocked: 1 as const, time: "09:00" };
  const [saved] = buildSetupStopsPayload([lodging], 3, "walk");
  assert.equal(saved.time, "10:00");
  assert.equal(saved.timeLocked, 0);
  const [visit] = buildSetupStopsPayload([{ ...lodging, categoryKey: "restaurant" as const }], 3, "walk");
  assert.equal(visit.time, "09:00");
  assert.equal(visit.timeLocked, 1);
});
