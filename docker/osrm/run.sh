#!/usr/bin/env bash
# Starts the OSRM routers (car on 5001, foot on 5002) via compose. Run prepare.sh first.
set -euo pipefail
cd "$(dirname "$0")/../.."
docker compose up -d osrm-car osrm-foot
