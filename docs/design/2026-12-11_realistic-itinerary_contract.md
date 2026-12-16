# Contract: realistic itinerary optimisation (2026-12-11)

Goal: day plans a real traveller can follow. Travel time by actual mode (walk, transit, car), meals at
meal times at places suited to that meal, no visits outside opening hours, a bounded walking load,
no needless back-and-forth. Free data and tools only (the app is a graduation project, not a product).

This file fixes the shared interfaces so the tracks can work in parallel. Change it only through the
parent session.

Revision 2 (2026-12-11): `walkKm` and per-leg `sources` added to the travel matrix; mode `transit` maps to
the current app's `subway` transport type.

## Ownership

| Track | Owns (only these paths) |
|---|---|
| Data | `apps/api/src/database/sql/016_*.sql` and later data migrations, `tools/places/` (import scripts), `apps/api/src/modules/places/placeProfile.js` |
| Routing | `apps/api/src/modules/routing/`, `docker/osrm/`, the `osrm-*` services in `compose.yaml` |
| Scheduler | `apps/api/src/modules/trips/scheduler/` |
| Evaluation | `docs/experiments/2026-12-11_realistic-itinerary*` |
| Integration (parent) | `trips.optimizer.js`, `trips.repository.js`, wiring |

A track that needs a change in another track's paths reports it to the parent instead of editing.

## 1. Place profile (Data track produces, Scheduler consumes)

Stored in DB (new tables, existing `places` rows untouched except `category_key` corrections):

- `place_profiles(place_id PK, cuisine VARCHAR(60) NULL, meal_fit SET('breakfast','brunch','lunch','dinner','bar','dessert') NULL, typical_stay_minutes INT NULL, price_level TINYINT NULL, source VARCHAR(40), updated_at)`
- `place_opening_hours(place_id, weekday TINYINT 0=Mon..6=Sun, open_minute SMALLINT, close_minute SMALLINT, source VARCHAR(40))`; close may exceed 1440 for past-midnight; several rows per day allowed (break time); no rows for a weekday = closed that day **only when** `place_profiles.hours_known = 1`; unknown hours = always open.
  (add `hours_known TINYINT NOT NULL DEFAULT 0` to `place_profiles`).

JS shape returned by `loadPlaceProfiles(connection, placeIds) -> Map<placeIdString, PlaceProfile>` in
`apps/api/src/modules/places/placeProfile.js`:

```js
{
  placeId: "123",
  categoryKey: "restaurant" | "cafe" | "attraction" | "view" | "activity" | "shopping" | "lodging" | "transport",
  cuisine: "korean" | "bbq" | "noodle" | "western" | ... | null,
  mealFit: ["lunch", "dinner"],          // empty array when unknown
  typicalStayMinutes: 60 | null,
  hoursKnown: true,
  openingHours: [{ weekday: 0, open: 660, close: 1290 }, ...],   // minutes from midnight
}
```

Sources: OpenStreetMap via Overpass (ODbL, attribution in README) for `opening_hours` and `cuisine`;
Kakao Local REST category names for category/cuisine; rule-based `meal_fit` from cuisine and category.
No paid API. No scraping of map sites.

## 2. Travel times (Routing track produces, Scheduler consumes)

`apps/api/src/modules/routing/travelMatrix.js`:

```js
// points: [{ id: string, lat, lng }], mode: "walk" | "transit" | "car"
// returns { minutes: number[][], km: number[][], walkKm: number[][], source: "osrm" | "estimate" | "mixed",
//           sources: string[][] }   // walkKm = walked part of each leg (whole leg for walk; access/egress
//           for transit; short walked legs and walk-to-car for car); sources = per-leg "osrm" | "estimate" | "cache"
export async function getTravelMatrix(points, mode, options = {}) {}
```

- walk and car: local OSRM (`foot`, `car` profiles on a South Korea OSM extract) with a DB cache
  table `travel_time_cache(mode, from_key, to_key, minutes, km, source, created_at)`, key = lat,lng
  rounded to 5 decimals. Car adds a fixed parking/walk-to-car overhead (constant exported, default 8 min)
  for legs over 0.45 km; legs <= 0.45 km are walked.
- transit: no free Korean transit router; estimate = walk access/egress + in-vehicle time from OSRM car
  distance at a transit speed + waiting, constants exported and documented; legs <= 0.8 km walked.
- If OSRM is unreachable: fall back to the current Haversine formulas, `source: "estimate"`, never throw.
- Pure, deterministic for the same inputs and cache state.

## 3. Scheduler (Scheduler track produces, parent integrates)

`apps/api/src/modules/trips/scheduler/index.js`:

```js
// Pure function, no DB, no network.
export function scheduleTrip(input) -> output
input = {
  days: [{ date: "2027-01-01", weekday: 4, startMinute: 600, endMinute: 1260 }],
  startPoint: { lat, lng } | null,
  mode: "walk" | "transit" | "car",
  stops: [{ id, lat, lng, categoryKey, profile: PlaceProfile | null, stayMinutes, fixedDay?: number }],
  matrix: { ids: string[], minutes: number[][], km: number[][], walkKm?: number[][] },  // use walkKm for walking load when given   // ids include "start" when startPoint
  prefs: { lunchMinute: 720, dinnerMinute: 1110, maxWalkKmPerDay: 8 (walk) | 5 (others), seed: 1 },
}
output = {
  days: [{ stops: [{ id, arrive, depart, travelMinutesFromPrev, kmFromPrev }] }],
  unscheduled: [id],             // stops that could not fit; never silently dropped
  score: { travelMinutes, walkKm, mealHits, mealMisses, closedVisits, overtimeMinutes, total },
  notes: [{ kind, stopId?, day?, message }]   // facts for the UI briefing (e.g. "lunch at X 12:10")
}
```

Objective (lower is better), weights exported as constants:
travel minutes + heavy penalty per visit outside opening hours + penalty for meal slot without a
`mealFit` place nearby in time (and for a meal place at a non-meal time) + penalty for walking above
`maxWalkKmPerDay` + penalty for running past `endMinute` + small penalty for day imbalance.
Search: deterministic (seeded) construction plus local search (relocate across days, swap, 2-opt,
or-opt) on the full simulated schedule. Must finish in <= 300 ms for 20 stops x 3 days.

## 4. Evaluation

Scorecard and comparison are designed in
`docs/experiments/2026-12-11_realistic-itinerary_design.md`, reviewed before any run. Tuning uses
development seeds only; the evaluation seeds are fixed in the design and not used during development.
