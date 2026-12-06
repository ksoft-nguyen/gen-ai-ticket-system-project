--liquibase formatted sql
--changeset devflow-data:0021-employee-copilot splitStatements:false
CREATE TABLE business.copilot_conversations (
 id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id),
 owner_user_id text NOT NULL REFERENCES business.users(id), title text NOT NULL DEFAULT 'New conversation',
 status text NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','ARCHIVED','DELETED')),
 context_ticket_id text REFERENCES business.tickets(id), created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), last_message_at timestamptz,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
 UNIQUE(id,tenant_id,project_id,owner_user_id)
);
CREATE INDEX copilot_owner_scope ON business.copilot_conversations(tenant_id,project_id,owner_user_id,status,updated_at DESC,id);
CREATE TABLE business.copilot_messages (
 id text PRIMARY KEY, conversation_id text NOT NULL REFERENCES business.copilot_conversations(id),
 role text NOT NULL CHECK(role IN ('user','assistant')), text text NOT NULL DEFAULT '',
 state text NOT NULL DEFAULT 'COMPLETE', answer jsonb, created_at timestamptz NOT NULL DEFAULT now(),
 correlation_id text NOT NULL, UNIQUE(id,conversation_id)
);
CREATE INDEX copilot_message_order ON business.copilot_messages(conversation_id,created_at,id);
CREATE TABLE business.copilot_runs (
 id text PRIMARY KEY, conversation_id text NOT NULL REFERENCES business.copilot_conversations(id),
 tenant_id text NOT NULL, project_id text NOT NULL, owner_user_id text NOT NULL,
 request_message_id text NOT NULL, answer_message_id text UNIQUE,
 status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','RUNNING','COMPLETE','FAILED','CANCELLED')),
 idempotency_key text NOT NULL, request_hash text NOT NULL, input_snapshot jsonb,
 error_code text, claim_id text, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
 trace_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, completed_at timestamptz,
 UNIQUE(conversation_id,idempotency_key),
 FOREIGN KEY(conversation_id,tenant_id,project_id,owner_user_id) REFERENCES business.copilot_conversations(id,tenant_id,project_id,owner_user_id),
 FOREIGN KEY(request_message_id,conversation_id) REFERENCES business.copilot_messages(id,conversation_id),
 FOREIGN KEY(answer_message_id,conversation_id) REFERENCES business.copilot_messages(id,conversation_id)
);
CREATE UNIQUE INDEX copilot_one_active_turn ON business.copilot_runs(conversation_id) WHERE status IN ('QUEUED','RUNNING');
CREATE INDEX copilot_run_poll ON business.copilot_runs(tenant_id,project_id,status,lease_until);
CREATE INDEX copilot_actor_quota ON business.copilot_runs(tenant_id,project_id,owner_user_id,created_at);
CREATE TABLE business.copilot_citations (
 id text PRIMARY KEY, answer_message_id text NOT NULL REFERENCES business.copilot_messages(id),
 evidence_id text NOT NULL, kind text NOT NULL CHECK(kind IN ('knowledge','ticket')), reference jsonb NOT NULL,
 UNIQUE(answer_message_id,evidence_id)
);
CREATE TABLE business.copilot_ticket_drafts (
 id text PRIMARY KEY, conversation_id text NOT NULL REFERENCES business.copilot_conversations(id),
 tenant_id text NOT NULL, project_id text NOT NULL, owner_user_id text NOT NULL,
 version integer NOT NULL DEFAULT 1 CHECK(version>0), payload jsonb NOT NULL,
 state text NOT NULL DEFAULT 'PENDING_USER_CONFIRMATION' CHECK(state IN ('PENDING_USER_CONFIRMATION','CONFIRMED','EXPIRED','DELETED')),
 confirmed_ticket_id text UNIQUE REFERENCES business.tickets(id), confirmation_hash text,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 FOREIGN KEY(conversation_id,tenant_id,project_id,owner_user_id) REFERENCES business.copilot_conversations(id,tenant_id,project_id,owner_user_id),
 CHECK((state='CONFIRMED')=(confirmed_ticket_id IS NOT NULL))
);
CREATE TABLE business.copilot_feedback (
 id text PRIMARY KEY, answer_message_id text NOT NULL REFERENCES business.copilot_messages(id), user_id text NOT NULL REFERENCES business.users(id),
 rating text NOT NULL CHECK(rating IN ('helpful','needs-improvement')), reason_code text,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(answer_message_id,user_id)
);
CREATE TABLE business.copilot_audit_events (
 id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL, actor_id text NOT NULL,
 conversation_id text NOT NULL REFERENCES business.copilot_conversations(id), action_type text NOT NULL,
 subject_id text NOT NULL, correlation_id text NOT NULL, outcome text NOT NULL,
 details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX copilot_audit_scope ON business.copilot_audit_events(tenant_id,project_id,conversation_id,created_at);
CREATE TRIGGER copilot_audit_immutable BEFORE UPDATE OR DELETE ON business.copilot_audit_events FOR EACH ROW EXECUTE FUNCTION business.v12_immutable();
CREATE TABLE ai.copilot_checkpoints (
 run_id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL, input_hash text NOT NULL,
 state text NOT NULL CHECK(state IN ('RUNNING','COMPLETE','FAILED')), claim_id text, lease_until timestamptz,
 checkpoint jsonb, result jsonb, error_code text, created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours'
);
GRANT SELECT,INSERT,UPDATE,DELETE ON business.copilot_conversations,business.copilot_messages,business.copilot_runs,business.copilot_citations,business.copilot_ticket_drafts,business.copilot_feedback TO business_user;
GRANT SELECT,INSERT ON business.copilot_audit_events TO business_user;
GRANT SELECT,INSERT ON business.copilot_conversations,business.copilot_messages,business.copilot_citations TO devflow_seed;
GRANT SELECT,INSERT,UPDATE,DELETE ON ai.copilot_checkpoints TO ai_user;
GRANT SELECT ON business.copilot_conversations,business.copilot_messages,business.copilot_runs,business.copilot_citations,business.copilot_ticket_drafts,business.copilot_feedback,business.copilot_audit_events,ai.copilot_checkpoints TO devflow_introspector;
INSERT INTO db_migration.schema_capabilities(name) VALUES ('employee-copilot-v1');
