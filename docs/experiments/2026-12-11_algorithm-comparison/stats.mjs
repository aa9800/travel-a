export function hav(a, b) { const R = 6371, r = (x) => x * Math.PI / 180; const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
export function pathLen(pts, start) { let s = 0, prev = start; for (const p of pts) { if (prev) s += hav(prev, p); prev = p; } return s; }
// Whole trip: day 1 from start point, day k from the last stop of day k-1 (both versions anchor this way).
export function tripLen(days, start) { let s = 0, anchor = start; for (const d of days) { s += pathLen(d, anchor); if (d.length) anchor = d[d.length - 1]; } return s; }
export function median(a) { const b = a.slice().sort((x, y) => x - y), n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; }
export function quantile(a, q) { const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * (b.length - 1)))]; }
export function stdev(a) { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); }
// Open shortest path from optional fixed start through all points (Held-Karp), n <= 12.
export function optimalOpen(pts, start) { const n = pts.length; if (n <= 1) return start && n ? hav(start, pts[0]) : 0;
  const N = 1 << n, dp = new Float64Array(N * n).fill(Infinity);
  for (let i = 0; i < n; i++) dp[(1 << i) * n + i] = start ? hav(start, pts[i]) : 0;
  for (let m = 1; m < N; m++) for (let i = 0; i < n; i++) { const v = dp[m * n + i]; if (!(m & (1 << i)) || v === Infinity) continue;
    for (let j = 0; j < n; j++) if (!(m & (1 << j))) { const k = (m | (1 << j)) * n + j, c = v + hav(pts[i], pts[j]); if (c < dp[k]) dp[k] = c; } }
  let best = Infinity; for (let i = 0; i < n; i++) best = Math.min(best, dp[(N - 1) * n + i]); return best; }
function normCdf(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
// One-sided Wilcoxon signed-rank for H1: median(diff) < 0. Zeros dropped. Normal approx with tie correction (n>=20), exact otherwise.
export function wilcoxonLess(diffs) { const d = diffs.filter((x) => Math.abs(x) > 1e-12); const n = d.length; if (!n) return { n, p: 1 };
  const idx = d.map((x, i) => [Math.abs(x), i]).sort((a, b) => a[0] - b[0]); const ranks = new Array(n); let tie = 0;
  for (let i = 0; i < n;) { let j = i; while (j + 1 < n && Math.abs(idx[j + 1][0] - idx[i][0]) < 1e-12) j++; const r = (i + j) / 2 + 1; const t = j - i + 1; tie += t ** 3 - t; for (let k = i; k <= j; k++) ranks[idx[k][1]] = r; i = j + 1; }
  const Wplus = d.reduce((s, x, i) => s + (x > 0 ? ranks[i] : 0), 0);
  if (n < 20) { const tot = 1 << n; let cnt = 0; for (let m = 0; m < tot; m++) { let w = 0; for (let i = 0; i < n; i++) if (m & (1 << i)) w += ranks[i]; if (w <= Wplus + 1e-9) cnt++; } return { n, Wplus, p: cnt / tot, exact: true }; }
  const mu = n * (n + 1) / 4, sd = Math.sqrt(n * (n + 1) * (2 * n + 1) / 24 - tie / 48); return { n, Wplus, p: normCdf((Wplus - mu + 0.5) / sd), exact: false }; }
export function bootstrap(values, stat, B = 2000, seed = 7) { let s = seed >>> 0; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const out = []; for (let b = 0; b < B; b++) out.push(stat(values.map(() => values[Math.floor(rnd() * values.length)]))); return out.sort((x, y) => x - y); }
export const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
// Place-name normalisation shared by merge and scoring: lowercase, drop whitespace and punctuation only (design).
export const normName = (x) => String(x).toLowerCase().replace(/[\s\p{P}]/gu, "");
