# Experiment design: old vs new route optimizer and subtitle place extraction

Status: design, revised after the Codex design review (verdict table
`docs/reviews/2026-12-11_algorithm-comparison_design-review.md`). Frozen when the first run starts.
Date: 2026-12-11.

## Question

The route optimizer (`apps/api/src/modules/trips/trips.optimizer.js`) and the rule-based subtitle place
extractor (`apps/api/src/modules/ai-lab/aiLab.service.js`) were reworked on 2026-12-06/07 (commits
`e33e5be`, `07e9cd1` and later fixes). Does the current code do measurably better than the code just
before the rework?

- Old: `3888e7d` (= `e33e5be^`). New: `357c288` (the design commit; the code under test is unchanged since
  `fb0f12b`).
- Each version runs from its own throwaway checkout (`git worktree`, shared `node_modules`), so imports and
  helpers match what shipped at that commit.

## Part A: route optimizer (end to end)

### What is and is not claimed

- Claimed: whole-trip **straight-line (Haversine) route length** of what each version saves when called the
  way the app calls it (`optimizeTripRoute(userId, tripId)`, no manual order, so both take their automatic
  day redistribution path).
- Not claimed: real road or transit time, or which part of the rework (ordering search, day redistribution,
  keeping the original plan) causes a difference. Both versions optimise their own time-based cost models,
  which changed between versions, and the new version compares candidates with a distance-like estimate
  when no keys are set, so this metric is close to the new version's own selection criterion. The report
  states this.
- Reported but not decomposed: how often the new version kept the input plan unchanged (day assignment and
  order identical to the input).

### Hypotheses (pre-registered)

- A1 (main): median paired relative change r = (new - old) / old over valid pairs is <= -3% (sample
  criterion) **and** the upper end of the one-sided 95% bootstrap interval of the median r is < 0
  **and** the one-sided Wilcoxon signed-rank p < 0.05.
- A2 (no harm): counted over **all planned trips** (a failed trip counts as not passing): r <= +1% in at
  least 90% of trips, **and** the 95th percentile of r is <= +5%.
- A3 (day balance, multi-day trips only): median paired difference of stops-per-day standard deviation
  (new - old) <= 0 **and** the share of multi-day trips where the new balance is worse is <= 25%.
- Runtime per trip (median, p95) is reported with no pass bar.
- Validity gate: if fewer than 95% of planned trips are valid pairs, or either version fails more than 5% of
  trips, A1 to A3 are "undecidable" and only the failures are reported. Zero valid pairs is undecidable.

### Data

- Place pool: the 45 Seoul places with coordinates in the local `places` table (the app's own demo data).
- Grid: stops per trip {4, 6, 9, 12, 16, 20} x days {1, 2, 3} x transport {car, subway, walk} x input
  type {random, arranged}, 3 trips per cell; cells with stops < 2 x days are skipped (4 stops x 3 days).
  The same sampled stop set is reused across the three transport types and both input types, so those
  factors are compared on identical places. Total planned trips are recorded by the generator.
- random input: stops in a seeded random order, spread round-robin over days.
- arranged input: stops split into day groups by sorting on longitude (contiguous chunks), then each day
  ordered by nearest neighbour from the day's anchor. This represents an already sensible plan.
- Half of the stop sets (alternating) get a start point (lodging) taken from the pool and not among the
  stops, stored as `theme_json.startPoint = {lat, lng, name}`. Region `korea`.
- Every stop gets the same transport type within a trip, category `sight`, arrival 10:00, leave 11:00,
  stay 60 minutes. Mixed transport is out of scope.
- Seed 20261211.

### Procedure

1. Create database `travel_bench` in the local MySQL (the app database is not touched) with the current
   schema copied from the app database (`mysqldump --no-data`); both versions read the same columns.
   Insert one benchmark user, the pool places and the trips; dump this as the snapshot.
2. For each run (old, new, new again for the A/A control), restore the snapshot and call that version's
   `optimizeTripRoute` for every trip in the same order in one Node process with
   `TRIPFLOW_SKIP_DOTENV=1`, the `MYSQL_*` connection variables pointing at `travel_bench` (values not
   recorded), and no `GOOGLE_*`, `KAKAO_*` or `GEMINI_*` keys, so no external API is called.
3. A trip is a **valid result** for a version only if the call returns `true`, does not throw, writes an
   analysis row during that call (`trip_analyses` row count for the trip increases), keeps exactly the same
   set of stop ids, and leaves each day's `stop_order` as 1..n without gaps. Anything else is a failure,
   recorded with its reason.
4. Scoring (one evaluator, belongs to neither version): day 1 starts at the start point when there is
   one; each later day starts at the last stop of the previous non-empty day; no return leg; sum of
   Haversine legs. The same rule scores the input plan.

### Controls (Part A)

- Input control: the input plan's length is reported for every trip. Expected: both versions are shorter
  than random input in most trips; for arranged input, being equal or slightly longer is not an error.
  If a version is longer than the random input in more than 10% of random-input trips, the harness is
  checked before results are reported.
- A/A control: the second new run must give identical lengths in every trip; any difference is reported
  before results.
- Known small case: a 4-stop, 1-day walk trip on a straight line given in reversed order must come back
  in line order from both versions (call sanity check, run first).

## Part B: subtitle place extraction (rule-based path, fixed input)

### What is and is not claimed

- Claimed: extraction quality of each version's rule-based extractor on the same fixed caption input
  (`json3` caption file, title, chapter titles), with the app's post-processing (`dedupeCandidates` then the
  first 24, as in `analyzeYoutubeVideo` without Gemini).
- Not claimed: the effect of the new WebVTT parser, Gemini extraction, or map verification. Caption track
  choice follows the app (manual captions before automatic, Korean track first), but the format is forced
  to `json3`, which both versions parse with identical code.

### Hypotheses (pre-registered)

- B1 (main): mean paired difference of per-video F1 (new - old) >= 0.05 **and** the lower end of its 95%
  bootstrap interval > 0.
- B2 (technical target, not a significance test): recall is higher with the new code on at least 7 of the
  10 videos; ties count as not higher.
- Precision per video is reported with no pass bar.
- Validity gate: if fewer than 8 of 10 videos are valid, B1 and B2 are undecidable.

### Data

- Selection, recorded before extraction: search date, query, and the original rank. Queries (search done
  with `yt-dlp "ytsearch20:<query>"`): "서울 여행 브이로그", "부산 여행 브이로그", "Seoul travel vlog",
  "Busan travel vlog", "Tokyo travel vlog". From each query take the first 2 results in rank order that
  are 5 to 40 minutes long, have a caption track in the query's language (manual or automatic), come from
  a channel not already chosen, and are not `dH9dGpSD8kQ` or `0nTO4zSEpOs`. Video ids, titles, channels
  and SHA-256 of each caption file are recorded.
- A video is **valid** if its caption file downloads, parses to at least 500 characters in both versions,
  and has at least 3 reference places. If a chosen video fails this, the next result of the same query is
  taken (the replacement and the reason are recorded); this check uses only the caption length and the
  reference list, never extractor output.
- Each version gets the same arguments as in the app: the version's own `parseJson3Transcript(data)`, the
  title, and chapter titles normalised the same way as the app (`chapter.title`, whitespace collapsed,
  empty removed). In both throwaway checkouts a copy of `aiLab.service.js` gets one appended line that
  exports the needed internal functions; nothing else changes.
- Input-ablation (exploratory): each version also runs with transcript only (title "" and no chapters).

### Reference list

- Two separate subagents (Claude Sonnet), which never see either version's output, each read the title,
  chapter titles and the transcript as parsed by the **old** parser (identical code in both versions),
  limited to the first 20,000 characters of `title + " " + transcript` (the window both extractors read).
  Each lists every specific, mappable place mentioned (attractions, shops, restaurants, cafés, markets,
  stations, parks, beaches, named streets and neighbourhoods; not city, province or country names), with
  the exact quoted text where it appears and any spelled variants used in the text.
- I merge the two lists: an item both list is kept; an item only one lists is kept only if its quote is
  found verbatim in the transcript window and it fits the definition. The merged list and the
  agreement rate between the two annotators are recorded and frozen before scoring.
- Gold names that appear as literal strings in the new code or its tests (development exposure) are
  flagged; recall on unflagged items is reported separately.

### Scoring

- Normalisation for matching: lowercase (Latin), remove spaces and punctuation. No particle stripping.
- Primary rule: a candidate matches a reference item if its normalised form equals the item's normalised
  name or one of its recorded variants. Matching is one-to-one, computed as a maximum bipartite matching;
  among equal-size matchings the one found by processing reference items in list order and candidates in
  output order is used (deterministic).
- Sensitivity rule (reported, not used for the hypotheses): additionally allow containment when the shorter
  string has at least 3 Korean or 4 Latin characters.
- Per video: precision = matched / candidates (0 if there are no candidates), recall = matched / reference
  items, F1 = 0 if precision + recall = 0.

### Controls (Part B)

- A/A control: each version runs twice on the same files; outputs must be identical.
- Exact-only and sensitivity scoring are both reported.

## Analysis

- Paired per trip / per video. Wilcoxon signed-rank one-sided, zero differences dropped, ties ranked by
  average, normal approximation with tie correction for n >= 20. Bootstrap intervals: 2,000 resamples, fixed
  seed; for medians (A1) and means (B1).
- Per-factor results (stops, days, transport, start point, input type) are exploratory, with no pass bar.

## Threats and limits

- One city's 45 places; synthetic trips. Results describe this generator's trips, not all real trips.
- Straight-line distance only (see Part A claim). A version that models transit time better may look worse.
- The new version may keep the input plan when its candidate is longer by its own estimate; this is part of
  the behaviour under test.
- Reference lists come from two model annotators and my merge, not human annotators; results are reported as
  indicative. 10 videos is a small sample.
- The new extractor contains literal place names from development (for example in exception lists and tests);
  the flagged-item analysis shows how much this matters.
- The old and new extractors both cap and truncate inputs; places beyond the 20,000-character window are out of
  scope for the primary scores.

## Outputs

- Harness and raw results are kept outside the repo during the run; the harness and summary tables are
  committed under `docs/experiments/` with the result report
  `docs/experiments/2026-12-11_algorithm-comparison_result.md`, which is final only after the result review.
