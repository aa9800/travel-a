// Known small case: 4 points on an east-west line stored in order L3,L1,L4,L2. Pass = returns true and a line order.
import path from "node:path"; import { pathToFileURL } from "node:url";
const apiDir = process.argv[2];
// trips.optimizer.js was removed in fdc4ffc (2026-12-16): point apiDir at a checkout from before it, e.g. ed7d97c.
const { optimizeTripRoute } = await import(pathToFileURL(path.join(apiDir, "src/modules/trips/trips.optimizer.js")));
const { getDbPool } = await import(pathToFileURL(path.join(apiDir, "src/database/mysql.js")));
const ret = await optimizeTripRoute(900001, 899999);
const [rows] = await getDbPool().query("SELECT p.name FROM trip_stops ts JOIN places p ON p.id=ts.place_id WHERE ts.trip_day_id=899999 ORDER BY ts.stop_order");
const order = rows.map((r) => r.name).join(">"); const ok = ret === true && (order === "L1>L2>L3>L4" || order === "L4>L3>L2>L1");
console.log(path.basename(path.dirname(path.dirname(apiDir))), ret, order, ok ? "PASS" : "FAIL"); process.exit(ok ? 0 : 1);
