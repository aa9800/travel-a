import assert from "node:assert/strict";
import { test } from "node:test";
import { isPublicRow, knownKakaoIdsOf } from "../import-kakao.mjs";
import { rollbackAndLog } from "../lib/common.mjs";
import { findBestMatch, nameSimilarity } from "../lib/match.mjs";
import { hoursFromOsm, parseOpeningHours } from "../lib/openingHours.mjs";
import { deriveProfile } from "../lib/profileRules.mjs";

const spans = (result, weekday) =>
  result.filter((row) => row.weekday === weekday).map((row) => [row.open, row.close]);

test("', Su off' clears a day set earlier in the same segment", () => {
  const result = parseOpeningHours("Mo-Su 10:00-20:00, Su off");
  assert.deepEqual(spans(result, 6), []);
  assert.deepEqual(spans(result, 5), [[600, 1200]]);
});

test("an additional rule overlapping a set day is ambiguous, not two spans with one open", () => {
  assert.equal(parseOpeningHours("Mo-Su 10:00-22:00, Su 10:00-20:00"), null);
  assert.equal(parseOpeningHours("Mo 10:00-14:00,10:00-18:00"), null);
  assert.deepEqual(spans(parseOpeningHours("Mo 10:00-14:00, Mo 16:00-20:00"), 0), [[600, 840], [960, 1200]]);
});

test("hours with a PH or SH rule are not stored as known", () => {
  assert.equal(hoursFromOsm("Mo-Fr 09:00-18:00; PH off").status, "holiday");
  assert.equal(hoursFromOsm("Mo-Fr 09:00-18:00; PH off").intervals, null);
  assert.equal(hoursFromOsm("Sa,Su,PH 10:00-20:00").status, "holiday");
  assert.equal(hoursFromOsm("Mo-Fr 09:00-18:00").status, "known");
  assert.equal(hoursFromOsm("Jan Mo 10:00-12:00").status, "unparsed");
  assert.equal(hoursFromOsm(undefined).status, "none");
});

test("a generic shared word does not make two different places match", () => {
  assert.ok(nameSimilarity("카페", "카페데플뢰르") < 0.6);
  assert.ok(nameSimilarity("커피", "커피빈") < 0.6);
  assert.equal(nameSimilarity("스타벅스 성수역점", "스타벅스"), 1);
  const place = { lat: 37.5446, lng: 127.0559, names: ["카페"] };
  const near = { lat: 37.5447, lng: 127.0559, names: ["카페 어니언"] };
  assert.equal(findBestMatch(place, [near]), null);
});

test("Espresso Bar and Coffee Bar cafes are not bars; real bars still are", () => {
  for (const name of ["Espresso Bar", "Seoul Coffee Bar", "Roast Bar"]) {
    assert.equal(deriveProfile({ categoryKey: "cafe", name }).cuisine, "cafe", name);
  }
  assert.equal(deriveProfile({ categoryKey: "restaurant", name: "Rooftop Bar" }).cuisine, "bar");
});

test("private user rows do not hide a Kakao place from a public import", () => {
  const rows = [
    { provider: "kakao", provider_place_id: "111", source_type: "user" },
    { provider: "kakao", provider_place_id: "222", source_type: "seed" },
  ];
  const known = knownKakaoIdsOf(rows.filter(isPublicRow));
  assert.equal(known.has("111"), false);
  assert.equal(known.has("222"), true);
});

test("a failing rollback is logged together with the original error", async () => {
  const logged = [];
  const original = console.error;
  console.error = (message) => logged.push(message);
  try {
    await rollbackAndLog({ rollback: async () => { throw new Error("conn lost"); } }, new Error("dup key"));
  } finally {
    console.error = original;
  }
  assert.equal(logged.length, 1);
  assert.match(logged[0], /conn lost/);
  assert.match(logged[0], /dup key/);
});
