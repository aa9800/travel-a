import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDuration } from "./duration.ts";

test("formats minutes under an hour", () => {
  assert.equal(formatDuration(45, "ko"), "45분");
  assert.equal(formatDuration(45, "en"), "45 min");
});

test("formats hours and minutes", () => {
  assert.equal(formatDuration(400, "ko"), "6시간 40분");
  assert.equal(formatDuration(400, "en"), "6 h 40 min");
});

test("drops zero minutes on whole hours", () => {
  assert.equal(formatDuration(120, "ko"), "2시간");
  assert.equal(formatDuration(60, "en"), "1 h");
});

test("shows zero as zero minutes", () => {
  assert.equal(formatDuration(0, "ko"), "0분");
  assert.equal(formatDuration(0, "en"), "0 min");
});

test("rounds fractions and clamps bad input to zero", () => {
  assert.equal(formatDuration(59.6, "ko"), "1시간");
  assert.equal(formatDuration(12.4, "en"), "12 min");
  assert.equal(formatDuration(-5, "ko"), "0분");
  assert.equal(formatDuration(Number.NaN, "en"), "0 min");
});
