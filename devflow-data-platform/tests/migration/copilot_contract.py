"""Run only against the ephemeral migration-test database."""

import os
import uuid

import psycopg
from devflow_data.copilot import apply_copilot

with psycopg.connect(os.environ["DATA_DATABASE_URL"]) as connection:
    first = apply_copilot(connection, "ci")
    second = apply_copilot(connection, "ci")
    assert first["conversations"] == second["conversations"] >= 12
with psycopg.connect(os.environ["BUSINESS_DATABASE_URL"]) as connection:
    conversation = connection.execute(
        "SELECT id,tenant_id,project_id,owner_user_id FROM business.copilot_conversations ORDER BY id LIMIT 1"
    ).fetchone()
    assert conversation
    cid, tenant, project, owner = conversation
    mid, run_id = str(uuid.uuid4()), str(uuid.uuid4())
    connection.execute(
        "INSERT INTO business.copilot_messages(id,conversation_id,role,text,correlation_id) VALUES (%s,%s,'user','Synthetic constraint test','copilot-contract')",
        (mid, cid),
    )
    fields = (run_id, cid, tenant, project, owner, mid)
    connection.execute(
        "INSERT INTO business.copilot_runs(id,conversation_id,tenant_id,project_id,owner_user_id,request_message_id,idempotency_key,request_hash,trace_id) VALUES (%s,%s,%s,%s,%s,%s,'same-key','hash','trace')",
        fields,
    )
    for key, wrong_project in [("same-key", project), ("other-key", "wrong-project")]:
        try:
            with connection.transaction():
                connection.execute(
                    "INSERT INTO business.copilot_runs(id,conversation_id,tenant_id,project_id,owner_user_id,request_message_id,idempotency_key,request_hash,trace_id) VALUES (%s,%s,%s,%s,%s,%s,%s,'hash','trace')",
                    (str(uuid.uuid4()), cid, tenant, wrong_project, owner, mid, key),
                )
        except psycopg.IntegrityError:
            pass
        else:
            raise AssertionError("Duplicate or scope-invalid run accepted")
    connection.execute("UPDATE business.copilot_runs SET status='COMPLETE' WHERE id=%s", (run_id,))
    connection.execute(
        "INSERT INTO business.copilot_audit_events(id,tenant_id,project_id,actor_id,conversation_id,action_type,subject_id,correlation_id,outcome) VALUES ('copilot-audit-contract',%s,%s,%s,%s,'test','test','trace','SUCCEEDED')",
        (tenant, project, owner, cid),
    )
    try:
        with connection.transaction():
            connection.execute(
                "UPDATE business.copilot_audit_events SET outcome='changed' WHERE id='copilot-audit-contract'"
            )
    except psycopg.Error:
        pass
    else:
        raise AssertionError("Audit mutation accepted")
with psycopg.connect(os.environ["AI_DATABASE_URL"]) as connection:
    try:
        with connection.transaction():
            connection.execute("SELECT * FROM business.copilot_conversations")
    except psycopg.errors.InsufficientPrivilege:
        pass
    else:
        raise AssertionError("Python role can read private business conversations")
    connection.execute(
        "INSERT INTO ai.copilot_checkpoints(run_id,tenant_id,project_id,input_hash,state) VALUES ('copilot-checkpoint-contract','demo-tenant','project-pay','hash','RUNNING')"
    )
print(
    '{"status":"passed","checks":["copilot-repeat-seed","personal-project-scopes","turn-idempotency","scoped-run-foreign-key","immutable-audit","restricted-ai-checkpoints"]}'
)
