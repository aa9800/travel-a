#!/usr/bin/env bash
# Downloads the South Korea OSM extract (Geofabrik, ODbL) into ~/data/osrm/raw.
set -euo pipefail
DATA="${OSRM_DATA:-$HOME/data/osrm}"
mkdir -p "$DATA/raw"
curl -sS -L -C - -o "$DATA/raw/south-korea-latest.osm.pbf" \
  https://download.geofabrik.de/asia/south-korea-latest.osm.pbf
ls -l "$DATA/raw/south-korea-latest.osm.pbf"
