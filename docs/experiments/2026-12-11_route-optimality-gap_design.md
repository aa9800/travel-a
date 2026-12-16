# Design: how far is the new route optimizer from the shortest possible route? (2026-12-11)

Status: draft for the Codex design review. Frozen when the first run starts.

## Question

The comparison of 2026-12-11 (`2026-12-11_algorithm-comparison_result.md`) showed the new optimizer
(`d3be10c`) beats the old one on total length, but not how much room is left. This experiment measures the
gap between the new optimizer's routes and the exact shortest route, to decide whether further work on
route optimization is worth it or whether effort should go to place extraction instead.

## Key observation (to be checked by the review)

Both versions and the evaluator anchor day 1 at the start point (if any) and each later day at the
previous day's last stop, with no return leg (`stats.mjs` `tripLen`). The trip length is therefore exactly
the length of one open path that visits all stops in the concatenated day order, starting at the start
point (or at the first stop when there is none). Consequences:

1. The shortest possible trip length (OPT) is the shortest open Hamiltonian path from the start point
   (or with a free first stop) through the trip's stops. The day split does not change it: any split of
   that path into consecutive days with any counts gives the same length. So OPT is achievable under any
   per-day count rule the app uses.
2. OPT depends only on the stop set and start point, not on transport mode or input order, so it is
   computed once per stop set (51 sets).

## Data and inputs (no new runs of the app)

- Trips, stop sets and start points: `trips.meta.json` of the 2026-12-11 comparison (seed 20261211,
  306 trips = 51 sets x 3 modes x 2 input types; 4 to 20 stops; 1 to 3 days).
- Routes: the committed outputs of the checked runs, `out-new.json` (new, `d3be10c`) and `out-old.json`
  (old, `3888e7d`). Only trips valid in the earlier run are used; their count is reported. The two files
  are copied into the experiment folder with their SHA-256 recorded.
- Distance: Haversine, same `hav` as before. Road or transit time is not measured (limit, below).

## Method

- OPT: exact Held-Karp dynamic programme over the open path (fixed start when a start point exists,
  otherwise free first stop), n <= 20, with a precomputed distance matrix. The existing `optimalOpen` in
  `stats.mjs` is reused and only made faster; its logic is not changed.
- Secondary (where the gap comes from): FIXED-SPLIT OPT = the shortest route that keeps the new
  optimizer's assignment of stops to days and the day order, and only reorders stops within days. Computed
  exactly by a layered Held-Karp (for each day, from each possible entry stop to each exit stop).
  Order gap = new / FIXED-SPLIT OPT - 1; assignment gap = FIXED-SPLIT OPT / OPT - 1.
- Runtime of the exact solver per stop count, to judge whether it could run inside the app.

## Checks (all must pass, otherwise the result is "undecidable" and no conclusion is drawn)

1. Brute force agreement: for every set with n <= 8, OPT equals the minimum over all permutations
   (within 1e-9 km).
2. Lower bound: OPT <= new, OPT <= old, OPT <= input length, and OPT <= FIXED-SPLIT OPT <= new for
   every valid trip (within 1e-9 km).
3. Equivalence: for every valid trip, `tripLen(days, start)` equals the open path length of the
   concatenated days (within 1e-9 km).
4. Determinism: running the evaluator twice gives identical summary files.

## Measures (all fixed now)

- Gap g = new / OPT - 1 per trip. Reported: median, p90, max, share with g <= 1%, share with g = 0
  (|g| <= 1e-9), by stop count (4, 6, 9, 12, 16, 20) and by days (1, 2, 3).
- Same for the old optimizer and for the input order, for context.
- Set-level view: per set, the median g over its 6 trips; median and p90 over the 51 sets.
- Order gap and assignment gap as above, medians and p90, by days.
- Exact solver runtime: median and max milliseconds per n.

## Decision rule (fixed now)

- "Little room left": median g <= 2% and p90 g <= 5% over the valid trips. Next step: stop route work;
  move effort to place extraction.
- "Room left": otherwise. Next step: if the exact solver's max runtime at the app's realistic stop counts
  (n <= 12) is <= 50 ms, propose using it for those trips; else propose a local improvement step (2-opt or
  Or-opt). The source of the gap (order vs assignment) decides which part to change.
- These are engineering thresholds for a next-step decision, not hypothesis tests; no p-values.

## Limits stated in advance

- Haversine distance, not road distance or transit time; the app's own objective may use travel minutes
  by mode, so a route that is optimal for minutes can show a gap in kilometres.
- Seoul places only, synthetic stop sets, 4 to 20 stops; app use with more stops or other regions is not
  covered.
- OPT ignores anything the app may weigh besides distance (opening hours, stay times, fatigue score,
  balance). If the new optimizer deliberately trades distance for those, part of the gap is intended.
  The report will check the optimizer source for such terms and state which ones exist.
- One run of the optimizer per trip (the earlier A/A check showed it is deterministic).
