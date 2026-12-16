// Usage: node gen.mjs pool.jsonl
import { readFileSync, writeFileSync } from "node:fs";
import { hav } from "../2026-12-11_algorithm-comparison/stats.mjs";
import { INPUTS, MODES, isMain, local, sha256, writeJson } from "./common.mjs";
import { DAY_START, DAY_END } from "./score.mjs";

export const SEED = Number(process.env.TRIPFLOW_BENCH_SEED ?? 7300); // round 1: 7300, round 2: 7400
export const AREAS = ["hongdae", "seongsu", "jongno", "gwanghwamun", "myeongdong", "itaewon", "jamsil", "yeouido", "gangnam"];
const RANGES = { 1: [5, 8], 2: [8, 12], 3: [10, 16] };
const SIGHTS = new Set(["attraction", "view", "shopping"]);
const USER = 900002;

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(items, rng) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function parsePool(text) {
  const places = text.trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const { id, lat, lng, categoryKey, cuisine, mealFit, typicalStayMinutes, hoursKnown, openingHours, ...place } = JSON.parse(line);
    return {
      id, lat: Number(lat), lng: Number(lng), categoryKey, ...place,
      profile: {
        placeId: id, categoryKey, cuisine, mealFit: mealFit ? mealFit.split(",") : [],
        typicalStayMinutes, hoursKnown: Number(hoursKnown) === 1,
        openingHours: openingHours.sort((a, b) => a.weekday - b.weekday || a.open - b.open || a.close - b.close),
      },
    };
  });
  if (!places.length || places.some((p) => !/^[1-9]\d*$/.test(p.id) || !p.lat || !p.lng ||
      !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || typeof p.id !== "string") ||
      new Set(places.map(({ id }) => id)).size !== places.length) {
    throw new Error("pool must contain unique numeric place ids and valid coordinates");
  }
  return places;
}

const fits = (p, meal) => p.profile.mealFit.includes(meal);
const cafe = (p) => p.categoryKey === "cafe";

export function selectStops(candidates, days, requested, max, { primary = null, secondary = null } = {}) {
  const lunch = candidates.filter((p) => fits(p, "lunch") && !fits(p, "dinner")).slice(0, days);
  const dinner = candidates.filter((p) => fits(p, "dinner") && !fits(p, "lunch")).slice(0, days);
  const both = candidates.filter((p) => fits(p, "lunch") && fits(p, "dinner"));
  for (const place of both) {
    if (lunch.length === days && dinner.length === days) break;
    (lunch.length <= dinner.length ? lunch : dinner).push(place);
  }
  const meals = [...lunch, ...dinner];
  const other = candidates.filter((p) => !meals.includes(p) && p.categoryKey !== "lodging");
  const cafes = other.filter(cafe);
  const sights = other.filter((p) => SIGHTS.has(p.categoryKey));
  const target = Math.min(max, Math.max(requested, days * 2, meals.length));
  const targetFloor = Math.min(target, Math.max(days * 2, meals.length));
  const mealCafes = meals.filter(cafe).length;
  let selected;
  let smallestCafeGap = Infinity;
  // Keep the largest size that satisfies the café band. If the band is
  // unattainable, prefer the smallest deviation and then the largest size.
  for (let size = target; size >= targetFloor; size--) {
    const minCafes = Math.max(0, size - meals.length - sights.length);
    const maxCafes = Math.min(cafes.length, size - meals.length);
    if (minCafes > maxCafes) continue;
    const cafeCount = Math.max(minCafes, Math.min(maxCafes,
      Math.ceil(size * 0.10) - mealCafes));
    const share = size ? (mealCafes + cafeCount) / size : 0;
    const gap = Math.max(0, 0.10 - share, share - 0.20);
    if (gap < smallestCafeGap) {
      selected = [...meals, ...cafes.slice(0, cafeCount), ...sights.slice(0, size - meals.length - cafeCount)];
      smallestCafeGap = gap;
    }
    if (gap === 0) break;
  }
  if (!selected) {
    selected = [...meals, ...cafes, ...sights];
    const extra = other.filter((p) => !selected.includes(p));
    selected.push(...extra.slice(0, Math.max(0, days * 2 - selected.length)));
  }

  for (const needed of [primary, secondary]) {
    if (!needed || selected.some((p) => p.neighbourhood === needed)) continue;
    const additions = candidates.filter((p) => p.neighbourhood === needed);
    for (let i = selected.length - 1; i >= 0; i--) {
      const original = selected[i];
      if (needed === secondary && original.neighbourhood === primary &&
          selected.filter((p) => p.neighbourhood === primary).length === 1) continue;
      const role = i < lunch.length ? "lunch" : i < meals.length ? "dinner" : null;
      const incoming = additions.find((p) => role ? fits(p, role) && cafe(p) === cafe(original) :
        p.categoryKey === original.categoryKey || (SIGHTS.has(p.categoryKey) && SIGHTS.has(original.categoryKey)));
      if (incoming) {
        selected[i] = incoming;
        break;
      }
    }
  }
  const cafeCount = selected.filter(cafe).length;
  const adjustments = {
    stopsRaised: Math.max(0, selected.length - requested),
    stopsShort: Math.max(0, requested - selected.length),
    belowTwoStopsPerDay: Math.max(0, days * 2 - selected.length),
    lunchShort: days - lunch.length,
    dinnerShort: days - dinner.length,
    cafeCount,
    cafeShare: selected.length ? cafeCount / selected.length : 0,
    cafeOutsideRange: cafeCount * 10 < selected.length || cafeCount * 5 > selected.length,
    primaryMissing: Boolean(primary && !selected.some((p) => p.neighbourhood === primary)),
    secondaryMissing: Boolean(secondary && !selected.some((p) => p.neighbourhood === secondary)),
    otherForMinimum: selected.slice(meals.length).filter((p) => !cafe(p) && !SIGHTS.has(p.categoryKey)).length,
  };
  return { selected, adjustments };
}

function startFor(pool, neighbourhood, rng) {
  const lodging = pool.filter((p) => p.categoryKey === "lodging");
  if (lodging.length) {
    const picked = lodging[Math.floor(rng() * lodging.length)];
    return { ...picked, id: "start", placeId: picked.id, kind: "lodging" };
  }
  if (!pool.length) throw new Error(`No places for the ${neighbourhood} start point`);
  const average = (key) => Number((pool.reduce((sum, p) => sum + p[key], 0) / pool.length).toFixed(7));
  return { id: "start", lat: average("lat"), lng: average("lng"), kind: "centroid" };
}

function arrange(groups, start) {
  let anchor = start;
  return groups.map((group) => {
    const left = [...group];
    const order = [];
    while (left.length) {
      let best = 0;
      for (let i = 1; anchor && i < left.length; i++) {
        if (hav(anchor, left[i]) < hav(anchor, left[best])) best = i;
      }
      anchor = left.splice(best, 1)[0];
      order.push(anchor);
    }
    return order;
  });
}

const time = (minute) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00`;
const quote = (str) => `CONVERT(X'${Buffer.from(str).toString("hex")}' USING utf8mb4)`;

export function generateTrips(places) {
  // A stable pool order makes generated trips independent of export row ordering.
  const pool = [...places].sort((a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id, "en"));
  const prepared = shuffled(pool, random(SEED));
  const sql = ["START TRANSACTION;", `INSERT INTO users (id,email,nickname,password_hash) VALUES (${USER},'bench2@tripflow.test','bench2','x');`];
  const trips = [];
  const sets = [];
  let tripId = 830000, dayId = 840000, stopId = 850000;
  for (const days of [1, 2, 3]) {
    for (const withStart of [true, false]) {
      for (let rep = 0; rep < 10; rep++) {
        const set = sets.length + 1;
        const seed = SEED + set;
        const rng = random(seed);
        const primary = AREAS[rep % AREAS.length];
        const neighbours = AREAS.filter((area) => area !== primary);
        const secondary = (rep + 1) % 3 === 0 ? neighbours[Math.floor(rng() * neighbours.length)] : null;
        const startPool = prepared.filter((p) => p.neighbourhood === primary);
        const candidates = shuffled(prepared.filter((p) => p.neighbourhood === primary ||
          (secondary && p.neighbourhood === secondary)), rng);
        const [min, max] = RANGES[days];
        const requested = min + Math.floor(rng() * (max - min + 1));
        const { selected, adjustments } = selectStops(candidates, days, requested, max, { primary, secondary });
        const start = withStart ? startFor(startPool, primary, rng) : null;
        const dateList = Array.from({ length: days }, (_, day) => ({
          date: new Date(Date.UTC(2027, 0, 4 + rep % 7 + day)).toISOString().slice(0, 10),
          weekday: (rep + day) % 7, startMinute: DAY_START, endMinute: DAY_END,
        }));
        const randomized = shuffled(selected, rng);
        const groups = dateList.map((_, d) => randomized.filter((_, i) => i % days === d));
        const plans = { random: groups, arranged: arrange(groups, start) };
        sets.push({ set, seed, days, withStart, primary, secondary, startKind: start?.kind ?? null, requested,
          placeIds: selected.map((p) => p.id), adjustments });
        for (const inputType of INPUTS) {
          for (const mode of MODES) {
            tripId++;
            const transport = mode === "transit" ? "subway" : mode;
            const theme = { travelRegion: "korea", startTime: "10:00", endTime: "21:00", ...(start && { startPoint: { lat: start.lat, lng: start.lng, name: "start" } }) };
            sql.push(`INSERT INTO trips (id,user_id,title,destination,start_date,end_date,days,theme_json) VALUES (${tripId},${USER},'bench2 ${tripId}','Seoul','${dateList[0].date}','${dateList.at(-1).date}',${days},${quote(JSON.stringify(theme))});`);
            const stops = [];
            const input = plans[inputType].map((dayStops, d) => {
              dayId++;
              sql.push(`INSERT INTO trip_days (id,trip_id,day_number,date) VALUES (${dayId},${tripId},${d + 1},'${dateList[d].date}');`);
              let minute = DAY_START;
              return dayStops.map((p, i) => {
                const id = String(++stopId);
                const { typicalStayMinutes, mealFit, hoursKnown, openingHours } = p.profile;
                const stay = typicalStayMinutes ?? 60;
                const arrival = time(minute);
                minute += stay;
                const leave = time(minute);
                stops.push({ ...p, id, placeId: p.id, stay, mealFit, hoursKnown, hours: openingHours });
                sql.push(`INSERT INTO trip_stops (id,trip_day_id,place_id,stop_order,arrival_time,leave_time,transport_type,travel_minutes_from_prev,distance_km_from_prev,category_label,category_key,stay_minutes) VALUES (${id},${dayId},${p.id},${i + 1},'${arrival}','${leave}','${transport}',0,0,${quote(p.categoryLabel)},${quote(p.categoryKey)},${stay});`);
                return { id, arrival, leave, travel: 0 };
              });
            });
            trips.push({ tripId, set, seed, inputType, mode, start, days: dateList, stops, input });
          }
        }
      }
    }
  }
  sql.push("COMMIT;");
  const categories = {};
  for (const p of pool) categories[p.categoryKey] = (categories[p.categoryKey] ?? 0) + 1;
  const count = (predicate) => pool.filter(predicate).length;
  const fraction = (predicate) => count(predicate) / pool.length;

  // scheduler.test.js syntheticTrip(seed), for development seeds 1–50, always uses p0…p19.
  const developmentIds = new Set(Array.from({ length: 20 }, (_, i) => `p${i}`));
  const evaluationIds = new Set(sets.flatMap(({ placeIds }) => placeIds));
  const shared = [...evaluationIds].filter((id) => developmentIds.has(id)).length;
  const identical = sets.filter(({ placeIds }) => placeIds.length === developmentIds.size &&
    placeIds.every((id) => developmentIds.has(id))).length;
  const auditCandidates = prepared.filter((p) => evaluationIds.has(p.id) && p.profile.hoursKnown);
  const hoursAuditSample = [...auditCandidates.filter((p) => p.websiteUrl),
    ...auditCandidates.filter((p) => !p.websiteUrl)].slice(0, 20)
    .map(({ id, name, address, websiteUrl, profile }) => ({ id, name, address, websiteUrl, hours: profile.openingHours }));
  return {
    sql: sql.join("\n") + "\n",
    meta: { user: USER, seed: SEED, sets, trips, pool: { hash: sha256(JSON.stringify(pool)), count: pool.length,
      categories, knownHoursShare: fraction((p) => p.profile.hoursKnown),
      mealFitShare: fraction((p) => fits(p, "lunch") || fits(p, "dinner")),
      anyMealFitShare: fraction((p) => p.profile.mealFit.length > 0), unassigned: count((p) => !p.neighbourhood) },
      hoursAuditSample, developmentOverlap: { source: "scheduler.test.js syntheticTrip(1..50)", sharedPlaces: shared,
        evaluationUniquePlaces: evaluationIds.size, sharedPlaceShare: evaluationIds.size ? shared / evaluationIds.size : 0,
        identicalStopSets: identical, identicalStopSetShare: identical / sets.length } },
  };
}

if (isMain(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node gen.mjs pool.jsonl");
  const { sql, meta } = generateTrips(parsePool(readFileSync(process.argv[2], "utf8")));
  writeFileSync(local("trips.sql"), sql);
  writeJson("trips.meta.json", meta);
  console.log(`${meta.sets.length} sets, ${meta.trips.length} trips, pool SHA-256 ${meta.pool.hash}`);
}
