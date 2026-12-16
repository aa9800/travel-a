// Compares the straight-line estimate with real OSRM for a few Seoul pairs. Needs the OSRM containers up.
// Run from apps/api so env resolves: node ../../docker/osrm/check.mjs
process.env.TRIPFLOW_SKIP_DOTENV = "1";
process.env.MYSQL_HOST ||= "127.0.0.1";
process.env.MYSQL_USER ||= "x";
process.env.MYSQL_PASSWORD ||= "x";
process.env.MYSQL_DATABASE ||= "x";
const { getTravelMatrix } = await import("../../apps/api/src/modules/routing/travelMatrix.js");

const noCacheDb = { query: async () => { throw new Error("no cache in check"); } };
const offline = async () => { throw new Error("offline"); };

const places = {
  Gyeongbokgung: { lat: 37.5796, lng: 126.977 },
  Insadong: { lat: 37.5741, lng: 126.9858 },
  Myeongdong: { lat: 37.5636, lng: 126.9822 },
  "N Seoul Tower": { lat: 37.5512, lng: 126.9882 },
  "Hongdae": { lat: 37.5563, lng: 126.9236 },
  "Lotte World Tower": { lat: 37.5126, lng: 127.1025 },
  "Gangnam Stn": { lat: 37.4979, lng: 127.0276 },
};
const pairs = [
  ["Gyeongbokgung", "Insadong"],
  ["Insadong", "Myeongdong"],
  ["Myeongdong", "N Seoul Tower"],
  ["Gyeongbokgung", "Hongdae"],
  ["Hongdae", "Gangnam Stn"],
  ["Gangnam Stn", "Lotte World Tower"],
  ["Gyeongbokgung", "Lotte World Tower"],
];

console.log("pair | mode | estimate min/km | OSRM min/km | source");
for (const [a, b] of pairs) {
  const pts = [{ id: a, ...places[a] }, { id: b, ...places[b] }];
  for (const mode of ["walk", "transit", "car"]) {
    const est = await getTravelMatrix(pts, mode, { fetch: offline, db: noCacheDb });
    const real = await getTravelMatrix(pts, mode, { db: noCacheDb });
    console.log(
      `${a} -> ${b} | ${mode} | ${est.minutes[0][1]} / ${est.km[0][1]} | ${real.minutes[0][1]} / ${real.km[0][1]} | ${real.source}`,
    );
  }
}
