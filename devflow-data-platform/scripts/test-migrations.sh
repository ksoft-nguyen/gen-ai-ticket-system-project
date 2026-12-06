#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/devflow-data-test.XXXXXX")"
network="devflow-data-ci-${RANDOM}-$$"
pgname="$network-postgres"
tools="devflow/data-tools:$network"
migration="devflow/liquibase-postgres:$network"
mkdir -p "$root/.local/evidence"
umask 077
cleanup() {
  result=$?
  trap - EXIT
  docker rm -f "$pgname" >/dev/null 2>&1 || :
  docker network rm "$network" >/dev/null 2>&1 || :
  for file in "$work"/*.log "$work"/*.sql; do
    if [ -f "$file" ]; then cp "$file" "$root/.local/evidence/"; fi
  done
  rm -rf "$work"
  exit "$result"
}
trap cleanup EXIT
python3 - "$work" <<'CODE'
import secrets, sys
from pathlib import Path
p=Path(sys.argv[1])
roles={'devflow_admin':'ADMIN_PASSWORD','devflow_migrator':'LIQUIBASE_MIGRATION_PASSWORD',
       'business_user':'BUSINESS_DB_PASSWORD','ai_user':'AI_DB_PASSWORD',
       'knowledge_user':'KNOWLEDGE_DB_PASSWORD','devflow_seed':'SEED_DB_PASSWORD',
       'devflow_introspector':'INTROSPECTOR_DB_PASSWORD','devflow_readonly_eval':'EVAL_DB_PASSWORD'}
values={key:secrets.token_hex(24) for key in roles.values()}
(p/'postgres.env').write_text(f"POSTGRES_USER=devflow_admin\nPOSTGRES_DB=devflow\nPOSTGRES_PASSWORD={values['ADMIN_PASSWORD']}\n")
ops={key:value for key,value in values.items() if key!='ADMIN_PASSWORD'}
urls={role:f'postgresql://{role}:{values[key]}@postgres:5432/devflow' for role,key in roles.items()}
for key,role in [('BOOTSTRAP_DATABASE_URL','devflow_admin'),('MIGRATION_DATABASE_URL','devflow_migrator'),
    ('DATA_DATABASE_URL','devflow_seed'),('BUSINESS_DATABASE_URL','business_user'),('AI_DATABASE_URL','ai_user'),
    ('KNOWLEDGE_DATABASE_URL','knowledge_user'),('INTROSPECTOR_DATABASE_URL','devflow_introspector'),
    ('EVAL_DATABASE_URL','devflow_readonly_eval')]:ops[key]=urls[role]
(p/'ops.env').write_text(''.join(f'{key}={value}\n' for key,value in ops.items()))
liquibase={'LIQUIBASE_COMMAND_URL':'jdbc:postgresql://postgres:5432/devflow',
    'LIQUIBASE_COMMAND_USERNAME':'devflow_migrator','LIQUIBASE_COMMAND_PASSWORD':values['LIQUIBASE_MIGRATION_PASSWORD'],
    'LIQUIBASE_COMMAND_CHANGELOG_FILE':'db.changelog-master.yaml',
    'LIQUIBASE_COMMAND_DEFAULT_SCHEMA_NAME':'db_migration','LIQUIBASE_LIQUIBASE_SCHEMA_NAME':'db_migration',
    'LIQUIBASE_LOG_LEVEL':'warning'}
(p/'liquibase.env').write_text(''.join(f'{key}={value}\n' for key,value in liquibase.items()))
CODE
docker build -f "$root/liquibase/docker/Dockerfile.postgres" -t "$migration" "$root" > "$work/build-migration.log" 2>&1
tools_mounts=()
if [ -n "${DEVFLOW_TEST_TOOLS_IMAGE:-}" ]; then
  tools="$DEVFLOW_TEST_TOOLS_IMAGE"
  tools_mounts=(-e PYTHONPATH=/runtime-src -v "$root/seed/devflow_data:/runtime-src/devflow_data:ro")
  for folder in datasets schemas releases liquibase tests; do
    tools_mounts+=(-v "$root/$folder:/data/$folder:ro")
  done
else
  docker build -f "$root/seed/Dockerfile" -t "$tools" "$root" > "$work/build-tools.log" 2>&1
fi
docker network create "$network" >/dev/null
start_database() {
  docker run -d --rm --name "$pgname" --network "$network" --network-alias postgres --env-file "$work/postgres.env" \
    pgvector/pgvector:0.8.7-pg17-bookworm@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd >/dev/null
  for attempt in $(seq 1 40); do
    if docker exec "$pgname" pg_isready -U devflow_admin -d devflow >/dev/null 2>&1; then return; fi
    sleep 1
  done
  echo 'Ephemeral PostgreSQL did not become ready' >&2
  exit 1
}
ops() { docker run --rm --network "$network" --env-file "$work/ops.env" "${tools_mounts[@]}" "$tools" "$@"; }
lb() { docker run --rm --read-only --tmpfs /tmp --network "$network" --env-file "$work/liquibase.env" "$migration" "$@"; }
start_database
ops bootstrap --environment ci
lb validate > "$work/validate.log" 2>&1
lb update-sql > "$work/preview.sql" 2> "$work/preview.log"
lb update > "$work/first-update.log" 2>&1
lb update > "$work/repeat-update.log" 2>&1
lb status > "$work/status.log" 2>&1
ops schema verify
ops seed apply --environment ci --manifest synthetic-baseline-v1
ops seed apply --environment ci --manifest synthetic-baseline-v1
ops seed verify --environment ci --manifest synthetic-baseline-v1
ops seed reset --environment ci --manifest synthetic-baseline-v1
ops seed apply --environment ci --manifest synthetic-baseline-v1
if ops seed apply --environment prod --manifest synthetic-baseline-v1 > "$work/prod-rejected.log" 2>&1; then
  echo 'PROD synthetic seed was incorrectly accepted' >&2; exit 1
fi
docker run --rm --network "$network" --env-file "$work/ops.env" "${tools_mounts[@]}" --entrypoint python "$tools" /data/tests/migration/database_contract.py
docker run --rm --network "$network" --env-file "$work/ops.env" "${tools_mounts[@]}" --entrypoint python "$tools" /data/tests/migration/workspace_seed.py
docker run --rm --network "$network" --env-file "$work/ops.env" "${tools_mounts[@]}" --entrypoint python "$tools" /data/tests/migration/copilot_contract.py
docker run --rm --network "$network" --env-file "$work/ops.env" "${tools_mounts[@]}" --entrypoint python "$tools" /data/tests/migration/action_plan_contract.py
# Verify the previous actual v1 schema baseline upgrades to exactly the same catalog.
docker rm -f "$pgname" >/dev/null
start_database
ops bootstrap --environment ci
docker run --rm --network "$network" --env-file "$work/liquibase.env" \
  -e LIQUIBASE_COMMAND_CHANGELOG_FILE=db.changelog-baseline.yaml "$migration" update > "$work/baseline-update.log" 2>&1
ops schema assert-legacy
docker run --rm --network "$network" --env-file "$work/ops.env" "${tools_mounts[@]}" --entrypoint python "$tools" /data/tests/migration/legacy_upgrade.py seed
lb update > "$work/upgrade-update.log" 2>&1
ops schema verify
docker run --rm --network "$network" --env-file "$work/ops.env" "${tools_mounts[@]}" --entrypoint python "$tools" /data/tests/migration/legacy_upgrade.py verify
# Mutate a temporary copy only; released SQL remains unchanged.
cp -R "$root/liquibase/postgres/changelog" "$work/drift"
printf '\nSELECT 42;\n' >> "$work/drift/changes/0002_business_base.sql"
if docker run --rm --network "$network" --env-file "$work/liquibase.env" \
  -v "$work/drift:/liquibase/changelog:ro" "$migration" validate > "$work/checksum-rejected.log" 2>&1; then
  echo 'Applied changeset modification was incorrectly accepted' >&2; exit 1
fi
# A temporary no-side-effect changeset forces two concurrent jobs to contend for the DB lock.
cp -R "$root/liquibase/postgres/changelog" "$work/concurrent"
cat > "$work/concurrent/changes/lock_probe.sql" <<'SQL'
--liquibase formatted sql
--changeset data-test:lock-probe
SELECT pg_sleep(2);
SQL
cat >> "$work/concurrent/db.changelog-master.yaml" <<'YAML'
  - include:
      file: changes/lock_probe.sql
      relativeToChangelogFile: true
YAML
docker run --rm --network "$network" --env-file "$work/liquibase.env" -v "$work/concurrent:/liquibase/changelog:ro" "$migration" update > "$work/concurrent-a.log" 2>&1 &
job_a=$!
docker run --rm --network "$network" --env-file "$work/liquibase.env" -v "$work/concurrent:/liquibase/changelog:ro" "$migration" update > "$work/concurrent-b.log" 2>&1 &
job_b=$!
wait "$job_a"
wait "$job_b"
docker run --rm -i --network "$network" --env-file "$work/ops.env" "${tools_mounts[@]}" --entrypoint python "$tools" - <<'CODE'
import os, psycopg
with psycopg.connect(os.environ['MIGRATION_DATABASE_URL']) as c:
    assert c.execute("SELECT count(*) FROM db_migration.databasechangelog WHERE id='lock-probe' AND author='data-test'").fetchone()==(1,)
    assert c.execute('SELECT count(*) FROM db_migration.databasechangeloglock WHERE locked').fetchone()==(0,)
print('{"status":"passed","checks":["empty-update","repeat-update","seed-reset-reapply","prod-denied","baseline-upgrade-parity","checksum-drift-denied","concurrent-liquibase-lock"]}')
CODE
