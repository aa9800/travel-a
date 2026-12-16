// Usage: node extract.mjs <benchServiceFile> <videosDir> <out.json>
// benchServiceFile = copy of that version's aiLab.service.js with an appended export line, inside its own checkout.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [svc, dir, outFile] = process.argv.slice(2);
const m = await import(pathToFileURL(svc));
const out = {};
const sel = JSON.parse(fs.readFileSync(path.join(dir, "selection.json"), "utf8")).chosen;
for (const id of sel.map((v) => v.id)) {
  const info = JSON.parse(fs.readFileSync(path.join(dir, `${id}.info.json`), "utf8"));
  const data = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json3`), "utf8"));
  const chapters = Array.isArray(info.chapters) ? info.chapters.map((c) => String(c.title ?? "").replace(/\s+/g, " ").trim()).filter(Boolean) : [];
  const transcript = m.__bench_parseJson3Transcript(data);
  const raw = m.__bench_extractPlaceCandidates(transcript, info.title, chapters);
  const app = m.__bench_dedupeCandidates([...raw]).slice(0, 24);
  const rawT = m.__bench_extractPlaceCandidates(transcript, "", []);
  const appT = m.__bench_dedupeCandidates([...rawT]).slice(0, 24);
  out[id] = { title: info.title, transcriptChars: transcript.length, raw: raw.map((c) => c.rawPlaceName), app: app.map((c) => c.rawPlaceName), appTranscriptOnly: appT.map((c) => c.rawPlaceName) };
}
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
console.log("videos", Object.keys(out).length);
process.exit(0);
