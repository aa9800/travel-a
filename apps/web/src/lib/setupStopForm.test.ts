import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDefaultStopForm,
  isBroadRegionQuery,
  mapFormFromStop,
  withSearchQuery,
  withSelectedPlace,
  type SetupPlannerStop,
} from "./setupStopForm.ts";

const savedStop: SetupPlannerStop = {
  id: "s1",
  placeId: "p1",
  name: "Museum",
  category: "Attraction",
  categoryKey: "attraction",
  address: "1 Main St",
  lat: 37.5,
  lng: 127,
  time: "자동 배정",
  congestion: 0,
  stayMinutes: 90,
  travelMinutes: 0,
  dayNumber: 2,
  dayLocked: 1,
  position: { x: 0, y: 0 },
};

test("a new stop form has no place, an automatic day and an automatic visit time", () => {
  const form = createDefaultStopForm();
  assert.equal(form.name, "");
  assert.equal(form.visitTimeMode, "auto");
  assert.equal(form.time, "10:00");
  assert.equal(form.stayMinutes, 60);
  assert.equal(form.dayNumber, undefined);
  assert.equal(form.dayLocked, 0);
});

test("only an exact city or district name of two or more letters counts as a broad query", () => {
  assert.equal(isBroadRegionQuery(" 서울 "), true);
  assert.equal(isBroadRegionQuery("서울역"), false);
  assert.equal(isBroadRegionQuery("서"), false);
});

test("typing a new query drops the selected place but keeps the schedule fields", () => {
  const selected = { ...createDefaultStopForm(), placeId: "p1", address: "x", lat: 1, lng: 2, stayMinutes: 30 };
  const typed = withSearchQuery(selected, "Cafe");
  assert.equal(typed.name, "Cafe");
  assert.equal(typed.placeId, "");
  assert.equal(typed.address, "");
  assert.equal(typed.lat, null);
  assert.equal(typed.stayMinutes, 30);
});

test("a picked suggestion fills the place and falls back to the suggestion title and category", () => {
  const form = withSelectedPlace(
    createDefaultStopForm(),
    { placeId: "k1", provider: "kakao", providerPlaceId: "k1", name: "", address: "Addr", lat: 1, lng: 2 },
    { placeId: "k1", title: "Title", subtitle: "", description: "", categoryKey: "cafe" },
  );
  assert.equal(form.name, "Title");
  assert.equal(form.categoryKey, "cafe");
  assert.equal(form.phone, "");
  assert.deepEqual(form.openingHours, []);
});

test("editing an automatic stop shows the default manual time; a locked stop keeps its time", () => {
  assert.equal(mapFormFromStop(savedStop).time, "10:00");
  assert.equal(mapFormFromStop(savedStop).visitTimeMode, "auto");
  const locked = mapFormFromStop({ ...savedStop, time: "14:30", timeLocked: 1 });
  assert.equal(locked.time, "14:30");
  assert.equal(locked.visitTimeMode, "manual");
  assert.equal(mapFormFromStop(savedStop).dayNumber, 2);
});

test("a locked stop saved as a lodging reopens with a usable manual time", () => {
  // The preview shows a lodging as "자동 배정" while its lock stays on, so reopening it as a
  // regular place must not put that label into the time input.
  const form = mapFormFromStop({ ...savedStop, categoryKey: "lodging" as const, time: "자동 배정", timeLocked: 1, visitTimeMode: "manual" });
  assert.equal(form.time, "10:00");
});

test("an out-of-range clock value never reaches the time input", () => {
  for (const time of ["24:00", "12:60", "25:30"]) {
    assert.equal(mapFormFromStop({ ...savedStop, time, timeLocked: 1, visitTimeMode: "manual" }).time, "10:00");
  }
});
