// The one rule table that turns a Kakao category path, an OSM cuisine/amenity and the place name
// into cuisine, meal_fit and typical_stay_minutes. Rules apply only to food places
// (category_key restaurant or cafe); the first matching rule wins, so specific rules come first.
//
// kakao: exact segments of a Kakao category_name ("음식점 > 한식 > 육류,고기" -> 한식, 육류,고기)
// osm:   values of the OSM cuisine tag (";"-separated) or amenity (bar, pub, ice_cream, ...)
// name:  regex tested on the place name; nameExcept (optional) vetoes a name match ("Espresso Bar")

export const PROFILE_RULES = [
  { cuisine: "bar", mealFit: ["dinner", "bar"], stay: 90, kakao: ["술집"], osm: ["bar", "pub", "biergarten", "wine_bar"], name: /이자카야|포차|와인바|호프|izakaya|\bpub\b|\bbar\b/i, nameExcept: /coffee|espresso|cafe|roast|커피|카페/i },
  { cuisine: "bbq", mealFit: ["dinner", "bar"], stay: 90, kakao: ["육류,고기", "삼겹살", "갈비", "곱창,막창", "양꼬치"], osm: ["korean_bbq", "barbecue", "bbq"], name: /고깃집|삼겹|갈비|곱창|막창/ },
  { cuisine: "chicken", mealFit: ["dinner", "bar"], stay: 75, kakao: ["치킨"], osm: ["chicken", "fried_chicken"] },
  { cuisine: "korean_soup", mealFit: ["lunch", "dinner"], stay: 50, kakao: ["국밥", "해장국", "설렁탕", "곰탕", "감자탕", "순대", "찌개,전골", "삼계탕"], osm: ["korean_soup", "soup"], name: /국밥|해장국|설렁탕|곰탕|감자탕|순대국/ },
  { cuisine: "bunsik", mealFit: ["lunch", "dinner"], stay: 40, kakao: ["분식", "떡볶이", "김밥"], osm: ["bunsik", "tteokbokki", "gimbap", "kimbap"], name: /떡볶이|김밥|분식/ },
  { cuisine: "noodle", mealFit: ["lunch", "dinner"], stay: 45, kakao: ["국수", "냉면", "칼국수", "일본식라면"], osm: ["noodle", "noodles", "ramen", "udon", "naengmyeon"] },
  { cuisine: "seafood", mealFit: ["lunch", "dinner"], stay: 75, kakao: ["해물,생선", "회", "조개", "장어", "게,대게", "복어"], osm: ["seafood", "fish"] },
  { cuisine: "japanese", mealFit: ["lunch", "dinner"], stay: 60, kakao: ["일식", "초밥,롤", "돈까스,우동", "참치회"], osm: ["japanese", "sushi"] },
  { cuisine: "chinese", mealFit: ["lunch", "dinner"], stay: 60, kakao: ["중식", "중국요리"], osm: ["chinese"] },
  { cuisine: "asian", mealFit: ["lunch", "dinner"], stay: 60, kakao: ["아시아음식", "베트남음식", "태국음식", "인도음식"], osm: ["vietnamese", "thai", "indian", "asian"] },
  { cuisine: "brunch", mealFit: ["brunch", "lunch"], stay: 75, kakao: ["브런치"], osm: ["brunch", "breakfast"], name: /브런치|brunch/i },
  { cuisine: "dessert", mealFit: ["dessert"], stay: 45, kakao: ["제과,베이커리", "디저트카페", "아이스크림", "도넛", "떡,한과", "빙수", "케이크전문", "간식"], osm: ["ice_cream", "dessert", "cake", "bakery", "donut", "pastry", "frozen_yogurt", "bubble_tea"], name: /베이커리|bakery|디저트|dessert|케이크|빙수|도넛|젤라또|gelato/i },
  { cuisine: "western", mealFit: ["lunch", "dinner"], stay: 60, kakao: ["양식", "이탈리안", "프랑스음식", "스테이크,립", "패밀리레스토랑", "피자", "햄버거", "멕시칸,브라질"], osm: ["italian", "pizza", "burger", "steak_house", "french", "american", "mexican", "western", "pasta", "spanish"] },
  { cuisine: "fast_food", mealFit: ["lunch", "dinner"], stay: 30, kakao: ["패스트푸드", "샌드위치", "도시락"], osm: ["fast_food", "sandwich"] },
  { cuisine: "buffet", mealFit: ["lunch", "dinner"], stay: 90, kakao: ["뷔페"], osm: ["buffet"] },
  { cuisine: "korean", mealFit: ["lunch", "dinner"], stay: 60, kakao: ["한식", "한정식"], osm: ["korean"] },
  { cuisine: "cafe", mealFit: ["dessert"], stay: 50, kakao: ["카페", "커피전문점"], osm: ["coffee_shop", "coffee", "tea", "cafe"] },
];

// Used when no rule matches.
export const DEFAULT_FOOD_PROFILE = {
  restaurant: { cuisine: null, mealFit: ["lunch", "dinner"], stay: 60 },
  cafe: { cuisine: "cafe", mealFit: ["dessert"], stay: 50 },
};

export const DEFAULT_STAY_MINUTES = {
  attraction: 90,
  view: 60,
  activity: 90,
  shopping: 75,
  lodging: null,
  transport: null,
};

function splitKakaoPath(path) {
  return String(path ?? "")
    .split(">")
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function splitOsmValues(...values) {
  return values
    .flatMap((value) => String(value ?? "").split(";"))
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

// place: { categoryKey, kakaoCategory?, osmCuisine?, osmAmenity?, name? }
// -> { cuisine, mealFit: string[], typicalStayMinutes, rule: index | null }
export function deriveProfile(place) {
  const categoryKey = place.categoryKey;
  const fallback = DEFAULT_FOOD_PROFILE[categoryKey];
  if (!fallback) {
    return {
      cuisine: null,
      mealFit: [],
      typicalStayMinutes: DEFAULT_STAY_MINUTES[categoryKey] ?? null,
      rule: null,
    };
  }

  const segments = new Set(splitKakaoPath(place.kakaoCategory));
  const osmValues = new Set(splitOsmValues(place.osmCuisine, place.osmAmenity));
  const name = String(place.name ?? "");
  const index = PROFILE_RULES.findIndex(
    (rule) =>
      rule.kakao.some((keyword) => segments.has(keyword)) ||
      rule.osm.some((value) => osmValues.has(value)) ||
      (rule.name !== undefined && rule.name.test(name) && !rule.nameExcept?.test(name)),
  );
  const chosen = index >= 0 ? PROFILE_RULES[index] : fallback;
  return {
    cuisine: chosen.cuisine,
    mealFit: [...chosen.mealFit],
    typicalStayMinutes: chosen.stay,
    rule: index >= 0 ? index : null,
  };
}
