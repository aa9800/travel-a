// Usage: node gen.mjs pool.tsv > trips.sql  (also writes trips.meta.json)
import fs from "node:fs";
import { hav } from "./stats.mjs";
const SEED = 20261211;
let s = SEED >>> 0;
const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pool = fs.readFileSync(process.argv[2], "utf8").trim().split("\n").map((l) => { const [id, lat, lng] = l.split("\t"); return { id, lat: +lat, lng: +lng }; });
const USER = 900001;
const out = [`INSERT INTO users (id,email,nickname,password_hash) VALUES (${USER},'bench@tripflow.test','bench','x');`];
const meta = [];
let tripId = 800000, dayId = 810000, stopId = 820000, setNo = 0;
function roundRobin(stops, days) { return Array.from({ length: days }, (_, d) => stops.filter((_, i) => i % days === d)); }
function arranged(stops, days, start) {
  const sorted = stops.slice().sort((a, b) => a.lng - b.lng || a.lat - b.lat);
  const sizes = roundRobin(stops, days).map((g) => g.length);
  const groups = []; let k = 0; for (const n of sizes) { groups.push(sorted.slice(k, k + n)); k += n; }
  let anchor = start; const res = [];
  for (const g of groups) { const left = g.slice(); const day = [];
    let cur = anchor; if (!cur) { day.push(left.shift()); cur = day[0]; }
    while (left.length) { let bi = 0; for (let i = 1; i < left.length; i++) if (hav(cur, left[i]) < hav(cur, left[bi])) bi = i; cur = left.splice(bi, 1)[0]; day.push(cur); }
    res.push(day); if (day.length) anchor = day[day.length - 1]; }
  return res;
}
for (const nStops of [4, 6, 9, 12, 16, 20]) for (const days of [1, 2, 3]) { if (nStops < 2 * days) continue; for (let rep = 0; rep < 3; rep++) {
  setNo++;
  const picked = shuffle(pool).slice(0, nStops);
  const withStart = setNo % 2 === 0;
  const sp = withStart ? shuffle(pool.filter((p) => !picked.includes(p)))[0] : null;
  const start = sp ? { lat: sp.lat, lng: sp.lng } : null;
  const plans = { random: roundRobin(shuffle(picked), days), arranged: arranged(picked, days, start) };
  for (const mode of ["car", "subway", "walk"]) for (const inputType of ["random", "arranged"]) {
    tripId++;
    const theme = { travelRegion: "korea", ...(sp ? { startPoint: { lat: sp.lat, lng: sp.lng, name: "start" } } : {}) };
    const end = `2027-01-0${days}`;
    out.push(`INSERT INTO trips (id,user_id,title,destination,start_date,end_date,days,theme_json) VALUES (${tripId},${USER},'bench ${tripId}','Seoul','2027-01-01','${end}',${days},'${JSON.stringify(theme)}');`);
    const stopIds = [];
    plans[inputType].forEach((dayStops, d) => { dayId++;
      out.push(`INSERT INTO trip_days (id,trip_id,day_number,date) VALUES (${dayId},${tripId},${d + 1},'2027-01-0${d + 1}');`);
      dayStops.forEach((p, i) => { stopId++; stopIds.push(stopId);
        out.push(`INSERT INTO trip_stops (id,trip_day_id,place_id,stop_order,arrival_time,leave_time,transport_type,category_label,category_key,stay_minutes) VALUES (${stopId},${dayId},${p.id},${i + 1},'10:00:00','11:00:00','${mode}','Sight','sight',60);`); }); });
    meta.push({ tripId, set: setNo, stops: nStops, days, mode, inputType, withStart, start, stopIds,
      input: plans[inputType].map((d) => d.map((p) => ({ lat: p.lat, lng: p.lng, placeId: p.id }))) });
  } } }
console.log(out.join("\n"));
fs.writeFileSync(new URL("./trips.meta.json", import.meta.url), JSON.stringify({ user: USER, seed: SEED, sets: setNo, trips: meta }));
console.error("sets", setNo, "trips", meta.length);
