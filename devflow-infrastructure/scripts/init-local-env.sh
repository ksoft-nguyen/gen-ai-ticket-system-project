#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
umask 077
python3 - "$root/docker/.env" <<'CODE'
import os, secrets, sys
from pathlib import Path
path = Path(sys.argv[1])
content = path.read_text() if path.exists() else ''
existing = {line.split('=', 1)[0] for line in content.splitlines() if line and not line.startswith('#')}
secrets_needed = ['LOCAL_POSTGRES_PASSWORD','BUSINESS_DB_PASSWORD','AI_DB_PASSWORD',
    'LOCAL_RABBITMQ_PASSWORD','LOCAL_NEO4J_PASSWORD','INTERNAL_SERVICE_TOKEN','LIQUIBASE_MIGRATION_PASSWORD',
    'KNOWLEDGE_DB_PASSWORD','SEED_DB_PASSWORD','INTROSPECTOR_DB_PASSWORD','EVAL_DB_PASSWORD','LOCAL_S3_ACCESS_KEY','LOCAL_S3_SECRET_KEY']
values = {key: secrets.token_hex(24) for key in secrets_needed}
values.update(LOCAL_RABBITMQ_USER='devflow_local', DEV_REQUESTER_TOKEN='synthetic-requester-token',
    DEV_REVIEWER_TOKEN='synthetic-reviewer-token', DEV_ADMIN_TOKEN='synthetic-admin-token',
    DEV_SUPPORT_TOKEN='synthetic-support-token', DEV_QA_TOKEN='synthetic-quality-token',
    DEV_ENGINEER_TOKEN='synthetic-engineer-token', WEB_PORT='8080', API_PORT='4000', AI_API_PORT='8000',
    POSTGRES_PORT='5432', RABBITMQ_MANAGEMENT_PORT='15672', DATA_RELEASE_TAG='local')
missing = {key:value for key,value in values.items() if key not in existing}
if missing:
    with path.open('a') as stream:
        if content and not content.endswith('\n'): stream.write('\n')
        stream.write(''.join(f'{key}={value}\n' for key,value in missing.items()))
os.chmod(path, 0o600)
print('Local credentials prepared; existing values preserved; no secrets displayed.')
CODE
