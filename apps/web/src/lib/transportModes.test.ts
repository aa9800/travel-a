import assert from "node:assert/strict";
import { test } from "node:test";
import { getTransportModeKey, TRANSPORT_MODES } from "./transportModes.ts";

test("every offered mode maps to its planner.mode label key", () => {
  for (const mode of TRANSPORT_MODES) assert.equal(getTransportModeKey(mode, null), `planner.mode.${mode}`);
});

test("an unknown or missing mode gives the caller's fallback", () => {
  assert.equal(getTransportModeKey("ferry", null), null);
  assert.equal(getTransportModeKey(undefined, null), null);
  assert.equal(getTransportModeKey("ferry", "planner.mode.other"), "planner.mode.other");
});
