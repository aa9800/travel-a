# Result: current vs realistic itinerary optimiser (2026-12-11)

Status: final after the Codex result review (verdicts: `docs/reviews/2026-12-11_realistic-itinerary_result-review.md`).
Design: `2026-12-11_realistic-itinerary_design.md` (with the round 2 amendment). Data:
`2026-12-11_realistic-itinerary/round2/` (summary, freeze record, deviations, raw outputs). The pass made
before the day-window fix is kept in `round2/end20/`; round 1 history in `round1/` with `round1/NOTE.md`.

## Verdict

**Undecidable.** Control 5 (M1 coverage) fails: only 16 sets and 16 input visits have known opening
hours (minimum 30 sets and 100 visits). In the evaluation pool 35 of 581 places have known hours (OSM);
the opening-hours spot check of the design is still pending (9 candidates, no official website found).
All other controls pass (unit cases, validity 180/180 for every run, A/A identical including departure
times, frozen cache with no miss). Even with M1 set aside NEW would not pass: M3 and M6 fail.

## Harness corrections made after seeing outputs (no threshold or scoring rule changed)

1. `run.mjs` read unscheduled stops from the wrong field and then counted them as visits
   (`f31174e`, `a11d583`).
2. `gen.mjs` did not pass the design's 10:00-21:00 day window, so NEW and ABL scheduled to the app
   default 20:00 while scoring used 21:00 (CUR ignores the end time). `evaluate.mjs` compared a missing
   `leave` field in the A/A check (`cc3b589`). The same seed 7400 and pool were used; the regenerated
   inputs equal the earlier ones except the day window (checked). Found by the result review.

Each correction repeated the affected steps; the earlier outputs are archived (see `round2/deviations.log`).

## Round 2 scorecard (replay basis, 180 random-input trips, seeds 7401-7460)

| Rule | Criterion | CUR | NEW | Result |
|---|---|---|---|---|
| M1 closed visits | coverage first | 3 | 0 | undecidable (coverage) |
| M2 meal hit rate | mean diff >= +0.20 and CI low > 0 | | +0.396 (95% CI +0.336 to +0.459) | pass |
| M3 travel minutes | median ratio <= 1.05 and p90 <= 1.25 | 14,047 min total | 14,124 min total; median 1.102, p90 1.371 | **fail** |
| M4 walk-over days | NEW <= CUR per mode | walk 14, transit 0, car 0 | 0, 0, 0 | pass |
| M5 overtime past 21:00 | total and > 30 min days NEW <= CUR | 1,256 min, 9 days | 0 min, 0 days | pass |
| M6 dropped stops | <= 2% of stops and <= 1 per trip | 0 | 35 of 1,752 (2.0%), up to 8 in one trip | **fail** |
| M7 restaurants in a row (report only) | | 225 | 16 | |

Day-window fix effect (same inputs, before -> after): NEW drops 52 -> 35 stops, meal gain +0.363 ->
+0.396, M3 median 1.065 -> 1.102 (NEW keeps more stops, so travels more).

Same visits only (the 1,717 visits both kept, exploratory): CUR overtime 336 min on 6 days vs NEW 0;
travel CUR 12,956 vs NEW 14,124 min, M3 median 1.107.

Stored-schedule basis (secondary): M3 median 1.597. CUR's stored travel column holds only legs between
visits (not the leg from the start), and CUR's own travel model differs from the shared matrix used in
replay; stored overtime for CUR is lower than replay. Reported, not interpreted.

Ablation (NEW vs NEW with the estimate matrix): total travel 15,545 -> 14,124 min (median ratio 0.973).
Visit sets differ (NEW drops 35, ABL 13), so this is the effect of the matrix on the whole output, not on
travel alone; on common visits 14,999 -> 14,109 min (about -6%). Meal hit rate difference +0.013
(CI -0.010 to +0.037); the interval includes 0, which does not prove the two are equal.

## Interpretation (within the claim allowed by the design)

- On these synthetic Seoul trips NEW places meals at meal times far more often and rarely puts
  restaurants back to back.
- Observed outputs have no overtime past 21:00 and no walking over the cap, but part of this comes from
  dropping stops: 27 of 360 runs drop at least one stop (walk 19, transit 4, car 4). On the visits both
  kept, CUR still runs late (336 min) and NEW does not.
- Per trip NEW travels more (median +10%, p90 +37%), so the travel criterion fails.
- Round 1 is not comparable: its numbers had the unscheduled reading bug and a different sample; round 2
  is a separate evaluation from the same place pool (many places overlap with round 1).

## Limits

- Opening hours are known for too few places to test closures; M1 says nothing.
- Synthetic trips, Seoul only, 5-16 stops; 30 sets start from area centroids and 30 have no start point.
  Transit times are estimates in both systems' scoring.
- The scorecard overlaps with NEW's objective; CUR never had place profiles; gains include the data.
- The arranged-input secondary result is not reported here; both systems rarely kept the arranged order.
- The cache control checks the replay matrix, not whether a NEW run fell back to the estimate matrix or
  to the legacy optimiser; to be logged in the harness before round 3.

## Next steps suggested by the result

1. Do not drop stops silently: when a day cannot fit, prefer running a little late or (walk mode)
   suggesting transit, and leave removal to the user.
2. Reduce per-trip travel (day assignment) without losing the meal gain.
3. Get opening hours for more places (TourAPI) so M1 can be tested; log the run path in the harness.
4. Re-evaluate with fresh seeds after those changes.
