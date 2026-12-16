// Usage: node merge.mjs annA.json annB.json annotInputDir > gold.json (stderr: report)
// Links A and B items by normalised name = name first, then name = variant; single-listed items are kept only when
// their name and a non-empty quote occur in the title/transcript window (design).
import fs from "node:fs"; import path from "node:path"; import { normName as norm } from "./stats.mjs";
const [A, Bf, dir] = process.argv.slice(2); const a = JSON.parse(fs.readFileSync(A)), b = JSON.parse(fs.readFileSync(Bf));
const gold = {}; const report = {};
for (const id of Object.keys(a)) {
  const file = fs.readFileSync(path.join(dir, `${id}.txt`), "utf8");
  const chapters = (file.match(/^CHAPTERS: (.*)$/m) ?? [, ""])[1]; const body = file.split("\n\nTEXT (title + transcript, first 20,000 characters):\n")[1] ?? "";
  const scope = `${chapters}\n${body}`;
  const LA = a[id] ?? [], LB = b[id] ?? []; const usedA = new Set(), usedB = new Set(); const merged = [];
  const link = (i, j) => { usedA.add(i); usedB.add(j); const x = LA[i], y = LB[j];
    merged.push({ name: x.name, variants: [...new Set([...(x.variants ?? []), y.name, ...(y.variants ?? [])])].filter((v) => norm(v) !== norm(x.name)), both: true }); };
  LA.forEach((x, i) => { const j = LB.findIndex((y, k) => !usedB.has(k) && norm(y.name) === norm(x.name)); if (j >= 0) link(i, j); });
  LA.forEach((x, i) => { if (usedA.has(i)) return; const fx = [x.name, ...(x.variants ?? [])].map(norm);
    const j = LB.findIndex((y, k) => !usedB.has(k) && [y.name, ...(y.variants ?? [])].map(norm).some((f) => fx.includes(f))); if (j >= 0) link(i, j); });
  const singles = [...LA.filter((_, i) => !usedA.has(i)).map((x) => ({ from: "A", ...x })), ...LB.filter((_, k) => !usedB.has(k)).map((y) => ({ from: "B", ...y }))];
  const kept = [], dropped = [];
  for (const s of singles) { const q = (s.quote ?? "").trim(); const qi = q ? body.indexOf(q) : -1; const ni = body.indexOf(s.name);
    const rec = { from: s.from, name: s.name, nameAt: ni, quoteAt: qi }; (ni >= 0 && qi >= 0 ? kept : dropped).push(rec);
    if (ni >= 0 && qi >= 0) gold[id] = gold[id] ?? []; }
  gold[id] = [...merged, ...kept.map((k) => { const s = singles.find((x) => x.from === k.from && x.name === k.name); return { name: s.name, variants: (s.variants ?? []).filter((v) => scope.includes(v)), both: false, from: s.from }; })];
  report[id] = { A: LA.length, B: LB.length, both: merged.length, singleKept: kept, singleDropped: dropped, agreement: +(2 * merged.length / Math.max(1, LA.length + LB.length)).toFixed(3) };
}
console.log(JSON.stringify(gold, null, 1)); console.error(JSON.stringify(report, null, 1));
