# Local OSRM (walk and car travel times)

Free, local routing for `apps/api/src/modules/routing/travelMatrix.js`. Data and build output live
outside Git in `~/data/osrm/` (override with `OSRM_DATA`). Map data: OpenStreetMap contributors
(ODbL), South Korea extract from Geofabrik.

| Service | Port | Profile |
|---|---|---|
| `osrm-car` | 127.0.0.1:5001 | car |
| `osrm-foot` | 127.0.0.1:5002 | foot |

Env for the API (defaults shown): `OSRM_CAR_URL=http://127.0.0.1:5001`, `OSRM_FOOT_URL=http://127.0.0.1:5002`.

## Setup

1. `docker/osrm/download.sh` downloads `south-korea-latest.osm.pbf` (about 290 MB).
2. `docker/osrm/prepare.sh` runs `osrm-extract`, `osrm-partition`, `osrm-customize` (MLD) for both
   profiles with `osrm/osrm-backend:v5.25.0` (the newest tag on Docker Hub). Several GB of output.
3. `docker/osrm/run.sh` starts `osrm-car` and `osrm-foot` with compose.
4. From `apps/api`: `node ../../docker/osrm/check.mjs` compares the straight-line estimate with OSRM
   for a few Seoul pairs.

Quick test: `curl 'http://127.0.0.1:5002/table/v1/walking/126.977,37.5796;126.9858,37.5741?annotations=duration,distance'`

If OSRM is not running the API falls back to the straight-line formulas and never fails.
Raw OSRM results are cached in `travel_time_cache` (migration `017_travel_time_cache.sql`).
