import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOpeningHours } from "../lib/openingHours.mjs";

const spans = (result, weekday) =>
  result.filter((row) => row.weekday === weekday).map((row) => [row.open, row.close]);

test("weekday ranges and lists", () => {
  const result = parseOpeningHours("Mo-Fr 11:00-21:00; Sa,Su 10:00-22:00");
  for (let day = 0; day <= 4; day += 1) assert.deepEqual(spans(result, day), [[660, 1260]]);
  assert.deepEqual(spans(result, 5), [[600, 1320]]);
  assert.deepEqual(spans(result, 6), [[600, 1320]]);
});

test("break time gives two spans for the day", () => {
  const result = parseOpeningHours("Mo-Su 11:30-15:00,17:00-22:00");
  assert.deepEqual(spans(result, 2), [[690, 900], [1020, 1320]]);
  assert.equal(result.length, 14);
});

test("24/7 and the free-text 24시간", () => {
  for (const text of ["24/7", "24시간"]) {
    const result = parseOpeningHours(text);
    assert.equal(result.length, 7);
    assert.deepEqual(spans(result, 6), [[0, 1440]]);
  }
});

test("past midnight closes after 1440, written either way", () => {
  assert.deepEqual(spans(parseOpeningHours("Fr 18:00-02:00"), 4), [[1080, 1560]]);
  assert.deepEqual(spans(parseOpeningHours("Fr 18:00-26:00"), 4), [[1080, 1560]]);
  assert.deepEqual(spans(parseOpeningHours("Mo-Su 00:00-24:00"), 0), [[0, 1440]]);
});

test("off removes days named earlier; unnamed days are closed", () => {
  const result = parseOpeningHours("Mo-Su 10:00-20:00; Tu off");
  assert.deepEqual(spans(result, 1), []);
  assert.deepEqual(spans(result, 0), [[600, 1200]]);
  const weekdaysOnly = parseOpeningHours("Mo-Fr 09:00-18:00");
  assert.deepEqual(spans(weekdaysOnly, 5), []);
});

test("PH rules are ignored, PH in a list is dropped", () => {
  const result = parseOpeningHours("Mo-Fr 09:00-18:00; PH off");
  assert.equal(result.length, 5);
  assert.deepEqual(spans(parseOpeningHours("Sa,Su,PH 10:00-20:00"), 5), [[600, 1200]]);
});

test("comma between rules adds days, wrapping ranges and loose spacing", () => {
  const result = parseOpeningHours("Mo-Fr 10:00-20:00, Sa 10:00-15:00");
  assert.deepEqual(spans(result, 5), [[600, 900]]);
  assert.deepEqual(spans(result, 6), []);
  const wrap = parseOpeningHours("Fr-Mo 12:00 - 23:00");
  assert.deepEqual(wrap.map((row) => row.weekday), [0, 4, 5, 6]);
});

test("unsupported forms return null", () => {
  for (const text of [
    "",
    "평일 08:20~21:00, 주말 08:20~18:00",
    "Jan-Mar Mo-Fr 10:00-18:00",
    "Mo-Fr 10:00+",
    "sunrise-sunset",
    "Mo-Fr 10:00-18:00 || \"by appointment\"",
    "Mo[1] 10:00-12:00",
    "PH off",
    "Mo 25:00-26:00",
  ]) {
    assert.equal(parseOpeningHours(text), null, text);
  }
  assert.equal(parseOpeningHours(undefined), null);
});
