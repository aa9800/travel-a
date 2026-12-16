// Usage: node evalA.mjs out-old.json out-new.json out-new2.json
import fs from "node:fs";
import { tripLen, pathLen, median, quantile, stdev, wilcoxonLess, bootstrap, mean } from "./stats.mjs";
const meta = JSON.parse(fs.readFileSync(new URL("./trips.meta.json", import.meta.url)));
const [O, N, N2] = process.argv.slice(2).map((f) => new Map(JSON.parse(fs.readFileSync(f)).map((x) => [x.tripId, x])));
const planned = meta.trips.length;
const sig = (days) => days.map((d) => d.map((p) => p.placeId).join(">")).join("|");
const invalid = { old: [], new: [], new2: [] }; const rows = []; const aa = { compared: 0, mismatch: 0, new2Invalid: 0 };
for (const t of meta.trips) {
  const o = O.get(t.tripId), n = N.get(t.tripId), n2 = N2.get(t.tripId);
  if (!o?.valid) invalid.old.push([t.tripId, o?.reasons ?? ["missing"]]); if (!n?.valid) invalid.new.push([t.tripId, n?.reasons ?? ["missing"]]);
  if (!n2?.valid) { invalid.new2.push([t.tripId, n2?.reasons ?? ["missing"]]); aa.new2Invalid++; }
  aa.compared++; if (!!n?.valid !== !!n2?.valid) aa.mismatch++; else if (n?.valid && (sig(n.days) !== sig(n2.days) || Math.abs(tripLen(n.days, t.start) - tripLen(n2.days, t.start)) > 1e-9)) aa.mismatch++;
  const valid = !!(o?.valid && n?.valid);
  const lo = valid ? tripLen(o.days, t.start) : NaN, ln = valid ? tripLen(n.days, t.start) : NaN;
  rows.push({ ...t, valid, input: tripLen(t.input, t.start), old: lo, new: ln, rel: valid ? (ln - lo) / lo : Infinity,
    newKeptInput: valid && sig(n.days) === sig(t.input), oldKeptInput: valid && sig(o.days) === sig(t.input),
    daysOld: valid ? o.days.map((d) => d.length) : null, daysNew: valid ? n.days.map((d) => d.length) : null,
    balOld: valid ? stdev(o.days.map((d) => d.length)) : NaN, balNew: valid ? stdev(n.days.map((d) => d.length)) : NaN, msOld: o?.ms, msNew: n?.ms });
}
const V = rows.filter((r) => r.valid);
const gate = { planned, valid: V.length, invalidOld: invalid.old.length, invalidNew: invalid.new.length };
gate.ok = V.length > 0 && V.length >= 0.95 * planned && invalid.old.length <= 0.05 * planned && invalid.new.length <= 0.05 * planned;
const R = V.filter((r) => r.inputType === "random");
const plannedRandom = meta.trips.filter((t) => t.inputType === "random");
const longerThanInput = (M) => plannedRandom.filter((t) => { const r = M.get(t.tripId); return r?.valid && tripLen(r.days, t.start) > tripLen(t.input, t.start) + 1e-9; }).length;
const randomPerVersion = { planned: plannedRandom.length, oldLonger: longerThanInput(O), newLonger: longerThanInput(N) };
const controls = { aa, aaOk: aa.mismatch === 0 && aa.new2Invalid === 0,
  randomInput: { n: R.length, oldLongerThanInput: R.filter((r) => r.old > r.input + 1e-9).length, newLongerThanInput: R.filter((r) => r.new > r.input + 1e-9).length },
  arrangedInput: (() => { const A = V.filter((r) => r.inputType === "arranged"); return { n: A.length, oldLongerThanInput: A.filter((r) => r.old > r.input + 1e-9).length, newLongerThanInput: A.filter((r) => r.new > r.input + 1e-9).length }; })() };
controls.randomPerVersion = randomPerVersion;
controls.randomInputCheckOk = randomPerVersion.oldLonger <= 0.1 * randomPerVersion.planned && randomPerVersion.newLonger <= 0.1 * randomPerVersion.planned;
const out = { gate, invalid, controls };
if (!gate.ok || !controls.aaOk || !controls.randomInputCheckOk) { out.verdict = "undecidable"; console.log(JSON.stringify(out, null, 1)); process.exit(0); }
const rel = V.map((r) => r.rel);
const bMed = bootstrap(rel, median, 2000, 7);
const wilRel = wilcoxonLess(rel);
const A1 = { medianRel: median(rel), oneSided95Upper: quantile(bMed, 0.95), ci95: [quantile(bMed, 0.025), quantile(bMed, 0.975)], wilcoxonOnRel: wilRel };
A1.conditions = { medianAtMostMinus3pct: A1.medianRel <= -0.03, upperBelow0: A1.oneSided95Upper < 0, wilcoxonP: wilRel.p < 0.05 };
A1.pass = Object.values(A1.conditions).every(Boolean);
// A2 over all planned trips: failures count as above every bar (rel = +Infinity).
const relAll = rows.map((r) => r.rel);
const A2 = { shareWithin1pctOfPlanned: relAll.filter((x) => x <= 0.01).length / planned, p95RelPlanned: quantile(relAll, 0.95), maxRelValid: Math.max(...rel) };
A2.pass = A2.shareWithin1pctOfPlanned >= 0.9 && A2.p95RelPlanned <= 0.05;
const M = V.filter((r) => r.days > 1); const bd = M.map((r) => r.balNew - r.balOld);
const A3 = { n: M.length, medianDiff: median(bd), worseShare: bd.filter((x) => x > 1e-9).length / M.length, betterShare: bd.filter((x) => x < -1e-9).length / M.length };
A3.pass = A3.medianDiff <= 0 && A3.worseShare <= 0.25;
// Sensitivity: 51 stop sets are the sampling units (each set reused for 3 modes x 2 input types).
const bySet = new Map(); for (const r of V) (bySet.get(r.set) ?? bySet.set(r.set, []).get(r.set)).push(r.rel);
const setMeans = [...bySet.values()].map(mean), setMedians = [...bySet.values()].map(median);
const bSet = bootstrap(setMedians, median, 2000, 9);
const sensitivityBySet = { sets: bySet.size, medianOfSetMedians: median(setMedians), ci95: [quantile(bSet, 0.025), quantile(bSet, 0.975)], oneSided95Upper: quantile(bSet, 0.95), wilcoxonOnSetMeanRel: wilcoxonLess(setMeans), meanOfSetMeans: mean(setMeans) };
const wtl = { newShorter: V.filter((r) => r.rel < -1e-9).length, tie: V.filter((r) => Math.abs(r.rel) <= 1e-9).length, newLonger: V.filter((r) => r.rel > 1e-9).length };
const kept = { newKeptInput: V.filter((r) => r.newKeptInput).length, newKeptInputRandom: R.filter((r) => r.newKeptInput).length, oldKeptInput: V.filter((r) => r.oldKeptInput).length };
const totalsKm = { input: V.reduce((a, r) => a + r.input, 0), old: V.reduce((a, r) => a + r.old, 0), new: V.reduce((a, r) => a + r.new, 0) };
const runtimeMs = { old: { median: median(V.map((r) => r.msOld)), p95: quantile(V.map((r) => r.msOld), 0.95) }, new: { median: median(V.map((r) => r.msNew)), p95: quantile(V.map((r) => r.msNew), 0.95) } };
const f = {}; for (const r of V) for (const k of [`stops=${r.stops}`, `days=${r.days}`, `mode=${r.mode}`, `input=${r.inputType}`, `start=${r.withStart}`]) (f[k] ??= []).push(r.rel);
const byFactor = Object.fromEntries(Object.entries(f).sort().map(([k, v]) => [k, { n: v.length, medianRel: median(v), meanRel: mean(v), newShorter: v.filter((x) => x < -1e-9).length, newLonger: v.filter((x) => x > 1e-9).length }]));
// Days compared on the same stop counts (6..20, since 3-day trips have no 4-stop sets).
const same = {}; for (const r of V.filter((r) => r.stops >= 6)) (same[`days=${r.days}`] ??= []).push(r.rel);
const byDaysStops6plus = Object.fromEntries(Object.entries(same).map(([k, v]) => [k, { n: v.length, medianRel: median(v), meanRel: mean(v), newShorter: v.filter((x) => x < -1e-9).length, newLonger: v.filter((x) => x > 1e-9).length }]));
const worst = V.slice().sort((a, b) => b.rel - a.rel).slice(0, 6).map((r) => ({ id: r.tripId, set: r.set, stops: r.stops, days: r.days, mode: r.mode, input: r.inputType, rel: r.rel, daysOld: r.daysOld, daysNew: r.daysNew }));
const longer2day = V.filter((r) => r.days === 2 && r.rel > 1e-9); const balanceWithLonger = { n: longer2day.length, newMoreBalanced: longer2day.filter((r) => r.balNew < r.balOld - 1e-9).length, sameBalance: longer2day.filter((r) => Math.abs(r.balNew - r.balOld) <= 1e-9).length, sets: new Set(longer2day.map((r) => r.set)).size };
Object.assign(out, { A1, A2, A3, sensitivityBySet, wtl, kept, totalsKm, runtimeMs, byFactor, byDaysStops6plus, worst, balanceWithLonger, overallMeanRel: mean(rel) });
console.log(JSON.stringify(out, null, 1));
