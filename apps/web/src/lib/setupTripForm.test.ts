import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSetupTripPayload, createSetupTripForm } from "./setupTripForm.ts";

test("loads and submits the existing trip's calendar date until the user changes it", () => {
  const form = createSetupTripForm("New trip", {
    title: "Existing trip",
    destination: "Seoul",
    startDate: "2027-01-04",
    days: 3,
    lunchTime: "12:00",
    dinnerTime: "18:30",
    tags: [],
    travelRegion: "korea",
    startPoint: null,
    endPoint: null,
  });

  assert.equal(buildSetupTripPayload(form, "Seoul").startDate, "2027-01-04");
  assert.equal(buildSetupTripPayload({ ...form, startDate: "2027-01-05" }, "Seoul").startDate, "2027-01-05");
});
