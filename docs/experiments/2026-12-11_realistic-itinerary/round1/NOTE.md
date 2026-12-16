# Round 1 caveat (found after the run)

`run.mjs` read unscheduled stops only from a top-level `warning_json.unscheduled` array, while the pipeline
stores them as `warning_json.warnings[] = { kind: "unscheduled", stopIds }`. In round 1, NEW's unscheduled
stops (60 stops in 29 trips, found by the round-1 diagnosis) were therefore scored as visits at the end
of their day, and M6 reported 0 dropped for NEW. Round 1's M6, and M3/M5 for those trips, are wrong;
with the drops counted, NEW would also fail M6 (> 2% of stops and > 1 stop in some trips).
The verdict stays "undecidable" (M1 coverage). Fixed in `run.mjs` with a test before round 2.
