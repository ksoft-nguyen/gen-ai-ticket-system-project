--liquibase formatted sql
--changeset devflow-data:0017-v12-pointer-keys splitStatements:false
-- Explicit composite candidate keys make deferred ownership pointers introspectable by Prisma.
ALTER TABLE business.workflow_instances ADD CONSTRAINT instance_current_step_key UNIQUE(current_step_id,id);
ALTER TABLE business.workflow_steps ADD CONSTRAINT step_current_attempt_key UNIQUE(current_attempt_id,id);
ALTER TABLE business.jira_drafts ADD CONSTRAINT draft_current_revision_key UNIQUE(current_revision_id,id);
ALTER TABLE business.review_requests ADD CONSTRAINT review_status CHECK(status IN ('PENDING','APPROVED','REWORK_REQUESTED','REJECTED','SUPERSEDED','EXPIRED'));
ALTER TABLE business.external_actions ADD CONSTRAINT external_state CHECK(state IN ('QUEUED','EXECUTING','SUCCEEDED','FAILED','UNKNOWN'));
ALTER TABLE business.async_jobs ADD CONSTRAINT job_state CHECK(state IN ('QUEUED','RUNNING','SUCCEEDED','FAILED'));
ALTER TABLE knowledge.source_versions ADD CONSTRAINT source_version_state CHECK(status IN ('DRAFT','INGESTING','PENDING_REVIEW','PUBLISHED','FAILED','REVOKED','REJECTED'));
CREATE FUNCTION knowledge.v12_chunk_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF EXISTS(SELECT 1 FROM knowledge.document_versions d JOIN knowledge.source_versions s ON s.id=d.source_version_id WHERE d.id=OLD.document_version_id AND s.status IN ('PUBLISHED','REVOKED')) THEN RAISE EXCEPTION 'Published chunk history is immutable'; END IF;
IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$;
CREATE TRIGGER immutable_published_chunk BEFORE UPDATE OR DELETE ON knowledge.chunks FOR EACH ROW EXECUTE FUNCTION knowledge.v12_chunk_guard();
