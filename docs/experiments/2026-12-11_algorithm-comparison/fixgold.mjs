// Manual corrections to the merged list, applied before any extraction output was scored.
// Usage: node fixgold.mjs  (reads gold.json, writes gold.frozen.json and gold.fixlog.txt)
import fs from "node:fs"; import crypto from "node:crypto"; import { normName as norm } from "./stats.mjs";
const raw = fs.readFileSync("gold.json"); const g = JSON.parse(raw); const log = [`input gold.json sha256 ${crypto.createHash("sha256").update(raw).digest("hex")}`];
const drop = (id, name, why) => { const i = g[id].findIndex((x) => x.name === name); if (i < 0) throw new Error(id + name); g[id].splice(i, 1); log.push(`${id}: drop ${name} (${why})`); };
const addvar = (id, name, v, why) => { g[id].find((x) => x.name === name).variants.push(v); log.push(`${id}: add variant ${v} to ${name} (${why})`); };
const unvar = (id, name, v, why) => { const x = g[id].find((x) => x.name === name); x.variants = x.variants.filter((y) => y !== v); log.push(`${id}: remove variant ${v} from ${name} (${why})`); };
drop("64F5JuWBVis", "로얄호텔 라운지", "same place as 로얄호텔"); addvar("64F5JuWBVis", "로얄호텔", "로얄호텔 라운지", "merged duplicate");
drop("AgrgPlmfmyw", "새로운 어린 왕자 전망대", "same place as 어린 왕자 전망대"); addvar("AgrgPlmfmyw", "어린 왕자 전망대", "새로운 어린 왕자 전망대", "merged duplicate");
drop("FHymFD5HC9s", "니니로", "particle attached; 니니 kept"); drop("FHymFD5HC9s", "도쿄 모노레일", "transit line, not a place");
drop("bGHQrPGEi5c", "지하상가 1번 출구", "generic exit"); drop("TLTEw_DzmlE", "세븐일레븐", "brand, no specific branch");
unvar("OQrux86ZnwY", "북촌 한옥마을", "Hanok village photo booth", "a booth, not the village");
unvar("OQrux86ZnwY", "롯데몰", "Lotte Mall Christmas Market", "an event inside the mall, not the mall");
if (g["nXgT5av9wXI"].some((x) => x.name === "전포" && !x.both)) drop("nXgT5av9wXI", "전포", "its only quote refers to 전포역, a separate item");
// A variant that is another item's name in the same video would let one candidate stand for two places.
for (const [id, items] of Object.entries(g)) { const names = new Map(items.map((x) => [norm(x.name), x.name]));
  for (const x of items) for (const v of [...x.variants]) if (names.has(norm(v)) && norm(v) !== norm(x.name)) unvar(id, x.name, v, `is the name of item ${names.get(norm(v))}`); }
const out = JSON.stringify(g, null, 1); fs.writeFileSync("gold.frozen.json", out);
log.push(`output gold.frozen.json sha256 ${crypto.createHash("sha256").update(out).digest("hex")}`);
fs.writeFileSync("gold.fixlog.txt", log.join("\n") + "\n"); console.log(log.join("\n")); console.log(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.length])));
