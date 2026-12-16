# Design: current vs realistic itinerary optimiser, scored on a traveller's scorecard (2026-12-11)

Status: revised after the Codex design review (verdicts in
`docs/reviews/2026-12-11_realistic-itinerary_design-review.md`). Frozen when the first evaluation run
starts; the frozen commit SHA of the systems, the evaluator and this file is recorded in the result.
Replaces `2026-12-11_route-optimality-gap_design.md` (withdrawn).
Interfaces: `docs/design/2026-12-11_realistic-itinerary_contract.md` (revision 2).

## Question and the claim allowed

Does the new pipeline give day plans that pass a pre-registered traveller's scorecard better than the
current optimiser, on fixed synthetic Seoul trips, without making travel worse?

The scorecard partly overlaps with what NEW optimises (opening hours, meals, walking), and CUR never
received opening hours. A pass therefore supports only: "on these synthetic Seoul trips, with this
place data, NEW meets the pre-registered scorecard criteria and CUR does not (or does less)". It does not
show that real travellers find NEW easier to follow, and any gain includes the effect of the added data.
No user study is planned.

## Systems

- CUR: `optimizeTripRoute` at the integration base commit (optimiser code as in `d3be10c`). Mode
  mapping into the app's `transport_type`: walk -> `walk`, transit -> `subway`, car -> `car`.
  External route APIs disabled (no map keys in the run environment), as in the previous experiment.
- NEW: `optimizeTripRoute` after integration (place profiles + `getTravelMatrix` + `scheduleTrip`).
- ABL: NEW with only the matrix handed to `scheduleTrip` replaced by the estimate fallback (same profiles,
  same scheduler, same mode rules). NEW vs ABL is attributed only to the travel model; ABL vs CUR mixes
  data and scheduler and is not interpreted causally.

Each system runs from its own throwaway worktree against DB `travel_bench2`, restored from one snapshot
before every run; restore is checked by row counts and by a checksum of `places`, `place_profiles`,
`place_opening_hours`, `trip_stops` and `travel_time_cache` (`CHECKSUM TABLE`).

## Trips (generated once before any run)

- Pool: Seoul places in the enriched DB at freeze, with coordinates. Recorded: pool hash, counts by
  category, share with known hours, share with meal fit.
- Seeds: generator 7300; sets 7301-7360. Scheduler development used seeds 1-50 of its own generator. The
  report records the overlap between development and evaluation (share of shared places and identical
  stop sets).
- 60 sets in fixed strata: days {1, 2, 3} x start point {yes, no} = 6 strata x 10 sets. Within a stratum,
  start weekday cycles Mon..Sun, then Mon..Wed; the primary neighbourhood cycles over the 9 neighbourhoods
  of the data track; a second neighbourhood is added for every third set.
- Stop count: 1 day 5-8, 2 days 8-12, 3 days 10-16 (uniform within range). Composition, applied in this
  priority when constraints conflict: (1) at least 2 stops per day; (2) at least `days` lunch-fit and
  `days` dinner-fit places, a place fit for both counting for one of them only, raising the stop count up
  to the range maximum if needed, otherwise as many as the neighbourhood has (recorded); (3) 10-20% cafes;
  (4) the rest attractions, views, shopping.
- Start point: for "yes" strata, a lodging place of the neighbourhood, else the neighbourhood centroid.
- Each set in 3 modes = 180 trips. Input: random round-robin by day (primary). Secondary, reported only:
  the same sets with an arranged input (nearest neighbour by day) to see whether CUR's preservation of good
  input is lost.
- Initial stored times: stops of a day get consecutive times from 10:00 with their stay minutes and 0
  travel; stay minutes = profile `typicalStayMinutes`, else 60. Same for all systems.
- Day window 10:00-21:00.

## Travel times (frozen)

Before any run, `getTravelMatrix` is called for every trip and mode over all ordered pairs of the trip's
stops plus the start point, filling `travel_time_cache`. The cache is snapshotted and hashed with the
OSRM data version (Geofabrik file date and SHA-256). Walk and car legs must all have source `osrm` or
`cache` of an `osrm` row; transit legs are `estimate` by design. If any walk/car leg is `estimate`, the
run is undecidable. During runs and scoring the cache is read only (the evaluator never calls OSRM; a
cache miss is an error).

## Scorecard

Primary basis: REPLAY, i.e. every output's day orders re-simulated with one rule for all systems.
Secondary (reported): the schedule as stored by each system (arrival/leave times in `trip_stops`).

Replay rules:
- Day 1 starts at the start point at 10:00 (travel to the first stop counted); without a start point, at
  the first stop at 10:00 with 0 travel. Day k > 1 starts at the last stop of the most recent non-empty
  day at 10:00; empty days are skipped and keep the anchor.
- Arrival = previous departure + matrix minutes. If the place is fit for lunch (dinner) and arrival is at
  most 90 min before 11:30 (17:30), the visit starts at 11:30 (17:30); this meal-wait rule applies to all
  systems alike (added before freeze, after a development run showed dinner places could not be reached
  without waiting). Then, if the place has known hours, is closed at arrival and
  an interval opens within 60 min, wait until it opens. Departure = start of visit + stay minutes.
- Times are continuous minutes from the day's local midnight (Asia/Seoul); a visit past 24:00 is checked
  against the previous weekday's interval that runs past midnight.

Per trip:

| Metric | Definition |
|---|---|
| M1 closed visits | visits of places with known hours whose [start, departure] is not fully inside one opening interval (break times count as closed) |
| M2 meal hit rate | hits / opportunities. Opportunities: size of a maximum one-to-one matching between meal slots (each day x {lunch, dinner}) and the trip's input places fit for that meal (`bar`-only places are not fit for either), computed from the input, so identical for all systems. Hits: maximum one-to-one matching between slots and visits that start in [11:30, 13:30] (lunch) or [17:30, 19:30] (dinner), both ends inclusive, at a place fit for that meal, with stay >= 30 min, not a closed visit, on that slot's day. Trips with 0 opportunities are excluded from M2 |
| M3 travel minutes | sum of replayed leg minutes |
| M4 walk-over days | days with walked km (from `walkKm`) > 8.0 (walk) or > 5.0 (transit, car) |
| M5 overtime | per day max(0, last departure - 21:00), summed; also count of days with > 30 min |
| M6 dropped | input stops neither scheduled nor in an explicit unscheduled list = validity failure; stops in an explicit unscheduled list = dropped |
| M7 food in a row | consecutive restaurant visits within a day |

## Controls (any failure makes the verdict "undecidable")

1. Evaluator unit cases with known answers: closed visit, break time, past-midnight interval, unknown
   hours, wait within and beyond 60 min, lunch hit at both window ends, meal on a closed place, bar-only
   place, overtime day, walk-over day at exactly 5.0 and 8.0 km, empty day anchor, no start point, and one
   case on each side of every decision threshold below.
2. Validity per trip: the call returns success, a new analysis row exists, scheduled ids plus explicitly
   unscheduled ids form a partition of the input ids (no duplicates, no unknown ids), stop_order is 1..n
   per day. At least 171 of 180 trips (95%) valid for each of CUR and NEW, else undecidable.
3. A/A: each system run twice; per-day orders, stored times, unscheduled lists and validity identical.
4. Frozen cache: no miss; walk/car sources as above.
5. Coverage for M1: at least 30 sets and 100 input visits with known hours; else M1 is "undecidable" and
   so is the overall verdict.

Precedence: undecidable > fail > pass.

## Decision rule (fixed now)

Computed over valid trips; bootstrap resamples the 60 sets keeping each set's three modes together,
B = 10000, seed 7399, interval from sorted values at indices floor(0.025B) - 1 and ceil(0.975B) - 1
(the indices used in the previous experiment's final code).

NEW is "better on the scorecard" only if all hold:
1. M1 (trips with >= 1 known-hours input visit): NEW total <= CUR total (always); NEW total <= 0.25 x CUR
   total when CUR total >= 20; NEW has 0 closed visits in >= 95% of those trips.
2. M2: mean over trips of NEW - CUR hit rate >= +0.20 (point estimate) and the bootstrap lower bound > 0.
3. M3: per-trip ratio NEW/CUR (both 0 -> 1; CUR 0 and NEW > 0 -> infinity); median <= 1.05 and p90
   <= 1.25, p90 = sorted value at index floor(0.9 (n - 1)).
4. M4: walk-over days NEW <= CUR, in each mode.
5. M5: total overtime NEW <= CUR, and days with > 30 min overtime NEW <= CUR.
6. M6: dropped NEW <= 2% of all stops and no trip drops more than 1 stop.
Sensitivity (reported): M1, M3, M5 recomputed on the visits both systems scheduled. Information only:
Wilcoxon signed-rank on per-set mean M3 difference (60 pairs). M7 reported only.

## Other explanations and limits to address in the report

- Data effect vs scheduler effect (ABL), coverage of known hours and meal fit, composition by stratum.
- Synthetic sets, Seoul only, 5-16 stops, random input primary; transit times are estimates in both
  systems' scoring; OSM hours may be outdated or wrong (a sample of 20 places is checked by hand against
  the place's own website where one is listed, and the agreement is reported).

## Round 2 amendment (written after round 1, before round 2)

Round 1 (`round1/`) ended "undecidable" (M1 coverage) and showed a travel regression; its harness also
missed NEW's unscheduled stops (`round1/NOTE.md`). Round 1 trips were then used only to diagnose the cause;
the scheduler weights were re-tuned on development data (seeds 1-50), not on round 1 trips.
Round 2 evaluates the fixed scheduler with fresh trips: generator seed 7400, sets 7401-7460
(`TRIPFLOW_BENCH_SEED=7400`). Everything else (strata, scorecard, controls, decision rule, bootstrap seed
7399) is unchanged. Round 2 is the round whose verdict is reported; round 1 is reported as history.
