import assert from "node:assert/strict";
import { test } from "node:test";
import { toCategoryKey, toCategoryLabel } from "../import-kakao.mjs";
import { distanceMeters, findBestMatch, nameSimilarity } from "../lib/match.mjs";

test("name similarity: containment, distinctive words, unrelated names", () => {
  assert.equal(nameSimilarity("스타벅스 성수역점", "스타벅스"), 1);
  assert.equal(nameSimilarity("어니언 성수", "카페 어니언"), 0.8);
  assert.equal(nameSimilarity("레드버튼 종로점", "보드게임카페 레드버튼"), 0.8);
  assert.ok(nameSimilarity("롯데월드 어드벤처", "카페데플뢰르 롯데월드") < 0.6);
  assert.ok(nameSimilarity("Hongdae Street", "Seline Clinic Hongdae") < 0.6);
  assert.ok(nameSimilarity("진진만두 여의도점", "여의도백화점") < 0.6);
});

test("findBestMatch needs both distance and name", () => {
  const place = { lat: 37.5446, lng: 127.0559, names: ["어니언 성수"] };
  const near = { lat: 37.5449, lng: 127.0559, names: ["카페 어니언"] };
  const far = { lat: 37.5466, lng: 127.0559, names: ["어니언 성수"] };
  const other = { lat: 37.5446, lng: 127.056, names: ["성수 떡볶이"] };
  assert.ok(distanceMeters(place, near) < 80);
  assert.equal(findBestMatch(place, [far, other, near]).candidate, near);
  assert.equal(findBestMatch(place, [far, other]), null);
});

test("Kakao category to category_key and label", () => {
  assert.equal(toCategoryKey("FD6", "음식점 > 한식 > 국밥"), "restaurant");
  assert.equal(toCategoryKey("FD6", "음식점 > 간식 > 제과,베이커리"), "cafe");
  assert.equal(toCategoryKey("CE7", "음식점 > 카페"), "cafe");
  assert.equal(toCategoryKey("AT4", "여행 > 관광,명소 > 전망대"), "view");
  assert.equal(toCategoryKey("AT4", "여행 > 관광,명소 > 고궁,궁"), "attraction");
  assert.equal(toCategoryLabel("음식점 > 한식 > 육류,고기 > 삼겹살"), "육류,고기");
  assert.equal(toCategoryLabel("음식점 > 분식"), "분식");
});
