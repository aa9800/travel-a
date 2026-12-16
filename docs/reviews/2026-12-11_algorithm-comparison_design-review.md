# Verdict: design review of the old vs new algorithm comparison (2026-12-11)

- Target: `docs/experiments/2026-12-11_algorithm-comparison_design.md` at `357c288`.
- Reviewer: Codex (gpt-6.2-sol, high), design review only (skill codex-review §5). Calls used: 1 of 3; two remain for the result review. agy is out of quota.

| # | Finding | Verdict | Reason | Action |
|---|---|---|---|---|
| 1 | Excluding failed pairs lets a few good pairs pass; return value unchecked | 맞음 | Both versions return `false` without throwing when a trip is missing | Validity definition (return true, analysis row, same stop ids, gapless order), validity gate, A2 over all planned trips |
| 2 | Start point rule: first day only, later days chain from previous day's last stop | 맞음 | Matches both versions (old 1652/1719, new 2718/2788) | Evaluator and input control use the chain rule |
| 3 | `parseJson3Transcript` is internal in both versions; raw chapter objects break the old extractor | 맞음 | Checked both files | Export line appended in both throwaway copies; chapter titles normalised as in the app |
| 4 | No rules for failed downloads, empty captions, empty candidates or references | 맞음 | | Validity rule for videos, replacement rule, zero handling, gate of 8/10 |
| 5 | Containment and particle stripping create false matches; one-to-one matching undefined | 맞음 | `서울역` vs `서울역사박물관` example holds | Primary rule exact plus recorded variants, no particle stripping, deterministic maximum matching; containment only as sensitivity |
| 6 | One model annotator plus 2 spot checks; 20,000-char window | 맞음 | | Two independent annotators with quotes, merge rule, agreement rate; reference scope = the 20,000-char window |
| 7 | Development exposure beyond the two screenshot videos | 판단 | Cannot be ruled out; a fully independent holdout is not available | Flag gold names that appear literally in new code/tests and report recall on unflagged items |
| 8 | Same auto-distribute flag does different work; mechanism not separable; input control may misfire | 맞음 | New version pins lodging and may keep the original plan | Claim limited to end to end; report how often the new version kept the input plan; arranged-input condition; control relaxed for arranged input |
| 9 | Haversine is a proxy and close to the new version's own criterion | 맞음 | | Claim scoped to straight-line distance, stated in the report |
| 10 | Input contract (env, transport per stop, times) missing | 맞음 | | Fixed per-stop values, single transport per trip, env variables named without values |
| 11 | Ordering-gap analysis on each version's own days is confounded | 맞음 | | Removed |
| 12 | json3 skips track choice and the WebVTT parser; chapter order differs | 맞음 | | Track choice follows the app; claim limited to fixed json3 input; transcript-only ablation added |
| 13 | A1 mixes a sample threshold with a zero-difference test; A2 allows large regressions; A3 diluted by 1-day trips | 맞음 | | A1 adds one-sided CI; A2 adds p95 <= +5%; A3 multi-day only plus worse-share <= 25% |
| 14 | B1 is a mean but the CI was for medians; B2 7/10 is not significant | 맞음 | | Bootstrap CI of the mean for B1; B2 labelled a technical target, ties defined |
| 15 | Generalisation: one city, 5 per cell, no 4-5 stop trips; video sampling mixes language and city | 맞음(일부) | | 4-stop trips added, same stops reused across transport and input type, per-factor results exploratory; Seoul and Busan queries in both languages; single-city limit stated |
