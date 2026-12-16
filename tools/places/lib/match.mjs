// Name similarity and distance used to pair places from different sources (Kakao, OSM, DB).

const EARTH_RADIUS_M = 6371000;

export const MATCH_MAX_METERS = 80;
export const MATCH_MIN_SIMILARITY = 0.6;

export function distanceMeters(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

// Lowercase, drop bracketed parts, spaces and punctuation. Branch names ("스타벅스 성수역점" vs
// "스타벅스") are handled by containment in nameSimilarity.
export function normalizeName(name) {
  return String(name ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function bigrams(text) {
  const grams = [];
  for (let i = 0; i < text.length - 1; i += 1) {
    grams.push(text.slice(i, i + 2));
  }
  return grams;
}

// Words that say nothing about which place it is: generic kinds and Seoul area names.
const WEAK_TOKENS = new Set([
  "카페", "cafe", "coffee", "커피", "식당", "레스토랑", "restaurant", "서울", "seoul",
  "성수", "홍대", "연남", "이태원", "한남", "명동", "남산", "잠실", "여의도", "강남", "신사",
  "종로", "익선동", "북촌", "삼청", "삼청동", "광화문", "서촌", "가로수길", "압구정", "인사동",
  "을지로", "신촌", "대학로", "주식회사", "hongdae", "gangnam", "myeongdong", "itaewon", "seongsu",
  "jamsil", "yeouido", "insadong", "street",
]);

// Distinctive words of a name: no branch ("성수역점"), no weak token, at least 2 chars.
function strongTokens(name) {
  return String(name ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .split(/[\s\p{P}\p{S}]+/u)
    .filter((token) => token.length >= 2 && !/점$/.test(token) && !WEAK_TOKENS.has(token));
}

export const SHARED_TOKEN_SIMILARITY = 0.8;

// True when every distinctive word of one name appears in the other ("레드버튼 종로점" /
// "보드게임카페 레드버튼"), but not for a shared brand alone ("롯데월드 어드벤처" / "카페 롯데월드").
function oneTokenSetCoversOther(a, b) {
  if (!a.length || !b.length) return false;
  const setA = new Set(a);
  const setB = new Set(b);
  return a.every((token) => setB.has(token)) || b.every((token) => setA.has(token));
}

// 1 when equal or one name contains the other (both at least 2 chars); 0.8 when they share a
// all distinctive words of one side ("어니언 성수" / "카페 어니언"); else bigram Dice.
export function nameSimilarity(a, b) {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  // A name made only of generic words ("카페", "성수 커피") says nothing about identity.
  if (!strongTokens(a).length || !strongTokens(b).length) return 0;
  if (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x))) return 1;
  if (oneTokenSetCoversOther(strongTokens(a), strongTokens(b))) return SHARED_TOKEN_SIMILARITY;
  const gx = bigrams(x);
  const gy = bigrams(y);
  if (!gx.length || !gy.length) return 0;
  const pool = new Map();
  for (const g of gy) pool.set(g, (pool.get(g) ?? 0) + 1);
  let common = 0;
  for (const g of gx) {
    const n = pool.get(g) ?? 0;
    if (n > 0) {
      common += 1;
      pool.set(g, n - 1);
    }
  }
  return (2 * common) / (gx.length + gy.length);
}

// candidates: [{ lat, lng, names: string[] }]. Returns the best candidate within maxMeters whose
// best name similarity reaches minSimilarity, preferring higher similarity, then nearer.
export function findBestMatch(place, candidates, options = {}) {
  const maxMeters = options.maxMeters ?? MATCH_MAX_METERS;
  const minSimilarity = options.minSimilarity ?? MATCH_MIN_SIMILARITY;
  let best = null;
  for (const candidate of candidates) {
    const meters = distanceMeters(place, candidate);
    if (meters > maxMeters) continue;
    let similarity = 0;
    for (const name of candidate.names) {
      for (const own of place.names) {
        similarity = Math.max(similarity, nameSimilarity(own, name));
      }
    }
    if (similarity < minSimilarity) continue;
    if (
      !best ||
      similarity > best.similarity ||
      (similarity === best.similarity && meters < best.meters)
    ) {
      best = { candidate, similarity, meters };
    }
  }
  return best;
}
