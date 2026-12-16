import assert from "node:assert/strict";
import { test } from "node:test";
import { getTravelLeg, haversineDistanceKm } from "../src/modules/routing/travelEstimate.js";

test("travel estimate: haversine handles identical and antipodal coordinates without NaN", () => {
  const p = { lat: 37.5665, lng: 126.978 };
  assert.equal(haversineDistanceKm(p, p), 0);
  const antipode = { lat: -37.5665, lng: -53.022 };
  const dist = haversineDistanceKm(p, antipode);
  assert.ok(Number.isFinite(dist) && dist > 19900 && dist < 20100);
});

test("travel estimate: transport mode speeds differentiate walk, bus, subway, and car", () => {
  const from = { lat: 37.5445, lng: 127.0447 };
  const near = { lat: 37.54451, lng: 127.04471 };
  assert.equal(getTravelLeg(from, near, "car").minutes, 0);

  const far = { lat: 37.62, lng: 127.15 }; // ~12.5km
  const walk = getTravelLeg(from, far, "walk");
  const bus = getTravelLeg(from, far, "bus");
  const subway = getTravelLeg(from, far, "subway");
  const car = getTravelLeg(from, far, "car");

  assert.ok(walk.minutes > bus.minutes);
  assert.ok(bus.minutes > subway.minutes);
  assert.ok(car.distanceKm > 10);

  const veryShort = { lat: 37.5465, lng: 127.0467 }; // ~0.28km
  assert.equal(getTravelLeg(from, veryShort, "car").kind, "walk");
});

test("travel estimate: short (<20m) distinct coordinates preserve positive distanceKm", () => {
  const from = { lat: 37.5445, lng: 127.0447 };
  const near = { lat: 37.54463, lng: 127.0447 }; // ~14m
  const leg = getTravelLeg(from, near, "walk");
  assert.ok(leg.distanceKm > 0, `expected positive distanceKm, got ${leg.distanceKm}`);
});
