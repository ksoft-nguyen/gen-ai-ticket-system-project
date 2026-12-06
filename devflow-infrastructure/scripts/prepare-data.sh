#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
"$root/scripts/init-local-env.sh"
ops="$root/scripts/data-command.sh"
"$ops" up -d --wait postgres rabbitmq
"$ops" build liquibase data-tools
mode="$("$ops" run --rm -T --no-deps db-bootstrap schema mode | python3 -c 'import json,sys; print(json.load(sys.stdin)["mode"])')"
if [ "$mode" = legacy ]; then
  if [ "${1:-}" != --adopt-legacy ]; then
    echo 'Existing pre-Liquibase database detected. Use prepare-data.sh --adopt-legacy for verified local adoption.' >&2
    exit 1
  fi
  "$ops" run --rm -T --no-deps db-bootstrap schema assert-legacy
  "$ops" stop business-api workflow-worker ai-worker ai-api
  mkdir -p "$root/.local/backups"
  chmod 700 "$root/.local/backups"
  backup="$root/.local/backups/pre-liquibase-$(date -u +%Y%m%dT%H%M%SZ).dump"
  umask 077
  "$ops" exec -T postgres pg_dump -U devflow_admin -d devflow --format=custom > "$backup"
  test -s "$backup"
  "$ops" run --rm -T --no-deps db-bootstrap schema assert-legacy
  "$ops" run --rm -T --no-deps db-bootstrap bootstrap --environment local --adopt-legacy
  "$ops" run --rm -T --no-deps -e LIQUIBASE_COMMAND_CHANGELOG_FILE=db.changelog-namespaces.yaml liquibase update
  "$ops" run --rm -T --no-deps db-bootstrap schema assert-legacy
  "$ops" run --rm -T --no-deps -e LIQUIBASE_COMMAND_CHANGELOG_FILE=db.changelog-baseline.yaml liquibase changelog-sync
  echo "Verified legacy history adopted; backup saved under .local/backups."
else
  "$ops" run --rm -T --no-deps db-bootstrap bootstrap --environment local
fi
mkdir -p "$root/.local/evidence"
"$ops" run --rm -T --no-deps liquibase validate
"$ops" run --rm -T --no-deps liquibase update-sql > "$root/.local/evidence/update-preview.sql"
"$ops" run --rm -T --no-deps liquibase update
"$ops" run --rm -T --no-deps data-tools schema verify
"$ops" run --rm -T --no-deps data-tools schema release
"$ops" run --rm -T --no-deps data-tools seed apply --environment local --manifest synthetic-baseline-v1
"$ops" run --rm -T --no-deps data-tools seed verify --environment local --manifest synthetic-baseline-v1

"$ops" run --rm -T --no-deps data-tools workspace --environment local
"$ops" run --rm -T --no-deps data-tools workspace --environment local --verify

"$ops" run --rm -T --no-deps data-tools copilot --environment local
