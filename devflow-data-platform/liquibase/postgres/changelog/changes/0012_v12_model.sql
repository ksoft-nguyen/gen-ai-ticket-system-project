--liquibase formatted sql
--changeset devflow-data:0012-v12-model splitStatements:false
ALTER TABLE business.projects ADD COLUMN key text, ADD COLUMN version integer NOT NULL DEFAULT 1, ADD COLUMN settings jsonb NOT NULL DEFAULT '{}';
UPDATE business.projects SET key=id;
CREATE UNIQUE INDEX projects_tenant_key ON business.projects("tenantId",key);
ALTER TABLE business.users ADD COLUMN tenant_id text NOT NULL DEFAULT 'demo-tenant', ADD COLUMN identity_subject text, ADD COLUMN status text NOT NULL DEFAULT 'ACTIVE', ADD COLUMN preferences jsonb NOT NULL DEFAULT '{}';
UPDATE business.users SET identity_subject=id;
CREATE UNIQUE INDEX users_identity ON business.users(tenant_id,identity_subject);
ALTER TABLE business.memberships ADD COLUMN status text NOT NULL DEFAULT 'ACTIVE';
INSERT INTO business.users(id,display_name,classification,identity_subject) SELECT DISTINCT "userId","userId",'SYNTHETIC',"userId" FROM business.memberships ON CONFLICT DO NOTHING;
INSERT INTO business.users(id,display_name,classification,identity_subject) SELECT DISTINCT "requesterId","requesterId",'SYNTHETIC',"requesterId" FROM business.tickets ON CONFLICT DO NOTHING;
INSERT INTO business.users(id,display_name,classification,identity_subject) SELECT DISTINCT "actorId","actorId",'SYNTHETIC',"actorId" FROM business.review_decisions ON CONFLICT DO NOTHING;
ALTER TABLE business.memberships ADD FOREIGN KEY ("userId") REFERENCES business.users(id);
ALTER TABLE business.tickets ADD COLUMN ticket_key text, ADD COLUMN subtype text, ADD COLUMN priority text NOT NULL DEFAULT 'P3', ADD COLUMN assignee_team_id text, ADD COLUMN service text, ADD COLUMN component text, ADD COLUMN environment text, ADD COLUMN impact text, ADD COLUMN urgency text, ADD COLUMN affected_users text, ADD COLUMN first_observed_at timestamptz, ADD COLUMN sla_target timestamptz, ADD COLUMN build_version text, ADD COLUMN expected text, ADD COLUMN actual text, ADD COLUMN tags jsonb NOT NULL DEFAULT '[]', ADD COLUMN reproduction jsonb NOT NULL DEFAULT '[]', ADD COLUMN acceptance jsonb NOT NULL DEFAULT '[]', ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
UPDATE business.tickets SET ticket_key=id;
CREATE UNIQUE INDEX tickets_project_key ON business.tickets("projectId",ticket_key);
CREATE INDEX tickets_scope_status ON business.tickets("tenantId","projectId",status,"createdAt",id);
ALTER TABLE business.workflow_template_versions DROP CONSTRAINT workflow_template_versions_status_check;
ALTER TABLE business.workflow_template_versions ADD COLUMN template_id text, ADD COLUMN tenant_id text, ADD COLUMN project_id text, ADD COLUMN owner_id text, ADD COLUMN revision integer NOT NULL DEFAULT 1, ADD COLUMN definition_hash text, ADD COLUMN review_policy jsonb NOT NULL DEFAULT '{}', ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE business.workflow_template_versions ADD CONSTRAINT template_status CHECK(status IN ('DRAFT','REVIEW_REQUESTED','PUBLISHED','REJECTED'));
CREATE TABLE business.teams (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), name text NOT NULL,UNIQUE(project_id,name)
);
CREATE TABLE business.team_members (
team_id text NOT NULL REFERENCES business.teams(id), user_id text NOT NULL REFERENCES business.users(id),PRIMARY KEY(team_id,user_id)
);
ALTER TABLE business.tickets ADD FOREIGN KEY (assignee_team_id) REFERENCES business.teams(id);
CREATE TABLE business.ticket_counters (
project_id text PRIMARY KEY REFERENCES business.projects(id), value bigint NOT NULL DEFAULT 3000
);
CREATE TABLE business.ticket_evidence (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), ticket_id text NOT NULL REFERENCES business.tickets(id), uploaded_by text NOT NULL, title text NOT NULL, kind text NOT NULL, excerpt text, observed_at timestamptz, classification text NOT NULL, content_hash text, storage_key text, scan_state text NOT NULL DEFAULT 'PENDING', size_bytes bigint, media_type text
);
CREATE TABLE business.ticket_activity (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), ticket_id text NOT NULL REFERENCES business.tickets(id), actor_id text, actor_kind text NOT NULL DEFAULT 'USER', event_type text NOT NULL, details jsonb NOT NULL DEFAULT '{}', correlation_id text NOT NULL
);
CREATE TABLE business.ticket_links (
ticket_id text NOT NULL REFERENCES business.tickets(id), related_ticket_id text NOT NULL REFERENCES business.tickets(id), relation_type text NOT NULL,PRIMARY KEY(ticket_id,related_ticket_id), CHECK(ticket_id<>related_ticket_id)
);
CREATE TABLE business.workflow_templates (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), name text NOT NULL, category text NOT NULL, owner_id text NOT NULL REFERENCES business.users(id), visibility text NOT NULL DEFAULT 'PROJECT'
);
ALTER TABLE business.workflow_template_versions ADD FOREIGN KEY(template_id) REFERENCES business.workflow_templates(id);
CREATE TABLE business.workflow_nodes (
id text PRIMARY KEY, template_version_id text NOT NULL REFERENCES business.workflow_template_versions(id), node_key text NOT NULL, name text NOT NULL, kind text NOT NULL, config jsonb NOT NULL DEFAULT '{}', position jsonb NOT NULL DEFAULT '{}',UNIQUE(template_version_id,node_key), UNIQUE(id,template_version_id)
);
CREATE TABLE business.workflow_edges (
id text PRIMARY KEY, template_version_id text NOT NULL REFERENCES business.workflow_template_versions(id), from_node_id text NOT NULL, to_node_id text NOT NULL, condition jsonb,FOREIGN KEY(from_node_id,template_version_id) REFERENCES business.workflow_nodes(id,template_version_id), FOREIGN KEY(to_node_id,template_version_id) REFERENCES business.workflow_nodes(id,template_version_id), CHECK(from_node_id<>to_node_id)
);
CREATE TABLE business.workflow_bindings (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), template_version_id text NOT NULL REFERENCES business.workflow_template_versions(id), ticket_type text NOT NULL, binding_version integer NOT NULL, active boolean NOT NULL DEFAULT true, policy jsonb NOT NULL DEFAULT '{}',UNIQUE(project_id,ticket_type,binding_version)
);
CREATE UNIQUE INDEX active_binding ON business.workflow_bindings(project_id,ticket_type) WHERE active;
ALTER TABLE business.workflow_instances ADD COLUMN template_version_id text REFERENCES business.workflow_template_versions(id), ADD COLUMN binding_id text REFERENCES business.workflow_bindings(id), ADD COLUMN status text NOT NULL DEFAULT 'RUNNING', ADD COLUMN current_step_id text, ADD COLUMN tenant_id text, ADD COLUMN project_id text, ADD COLUMN version integer NOT NULL DEFAULT 1;
CREATE TABLE business.workflow_steps (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), instance_id text NOT NULL REFERENCES business.workflow_instances(id), node_id text NOT NULL REFERENCES business.workflow_nodes(id), sequence_index integer NOT NULL, state text NOT NULL DEFAULT 'PENDING', current_attempt_id text,UNIQUE(instance_id,node_id), UNIQUE(id,instance_id)
);
ALTER TABLE business.workflow_step_attempts ADD COLUMN step_id text REFERENCES business.workflow_steps(id), ADD COLUMN input_snapshot jsonb, ADD COLUMN input_hash text, ADD COLUMN operation text, ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE business.workflow_step_attempts ADD CONSTRAINT attempts_step_identity UNIQUE(id,step_id);
DROP INDEX business."workflow_step_attempts_workflowId_number_key";
CREATE UNIQUE INDEX attempt_step_number ON business.workflow_step_attempts(step_id,number) WHERE step_id IS NOT NULL;
CREATE UNIQUE INDEX attempt_legacy_number ON business.workflow_step_attempts("workflowId",number) WHERE step_id IS NULL;
ALTER TABLE business.workflow_instances ADD CONSTRAINT current_step_ownership FOREIGN KEY(current_step_id,id) REFERENCES business.workflow_steps(id,instance_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE business.workflow_steps ADD CONSTRAINT current_attempt_ownership FOREIGN KEY(current_attempt_id,id) REFERENCES business.workflow_step_attempts(id,step_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE business.workflow_artifacts (
id text PRIMARY KEY, attempt_id text NOT NULL REFERENCES business.workflow_step_attempts(id), kind text NOT NULL CHECK(kind IN ('input','output','review')), content_hash text NOT NULL, markdown text NOT NULL,UNIQUE(attempt_id,kind)
);
CREATE TABLE business.checklist_versions (
id text PRIMARY KEY, policy_key text NOT NULL, version integer NOT NULL, criteria jsonb NOT NULL,UNIQUE(policy_key,version)
);
CREATE TABLE business.connectors (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), provider text NOT NULL, secret_reference text, status text NOT NULL DEFAULT 'DISABLED', config jsonb NOT NULL DEFAULT '{}', mode text NOT NULL DEFAULT 'SIMULATED' CHECK(mode IN ('SIMULATED','LIVE'))
);
CREATE TABLE business.jira_drafts (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), ticket_id text NOT NULL REFERENCES business.tickets(id), connector_id text NOT NULL REFERENCES business.connectors(id), current_revision_id text, status text NOT NULL DEFAULT 'DRAFT'
);
CREATE TABLE business.jira_draft_revisions (
id text PRIMARY KEY, draft_id text NOT NULL REFERENCES business.jira_drafts(id), revision integer NOT NULL, exact_payload jsonb NOT NULL, payload_hash text NOT NULL, author_id text NOT NULL, artifact_ids jsonb NOT NULL DEFAULT '[]',UNIQUE(draft_id,revision), UNIQUE(id,draft_id)
);
ALTER TABLE business.jira_drafts ADD CONSTRAINT current_revision_ownership FOREIGN KEY(current_revision_id,id) REFERENCES business.jira_draft_revisions(id,draft_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE business.async_jobs (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), requested_by text NOT NULL, kind text NOT NULL, state text NOT NULL DEFAULT 'QUEUED', input jsonb NOT NULL DEFAULT '{}', result jsonb, error_code text, expires_at timestamptz, lease_until timestamptz, claim_id text
);
ALTER TABLE knowledge.sources ADD COLUMN name text, ADD COLUMN type text NOT NULL DEFAULT 'Documentation', ADD COLUMN owner_id text, ADD COLUMN connector_id text REFERENCES business.connectors(id), ADD COLUMN version integer NOT NULL DEFAULT 1;
CREATE TABLE knowledge.source_versions (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), source_id text NOT NULL REFERENCES knowledge.sources(id), source_version text NOT NULL, status text NOT NULL DEFAULT 'DRAFT', classification text NOT NULL, scope_hash text NOT NULL, manifest jsonb NOT NULL DEFAULT '{}', processing_authorized boolean NOT NULL DEFAULT false,UNIQUE(source_id,source_version), UNIQUE(id,source_id)
);
ALTER TABLE knowledge.documents ADD COLUMN external_key text, ADD COLUMN title text, ADD COLUMN type text NOT NULL DEFAULT 'Runbook', ADD COLUMN summary text NOT NULL DEFAULT '', ADD COLUMN tags jsonb NOT NULL DEFAULT '[]';
ALTER TABLE knowledge.documents DROP CONSTRAINT documents_tenant_id_source_id_source_version_key;
UPDATE knowledge.documents SET external_key=id,title=id;
CREATE UNIQUE INDEX document_external_key ON knowledge.documents(source_id,external_key);
CREATE TABLE knowledge.document_versions (
id text PRIMARY KEY, document_id text NOT NULL REFERENCES knowledge.documents(id), source_version_id text NOT NULL REFERENCES knowledge.source_versions(id), content_hash text NOT NULL, storage_key text, source_uri text NOT NULL, visibility_scope jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(document_id,source_version_id)
);
ALTER TABLE knowledge.chunks ADD COLUMN document_version_id text REFERENCES knowledge.document_versions(id);
CREATE TABLE knowledge.ingestion_jobs (
id text PRIMARY KEY, job_id text NOT NULL UNIQUE REFERENCES business.async_jobs(id), source_version_id text NOT NULL REFERENCES knowledge.source_versions(id), state text NOT NULL DEFAULT 'QUEUED', attempt_count integer NOT NULL DEFAULT 0, error_code text
);
CREATE TABLE business.review_requests (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), attempt_id text REFERENCES business.workflow_step_attempts(id), template_version_id text REFERENCES business.workflow_template_versions(id), source_version_id text REFERENCES knowledge.source_versions(id), jira_draft_revision_id text REFERENCES business.jira_draft_revisions(id), target_hash text NOT NULL, target_snapshot jsonb NOT NULL, checklist_version_id text NOT NULL REFERENCES business.checklist_versions(id), status text NOT NULL DEFAULT 'PENDING', expected_role text NOT NULL DEFAULT 'TECH_LEAD', expected_user_id text, expected_team_id text REFERENCES business.teams(id), requester_id text NOT NULL, expires_at timestamptz,CHECK(num_nonnulls(attempt_id,template_version_id,source_version_id,jira_draft_revision_id)=1)
);
CREATE UNIQUE INDEX review_pending_attempt_id ON business.review_requests(attempt_id) WHERE status='PENDING';
CREATE UNIQUE INDEX review_pending_template_version_id ON business.review_requests(template_version_id) WHERE status='PENDING';
CREATE UNIQUE INDEX review_pending_source_version_id ON business.review_requests(source_version_id) WHERE status='PENDING';
CREATE UNIQUE INDEX review_pending_jira_draft_revision_id ON business.review_requests(jira_draft_revision_id) WHERE status='PENDING';
ALTER TABLE business.review_decisions ALTER COLUMN "attemptId" DROP NOT NULL, ADD COLUMN review_request_id text UNIQUE REFERENCES business.review_requests(id), ADD COLUMN decision text, ADD COLUMN target_hash text;
CREATE TABLE business.external_actions (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), draft_revision_id text NOT NULL UNIQUE REFERENCES business.jira_draft_revisions(id), approval_decision_id text NOT NULL REFERENCES business.review_decisions(id), idempotency_key text NOT NULL UNIQUE, state text NOT NULL DEFAULT 'QUEUED', execution_mode text NOT NULL, external_issue_key text, result jsonb, lease_until timestamptz, claim_id text, attempt_count integer NOT NULL DEFAULT 0
);
CREATE TABLE business.artifact_citations (
id text PRIMARY KEY, artifact_id text NOT NULL REFERENCES business.workflow_artifacts(id), chunk_id text NOT NULL REFERENCES knowledge.chunks(id), citation_locator text NOT NULL, excerpt_hash text NOT NULL, excerpt_snapshot text NOT NULL
);
CREATE TABLE business.audit_logs (
id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id), version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), actor_id text, actor_kind text NOT NULL DEFAULT 'USER', action text NOT NULL, object_type text NOT NULL, object_id text NOT NULL, details jsonb NOT NULL DEFAULT '{}', correlation_id text NOT NULL
);
CREATE TABLE business.idempotency_records (
id text PRIMARY KEY, tenant_id text NOT NULL, actor_id text NOT NULL, operation text NOT NULL, request_hash text NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE business.message_receipts (
consumer text NOT NULL, message_id text NOT NULL, processed_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(consumer,message_id)
);
ALTER TABLE ai.runs ADD COLUMN tenant_id text, ADD COLUMN project_id text, ADD COLUMN model_id text, ADD COLUMN prompt_version text, ADD COLUMN usage jsonb, ADD COLUMN trace_id text;
