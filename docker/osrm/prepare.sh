#!/usr/bin/env bash
# Preprocesses the extract for the car and foot profiles (MLD: extract, partition, customize).
# Output goes to ~/data/osrm/{car,foot}/korea.osrm*. Safe to rerun (overwrites).
set -euo pipefail
DATA="${OSRM_DATA:-$HOME/data/osrm}"
IMAGE="${OSRM_IMAGE:-osrm/osrm-backend:v5.25.0}"
for profile in car foot; do
  mkdir -p "$DATA/$profile"
  cp -f "$DATA/raw/south-korea-latest.osm.pbf" "$DATA/$profile/korea.osm.pbf"
  run() { docker run --rm -v "$DATA/$profile:/data" "$IMAGE" "$@"; }
  start=$(date +%s)
  run osrm-extract -p "/opt/$profile.lua" /data/korea.osm.pbf
  run osrm-partition /data/korea.osrm
  run osrm-customize /data/korea.osrm
  rm -f "$DATA/$profile/korea.osm.pbf"
  echo "[$profile] done in $(( $(date +%s) - start )) s"
done
du -sh "$DATA/car" "$DATA/foot"
