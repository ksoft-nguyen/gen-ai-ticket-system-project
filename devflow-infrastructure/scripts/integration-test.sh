#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
"$root/scripts/smoke-test.sh"
cd "$root/docker"
docker compose exec -T business-api node --input-type=module < "$root/tests/smoke/database_invariants.mjs"
# Pending review must survive process restarts without another attempt.
python3 "$root/tests/smoke/restart_workers.py"
docker compose up -d --wait --wait-timeout 90
"$root/scripts/smoke-test.sh"
docker compose exec -T ai-api python - <<'CODE'
import os, psycopg
with psycopg.connect(os.environ['AI_DATABASE_URL']) as connection:
    try:
        connection.execute('SELECT * FROM business.tickets LIMIT 1')
    except psycopg.errors.InsufficientPrivilege:
        print('AI role cannot read business tables: passed')
    else:
        raise AssertionError('AI role has forbidden business access')
CODE
