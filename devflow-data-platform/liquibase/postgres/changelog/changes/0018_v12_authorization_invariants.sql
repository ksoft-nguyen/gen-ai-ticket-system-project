--liquibase formatted sql
--changeset devflow-data:0018-v12-authorization-invariants splitStatements:false
GRANT USAGE ON SCHEMA ai TO devflow_introspector;
GRANT SELECT ON ALL TABLES IN SCHEMA ai TO devflow_introspector;
ALTER TABLE knowledge.source_versions ADD FOREIGN KEY(source_id,tenant_id,project_id) REFERENCES knowledge.sources(id,tenant_id,project_id);
CREATE FUNCTION business.v12_external_approval_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF NOT EXISTS(SELECT 1 FROM business.review_decisions d JOIN business.review_requests r ON r.id=d.review_request_id JOIN business.jira_draft_revisions v ON v.id=NEW.draft_revision_id JOIN business.jira_drafts j ON j.id=v.draft_id WHERE d.id=NEW.approval_decision_id AND d.decision='APPROVE' AND r.status='APPROVED' AND r.jira_draft_revision_id=v.id AND r.target_hash=v.payload_hash AND j.tenant_id=NEW.tenant_id AND j.project_id=NEW.project_id AND j.current_revision_id=v.id) THEN RAISE EXCEPTION 'External action lacks exact authorized approval'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER exact_external_approval BEFORE INSERT ON business.external_actions FOR EACH ROW EXECUTE FUNCTION business.v12_external_approval_guard();
CREATE FUNCTION business.v12_binding_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF (to_jsonb(NEW)-ARRAY['active','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['active','updated_at']) THEN RAISE EXCEPTION 'Binding revisions are immutable'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER immutable_binding_revision BEFORE UPDATE ON business.workflow_bindings FOR EACH ROW EXECUTE FUNCTION business.v12_binding_guard();
ALTER TABLE business.tickets ALTER COLUMN "createdAt" TYPE timestamptz USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE business.outbox_events ALTER COLUMN "createdAt" TYPE timestamptz USING "createdAt" AT TIME ZONE 'UTC', ALTER COLUMN "publishedAt" TYPE timestamptz USING "publishedAt" AT TIME ZONE 'UTC', ALTER COLUMN "lockedUntil" TYPE timestamptz USING "lockedUntil" AT TIME ZONE 'UTC';
ALTER TABLE business.review_decisions ALTER COLUMN "createdAt" TYPE timestamptz USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE business.processed_messages ALTER COLUMN "processedAt" TYPE timestamptz USING "processedAt" AT TIME ZONE 'UTC';
