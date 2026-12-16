# Verdict: design review of the route optimality gap experiment (2026-12-11)

- Target: `a1be9c6`. Reviewer: Codex (gpt-6.2-sol). Call 1 of 3 for that design.
- Outcome: the design is withdrawn, not run. The user then set the goal to realistic, traveller-centred
  plans (meals, opening hours, mode); a straight-line gap no longer answers the question.

| # | Finding | Verdict | Action |
|---|---|---|---|
| 1 | `out-new.json`, `out-old.json`, `trips.meta.json` were not committed; gaps cannot be recomputed from the repo | 맞음 | Noted as a reproducibility gap of the 2026-12-11 comparison; outputs stay in the session scratchpad. The new design stores its trip and output files in the repo |
| 2 | The app optimises mode-specific minutes, parking and walk clusters, so a km gap can mislead the decision | 맞음 | Main reason for withdrawal; the new design scores travel minutes on a common road-network matrix |
| 3 | Equivalence holds for Haversine incl. empty days and no start point | 맞음 | Kept as a fact |
| 4-8 | Fixed-split procedure, determinism vs runtime, solver thresholds, p90 definition, sample composition | 맞음 | Not applied (design withdrawn); p90 and bootstrap definitions are stated in the new design |
