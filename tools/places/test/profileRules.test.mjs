import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveProfile } from "../lib/profileRules.mjs";

const food = (categoryKey, extra) => deriveProfile({ categoryKey, ...extra });

test("Kakao category paths pick cuisine and meal fit", () => {
  const cases = [
    ["restaurant", "음식점 > 한식 > 육류,고기 > 삼겹살", "bbq", ["dinner", "bar"]],
    ["restaurant", "음식점 > 술집 > 호프,요리주점", "bar", ["dinner", "bar"]],
    ["restaurant", "음식점 > 한식 > 국밥", "korean_soup", ["lunch", "dinner"]],
    ["restaurant", "음식점 > 분식", "bunsik", ["lunch", "dinner"]],
    ["restaurant", "음식점 > 일식 > 초밥,롤", "japanese", ["lunch", "dinner"]],
    ["restaurant", "음식점 > 한식", "korean", ["lunch", "dinner"]],
    ["cafe", "음식점 > 카페 > 테마카페 > 디저트카페", "dessert", ["dessert"]],
    ["cafe", "음식점 > 간식 > 제과,베이커리", "dessert", ["dessert"]],
    ["cafe", "음식점 > 카페 > 커피전문점 > 스타벅스", "cafe", ["dessert"]],
  ];
  for (const [categoryKey, kakaoCategory, cuisine, mealFit] of cases) {
    const profile = food(categoryKey, { kakaoCategory });
    assert.equal(profile.cuisine, cuisine, kakaoCategory);
    assert.deepEqual(profile.mealFit, mealFit, kakaoCategory);
    assert.ok(profile.typicalStayMinutes > 0);
  }
});

test("brunch in a cafe name beats the generic cafe rule", () => {
  const profile = food("cafe", { kakaoCategory: "음식점 > 카페", name: "오월의 브런치" });
  assert.equal(profile.cuisine, "brunch");
  assert.deepEqual(profile.mealFit, ["brunch", "lunch"]);
});

test("OSM cuisine and amenity work without a Kakao path", () => {
  assert.equal(food("restaurant", { osmCuisine: "pizza;italian" }).cuisine, "western");
  assert.equal(food("restaurant", { osmCuisine: "korean_bbq" }).cuisine, "bbq");
  assert.equal(food("restaurant", { osmAmenity: "pub" }).cuisine, "bar");
  assert.equal(food("cafe", { osmAmenity: "ice_cream" }).cuisine, "dessert");
});

test("unknown food places fall back by category; other places get only a stay", () => {
  assert.deepEqual(food("restaurant", { name: "무명식당" }), {
    cuisine: null,
    mealFit: ["lunch", "dinner"],
    typicalStayMinutes: 60,
    rule: null,
  });
  const sight = food("attraction", { name: "브런치 거리", osmCuisine: "korean" });
  assert.equal(sight.cuisine, null);
  assert.deepEqual(sight.mealFit, []);
  assert.equal(sight.typicalStayMinutes, 90);
  assert.equal(food("lodging", {}).typicalStayMinutes, null);
});
