# Verdict: result review of the old vs new algorithm comparison (2026-12-11)

- Target: `5d5a956` (result draft, harness, summaries). Reviewer: Codex (gpt-6.2-sol, high). agy returned an empty result (quota exhausted, about 68 h); its share was reviewed by hand.
- Calls used for this experiment: design review 1 + result review 1 = 2 of 3. The third is one short Codex re-review of the fixes.

| # | Finding | Verdict | Reason | Action |
|---|---|---|---|---|
| 1 | Snapshot restore failure masked by `grep ... \|\| true` | 맞음 | Restore exit status was not checked | `runall.sh` fails on restore error and checks restored row counts; all three runs repeated; same figures |
| 2 | 306 trips reuse 51 stop sets; CI and p treat them as independent | 맞음 | | Set-level sensitivity (bootstrap of set medians, Wilcoxon on set means) reported |
| 3 | Wilcoxon ranked absolute differences, not r; A1 row omitted the upper bound | 맞음 | | Wilcoxon on r; A1 row lists all three conditions |
| 4 | A2 p95 excluded failures; gate closed still printed verdicts | 맞음 (no effect here) | No failures in this run | Failures count as +inf in A2; closed gate or failed controls print "undecidable" only |
| 5 | Single-listed check searched the whole file; empty quote passed; no record | 맞음 | | Scope = chapters line + window; non-empty quote required; positions recorded |
| 6 | 전포 linked to 전포거리 via a variant; "Hanok village photo booth" variant | 맞음 | | Merge links names first; variants that name another item are removed; booth variant removed |
| 7 | No proof corrections preceded scoring | 판단 | The list was frozen before extraction except the booth variant and merge fixes | Hashes logged; scores on the uncorrected list reported (gain +0.179, 10/10) |
| 8 | Validity checked after selection; denominator from gold keys; < 8 gives false | 맞음 | | Denominator = selection list; undecidable if < 8 valid; deviation recorded |
| 9 | Normalisation removed symbols; length rule counted the whole string; exact edges prioritised | 맞음 | | Punctuation only; Korean and Latin characters counted separately; matching order as designed |
| 10 | A/A optional in B; A/A in A ignored validity; random-input check not enforced | 맞음 | | Both A/A controls and the random-input check are required for a verdict |
| 11 | Causal wording about day split; "never" beyond the sample; 3-day trips lack 4-stop sets | 맞음 | | Wording limited to co-occurrence and the observed sample; days compared on 6-20 stops |
| 12 | Track mismatch described as a deviation; download failures all on Korean tracks | 맞음 | 15 of 15 failures were Korean tracks | Eligibility, track choice and failures reported separately; scope limited to these 10 videos |
| 13 | Several report figures not reproducible from committed summaries | 맞음 | | Transcript-only, exposure, days on same stop counts, worst cases and balance now in the summaries |
| 14 | Small case input not a reversal; script always exits 0 | 맞음 | | Report states L3,L1,L4,L2; script asserts and exits 1 on failure |
| 15 | Bootstrap and normalisation duplicated across files | 맞음 | | Shared `bootstrap` and `normName` in `stats.mjs` |

## Short re-review of the fixes (`ed418d6`, Codex, call 3 of 3)

No calls remain; confirmed findings were applied without another review.

| # | Finding | Verdict | Action |
|---|---|---|---|
| R1 | Runtime figures were from the first runs | 맞음 | Updated to the checked runs (3.9 / 5.6 and 3.7 / 5.3 ms) |
| R2 | "Uncorrected list" was scored after the merge fixes, so it did not show the first list | 맞음 | First frozen list from `5d5a956` (SHA-256 `1cd558bd`) scored with the current scorer: same verdicts; all three lists reported |
| R3 | Single-listed quotes accepted from chapter titles; 전포 quote points at 전포역 | 맞음 | Quote must be in the title/transcript window (Songdo cable car, AtoZ dropped); 전포 dropped |
| R4 | "Lotte Mall Christmas Market" left as a variant of 롯데몰 | 맞음 | Variant removed |
| R5 | A/A skipped trips where only one new run was valid; length comparison removed | 맞음 | A/A covers all planned trips, validity, order and length |
| R6 | Random-input check limited to trips valid in both versions | 맞음 | Each version checked against all planned random-input trips |
| R7 | Bootstrap lower index moved from 49 to 50 (looser) | 맞음 | Restored to index 49 |
| R8 | Report said the app's track rule; harness follows only the yt-dlp path | 맞음 | Report states the harness order and the timedtext fallback difference |
| R9 | Exposure check silently skipped without code files | 맞음 | Code files required; all summaries use them |
| R10 | Latin length counted only a-z | 맞음 | Unicode Latin script |
| R11 | Median wording overgeneral; "exact ties" stronger than the 1e-9 rule | 맞음 | Reworded to the observed counts |
| R12 | Unused `bootMedianCI` duplicated resampling | 맞음 | Removed |
