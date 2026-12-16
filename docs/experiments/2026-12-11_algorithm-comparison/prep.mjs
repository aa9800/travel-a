import fs from "node:fs"; import path from "node:path"; import { pathToFileURL } from "node:url";
const [svc, V, OUT] = process.argv.slice(2);
const m = await import(pathToFileURL(svc));
const sel = JSON.parse(fs.readFileSync(path.join(V, "selection.json"), "utf8")).chosen;
const summary = [];
for (const v of sel) {
  const data = JSON.parse(fs.readFileSync(path.join(V, `${v.id}.json3`), "utf8"));
  const t = m.__bench_parseJson3Transcript(data);
  const chapters = Array.isArray(v.chapters) ? v.chapters.map((c) => String(c.title ?? "").replace(/\s+/g, " ").trim()).filter(Boolean) : [];
  const windowText = `${v.title} ${t}`.slice(0, 20000);
  fs.writeFileSync(path.join(OUT, `${v.id}.txt`), `VIDEO ID: ${v.id}\nTITLE: ${v.title}\nCHAPTERS: ${chapters.join(" | ") || "(none)"}\nCAPTION TRACK: ${v.track}\n\nTEXT (title + transcript, first 20,000 characters):\n${windowText}\n`);
  summary.push([v.id, v.track, t.length, windowText.length]);
}
console.log(summary.map((r) => r.join("\t")).join("\n"));
process.exit(0);
