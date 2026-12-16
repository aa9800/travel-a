// Usage: node evalB.mjs <gold.json> <selection.json> <old1> <new1> <old2> <new2> [codeFiles...]
import fs from "node:fs";
import { wilcoxonLess, bootstrap, mean, normName as norm } from "./stats.mjs";
const [Gf, Sf, O1f, N1f, O2f, N2f, ...codeFiles] = process.argv.slice(2);
const [G, O, N, O2, N2] = [Gf, O1f, N1f, O2f, N2f].map((f) => JSON.parse(fs.readFileSync(f)));
const selected = JSON.parse(fs.readFileSync(Sf)).chosen.map((v) => v.id);
const out = { selected: selected.length };
out.aa = { oldSame: JSON.stringify(O) === JSON.stringify(O2), newSame: JSON.stringify(N) === JSON.stringify(N2) };
const validity = selected.map((id) => ({ id, transcriptOld: O[id]?.transcriptChars ?? 0, transcriptNew: N[id]?.transcriptChars ?? 0, gold: G[id]?.length ?? 0 }))
  .map((v) => ({ ...v, valid: v.transcriptOld >= 500 && v.transcriptNew >= 500 && v.gold >= 3 }));
out.validity = validity; const ids = validity.filter((v) => v.valid).map((v) => v.id);
out.gate = { valid: ids.length, ok: ids.length >= 8 };
if (!out.gate.ok || !out.aa.oldSame || !out.aa.newSame) { out.verdict = "undecidable"; console.log(JSON.stringify(out, null, 1)); process.exit(0); }
const koLen = (s) => (s.match(/[가-힣]/g) ?? []).length, latLen = (s) => (s.match(/\p{Script=Latin}/gu) ?? []).length;
function edge(c, g, lenient) { const cn = norm(c); const fs_ = [g.name, ...(g.variants ?? [])].map(norm);
  if (fs_.includes(cn)) return true; if (!lenient) return false;
  return fs_.some((f) => { const [sh, lo] = cn.length <= f.length ? [cn, f] : [f, cn]; return (koLen(sh) >= 3 || latLen(sh) >= 4) && lo.includes(sh); }); }
// Maximum bipartite matching (Kuhn): reference items in list order, candidates in output order (design).
function match(cands, gold, lenient) { const owner = new Array(cands.length).fill(-1);
  const adj = gold.map((g) => cands.map((c, j) => (edge(c, g, lenient) ? j : -1)).filter((j) => j >= 0));
  const tryG = (i, seen) => { for (const j of adj[i]) { if (seen.has(j)) continue; seen.add(j); if (owner[j] < 0 || tryG(owner[j], seen)) { owner[j] = i; return true; } } return false; };
  for (let i = 0; i < gold.length; i++) tryG(i, new Set());
  return owner.map((i, j) => (i >= 0 ? [cands[j], gold[i].name] : null)).filter(Boolean); }
function score(cands, gold, lenient) { const pairs = match(cands, gold, lenient); const m = pairs.length; const p = cands.length ? m / cands.length : 0, r = gold.length ? m / gold.length : 0;
  return { n: cands.length, m, p, r, f1: p + r ? 2 * p * r / (p + r) : 0, pairs }; }
function compare(field, lenient) { const per = ids.map((id) => ({ id, gold: G[id].length, old: score(O[id][field], G[id], lenient), new: score(N[id][field], G[id], lenient) }));
  const d = per.map((x) => x.new.f1 - x.old.f1); const bs = bootstrap(d, mean, 2000, 11);
  const avg = (k, v) => mean(per.map((x) => x[v][k]));
  return { macro: { old: { p: avg("p", "old"), r: avg("r", "old"), f1: avg("f1", "old") }, new: { p: avg("p", "new"), r: avg("r", "new"), f1: avg("f1", "new") } },
    meanF1Diff: mean(d), ci95: [bs[Math.floor(0.025 * bs.length) - 1], bs[Math.ceil(0.975 * bs.length) - 1]], wilcoxonGreater: wilcoxonLess(d.map((x) => -x)),
    recallUp: per.filter((x) => x.new.r > x.old.r + 1e-12).length, per }; }
out.exact = compare("app", false); out.lenient = compare("app", true); out.transcriptOnlyExact = compare("appTranscriptOnly", false);
out.B1pass = out.exact.meanF1Diff >= 0.05 && out.exact.ci95[0] > 0; out.B2met = out.exact.recallUp >= 7;
// Development exposure: reference items whose name or a variant appears literally in the new code or tests.
if (!codeFiles.length) throw new Error("exposure check needs the new code and test files");
const code = codeFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");
const expo = { flagged: [], unflagged: { n: 0, oldHit: 0, newHit: 0 }, flaggedHits: { n: 0, oldHit: 0, newHit: 0 } };
for (const id of ids) { const hitO = new Set(out.exact.per.find((x) => x.id === id).old.pairs.map((p) => p[1])), hitN = new Set(out.exact.per.find((x) => x.id === id).new.pairs.map((p) => p[1]));
  for (const it of G[id]) { const fl = [it.name, ...(it.variants ?? [])].some((v) => code.includes(v)); const bucket = fl ? expo.flaggedHits : expo.unflagged;
    if (fl) expo.flagged.push(`${id}:${it.name}`); bucket.n++; bucket.oldHit += hitO.has(it.name); bucket.newHit += hitN.has(it.name); } }
out.exposure = expo;
console.log(JSON.stringify(out, null, 1));
