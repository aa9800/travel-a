# Verdict: design review of the realistic itinerary evaluation (2026-12-11)

- Target: `627e7f6` (draft design). Reviewer: Codex (gpt-6.2-sol). Call 1 of 3 for this experiment.
- All findings applied in the revised design before any run.

| # | Finding | Verdict | Action |
|---|---|---|---|
| 1 | Scorecard overlaps NEW's objective; CUR never got opening hours | 맞음 | Claim limited to "meets the pre-registered scorecard on these synthetic Seoul trips"; gain includes the data effect; no claim about real travellers |
| 2 | M2 denominator depended on the output; double hits, zero opportunities, bar-only, closed meals undefined | 맞음 | Opportunities from a matching on the input; hits by matching; window ends, min stay, closed and bar-only rules fixed; zero-opportunity trips excluded |
| 3 | Replay from 10:00 differs from stored schedules; initial times, null stay, waiting undefined | 맞음 | Replay is primary, stored schedule secondary; initial times, stay default and a 60-min wait rule fixed |
| 4 | No start point, empty days, past midnight, break time, overtime sum undefined | 맞음 | All fixed in replay rules and metric definitions |
| 5 | transit vs CUR `subway`; walk km not recoverable from totals; M4 not in the verdict | 맞음 | Mode mapping fixed; contract rev 2 adds per-leg `walkKm`; M4 joins the verdict per mode |
| 6 | M1 could pass on trips without known hours; < 20 CUR violations skipped the check | 맞음 | M1 on trips with known-hours visits; non-worsening always applies; coverage minimum or undecidable |
| 7 | Thresholds: point vs CI, zero ratios, p90 formula, totals hiding bad days, drops, Wilcoxon independence, index wording | 맞음 | Each fixed; bootstrap keeps mode triplets; per-trip drop cap; Wilcoxon on set means; index formula stated |
| 8 | Validity and A/A too weak | 맞음 | Partition check, success and analysis row, A/A on orders, times and unscheduled; 95% valid minimum; precedence fixed |
| 9 | Sampling over-represents some trip types; arranged input not covered; constraint conflicts | 맞음 | Fixed strata, conflict priority, arranged input as a secondary run |
| 10 | Dev/eval leakage [추측] | 판단 | Seed ranges differ; overlap is recorded; frozen commit recorded before the run |
| 11 | Cache could hold estimates or miss reordered pairs | 맞음 | All ordered pairs prefilled, hashed, read only; estimate on walk/car makes the run undecidable |
| 12 | ABL mixed effects | 맞음 | ABL swaps only the matrix; attribution limited to the travel model |
