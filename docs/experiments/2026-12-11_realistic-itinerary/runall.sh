#!/usr/bin/env bash
# Start with an enriched travel_bench2 and an empty travel_time_cache. The container's
# app account needs SELECT on this database and write access to the trip tables.
# Prepare is one-time per staging database. Run replaces travel_bench2 before each pass.
set +x
set -euo pipefail

B=$(cd -- "$(dirname -- "$0")" && pwd)
cd "$B"
DB=travel_bench2
CONTAINER=${TRIPFLOW_MYSQL_CONTAINER:-tripflow-mysql}
PORT=${TRIPFLOW_BENCH_MYSQL_PORT:-3306}
HARNESS=(pool.sql common.mjs gen.mjs frozen-cache.mjs prefill.mjs run.mjs runall.sh decision.mjs
  stored-score.mjs evaluate.mjs score.mjs score.test.mjs harness.test.mjs
  ../2026-12-11_realistic-itinerary_design.md ../../design/2026-12-11_realistic-itinerary_contract.md
  ../2026-12-11_algorithm-comparison/stats.mjs)
DESIGN=../2026-12-11_realistic-itinerary_design.md
TABLES=(users places place_profiles place_opening_hours trips trip_days trip_stops trip_analyses travel_time_cache)
FROZEN_TABLES=(places place_profiles place_opening_hours travel_time_cache)

fail() { echo "$*" >&2; exit 1; }

root_db() {
  docker exec -i "$CONTAINER" sh -c '
    MYSQL_PWD=$(printenv MYSQL_ROOT_PASSWORD) || exit
    export MYSQL_PWD
    exec "$@"
  ' sh "$@"
}

mysql_root() { root_db mysql -uroot --default-character-set=utf8mb4 --batch --raw --skip-column-names "$@"; }
mysql_bench() { mysql_root "$DB" "$@"; }

node_db() {
  local matrix=$1
  shift
  env -i PATH="$PATH" TZ=Asia/Seoul NODE_ENV=test TRIPFLOW_SKIP_DOTENV=1 \
    MYSQL_HOST=127.0.0.1 MYSQL_PORT="$PORT" MYSQL_DATABASE="$DB" TRIPFLOW_MATRIX="$matrix" \
    OSRM_CAR_URL="${OSRM_CAR_URL:-http://127.0.0.1:5001}" OSRM_FOOT_URL="${OSRM_FOOT_URL:-http://127.0.0.1:5002}" \
    bash -c '
      set -euo pipefail
      MYSQL_USER=$(docker exec "$1" printenv MYSQL_USER)
      MYSQL_PASSWORD=$(docker exec "$1" printenv MYSQL_PASSWORD)
      export MYSQL_USER MYSQL_PASSWORD
      shift
      exec node "$@"
    ' bash "$CONTAINER" "$@"
}

checksums() {
  local list
  list=$(IFS=,; echo "$*")
  local output
  output=$(mysql_bench -e "CHECKSUM TABLE $list EXTENDED") || return
  [[ $(wc -l <<< "$output") -eq $# ]] || fail "Missing checksums for $list"
  awk -F '\t' 'NF != 2 || $2 !~ /^[0-9]+$/ { exit 1 }' <<< "$output" || fail "Invalid checksum for $list"
  printf '%s\n' "$output"
}

snapshot_state() {
  local table query=""
  for table in "${TABLES[@]}"; do
    query+="SELECT '$table', COUNT(*) FROM $table;"
  done
  mysql_bench -e "$query" || return
  checksums "${FROZEN_TABLES[@]}" trip_stops
}

lock_cache() {
  local action
  for action in INSERT UPDATE DELETE; do
    printf "CREATE TRIGGER bench_cache_%s BEFORE %s ON travel_time_cache FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Benchmark travel cache is frozen';\n" "${action,,}" "$action"
  done | mysql_bench
}

freeze_snapshot() {
  snapshot_state > snapshot.manifest
  checksums "${FROZEN_TABLES[@]}" > snapshot.frozen
  root_db mysqldump -uroot --single-transaction --no-tablespaces --set-gtid-purged=OFF "$DB" > snapshot.sql
  sha256sum snapshot.sql snapshot.manifest snapshot.frozen trips.meta.json cache.meta.json "${HARNESS[@]}" > freeze.sha256
  local evaluator_commit design_commit
  evaluator_commit=$(git rev-parse HEAD)
  design_commit=$(git log -1 --format=%H -- "$DESIGN")
  node --input-type=module - "$evaluator_commit" "$design_commit" "$DESIGN" <<'JS' > freeze.json
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const [evaluatorCommit, designCommit, design] = process.argv.slice(2);
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
console.log(JSON.stringify({ evaluatorCommit, designCommit, designSha256: hash(design),
  snapshotSha256: hash("snapshot.sql"), tripsSha256: hash("trips.meta.json"),
  fileChecksums: readFileSync("freeze.sha256", "utf8").trim().split("\n"),
  restoredState: readFileSync("snapshot.manifest", "utf8").trim().split("\n") }, null, 2));
JS
}

restore() {
  mysql_root -e "DROP DATABASE IF EXISTS $DB; CREATE DATABASE $DB CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
  mysql_bench < snapshot.sql
  local observed
  observed=$(snapshot_state) || fail "Could not verify the restored snapshot"
  [[ "$observed" == "$(< snapshot.manifest)" ]] || fail "Restored row counts or CHECKSUM TABLE differ"
}

run_one() {
  local label=$1 apiDir=$2 matrix=${3:-}
  restore
  node_db "$matrix" "$B/run.mjs" "$apiDir" "$label"
  local observed
  observed=$(checksums "${FROZEN_TABLES[@]}")
  [[ "$observed" == "$(< snapshot.frozen)" ]] || fail "Frozen source tables changed during $label"
}

check_api() {
  local apiDir=$1 changes
  changes=$(git -C "$apiDir" status --short -- . ../../packages)
  [[ -z "$changes" ]] || fail "Commit the system changes to freeze the code in $apiDir"
}

case ${1:-} in
  pool)
    [[ $# -eq 1 ]] || fail "Usage: runall.sh pool"
    mysql_bench < pool.sql > pool.jsonl
    ;;
  prepare)
    [[ $# -eq 4 ]] || fail "Usage: runall.sh prepare <newApiDir> <Geofabrik date> <PBF SHA-256>"
    [[ "$2" = /* ]] || fail "Use an absolute <newApiDir>"
    check_api "$2"
    node --test --test-reporter=tap "$B/score.test.mjs" "$B/harness.test.mjs"
    mysql_bench < trips.sql
    node_db "" "$B/prefill.mjs" "$2" "$3" "$4"
    lock_cache
    freeze_snapshot
    ;;
  run)
    [[ $# -eq 3 ]] || fail "Usage: runall.sh run <curApiDir> <newApiDir>"
    [[ "$2" = /* && "$3" = /* ]] || fail "Use absolute paths to the api directories"
    check_api "$2"
    check_api "$3"
    git -C "$3" grep -q TRIPFLOW_MATRIX HEAD -- src || fail "NEW must implement the TRIPFLOW_MATRIX ablation switch"
    sha256sum --check --status freeze.sha256 || fail "Frozen input or harness hash mismatch"
    prefill_sha=$(node -p 'require("./cache.meta.json").systemSha')
    [[ "$prefill_sha" == "$(git -C "$3" rev-parse HEAD)" ]] || fail "NEW differs from the worktree frozen during prefill"
    node --test --test-reporter=tap "$B/score.test.mjs" "$B/harness.test.mjs"
    run_one CUR1 "$2"
    run_one CUR2 "$2"
    run_one NEW1 "$3"
    run_one NEW2 "$3"
    run_one ABL "$3" estimate
    node_db "" "$B/evaluate.mjs" "$3"
    ;;
  *)
    fail "Usage: runall.sh pool | prepare <newApiDir> <Geofabrik date> <PBF SHA-256> | run <curApiDir> <newApiDir>"
    ;;
esac
