#!/bin/bash
# Usage: runall.sh <label> <apiDir>
set -euo pipefail
B=$(dirname "$0")
docker exec -i tripflow-mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "DROP DATABASE IF EXISTS travel_bench; CREATE DATABASE travel_bench CHARACTER SET utf8mb4;" 2>/dev/null && mysql -uroot -p"$MYSQL_ROOT_PASSWORD" travel_bench 2>/dev/null' < "$B/snapshot.sql" || { echo "restore failed" >&2; exit 1; }
counts=$(docker exec tripflow-mysql sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N travel_bench -e "SELECT (SELECT COUNT(*) FROM trips),(SELECT COUNT(*) FROM trip_stops),(SELECT COUNT(*) FROM trip_analyses)" 2>/dev/null')
[ "$counts" = "$(printf '306\t3546\t0')" ] || { echo "restored counts unexpected: $counts" >&2; exit 1; }
echo "$1 snapshot $(sha256sum "$B/snapshot.sql" | cut -c1-16) counts ok" >&2
U=$(docker exec tripflow-mysql printenv MYSQL_USER); P=$(docker exec tripflow-mysql printenv MYSQL_PASSWORD)
env -i PATH="$PATH" HOME="$HOME" TRIPFLOW_SKIP_DOTENV=1 NODE_ENV=test MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306 MYSQL_USER="$U" MYSQL_PASSWORD="$P" MYSQL_DATABASE=travel_bench \
  node "$B/run.mjs" "$2" "$B/out-$1.json"
