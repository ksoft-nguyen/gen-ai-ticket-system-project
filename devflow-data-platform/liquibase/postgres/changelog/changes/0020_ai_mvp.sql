--liquibase formatted sql
--changeset devflow-data:0020-ai-mvp splitStatements:false
CREATE TABLE ai.step_runs (
  attempt_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  project_id text NOT NULL,
  input_hash text NOT NULL,
  state text NOT NULL CHECK(state IN ('RUNNING','REVIEW_READY','FAILED','CANCELLED')),
  claim_id text,
  lease_until timestamptz,
  retry_count integer NOT NULL DEFAULT 0,
  checkpoint jsonb,
  result jsonb,
  manifest jsonb,
  error_code text,
  submitted_at timestamptz,
  cancel_requested boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_step_scope ON ai.step_runs(tenant_id,project_id,state,lease_until);
CREATE TABLE ai.model_invocations (
  id text PRIMARY KEY, attempt_id text NOT NULL REFERENCES ai.step_runs(attempt_id),
  capability text NOT NULL, provider text NOT NULL, model text NOT NULL,
  prompt_version text NOT NULL, input_tokens integer, output_tokens integer,
  duration_ms integer NOT NULL, estimated_cost_usd numeric,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION ai.mvp_immutable_result() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF OLD.result IS NOT NULL AND (NEW.result IS DISTINCT FROM OLD.result OR NEW.manifest IS DISTINCT FROM OLD.manifest OR NEW.input_hash<>OLD.input_hash OR NEW.tenant_id<>OLD.tenant_id OR NEW.project_id<>OLD.project_id) THEN RAISE EXCEPTION 'Completed AI package is immutable'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER immutable_ai_result BEFORE UPDATE ON ai.step_runs FOR EACH ROW EXECUTE FUNCTION ai.mvp_immutable_result();
CREATE TRIGGER immutable_model_summary BEFORE UPDATE OR DELETE ON ai.model_invocations FOR EACH ROW EXECUTE FUNCTION business.v12_immutable();
CREATE VIEW knowledge.ai_search_chunks AS
SELECT r.*, c.document_version_id, d.title, dv.content_hash, dv.source_uri,
       sv.id AS source_version_id, sv.source_version, sv.scope_hash
FROM knowledge.retrievable_chunks r JOIN knowledge.chunks c ON c.id=r.id
JOIN knowledge.documents d ON d.id=c.document_id
JOIN knowledge.document_versions dv ON dv.id=c.document_version_id
JOIN knowledge.source_versions sv ON sv.id=dv.source_version_id
WHERE sv.status='PUBLISHED';
CREATE INDEX chunks_english_fts ON knowledge.chunks USING gin(to_tsvector('english',chunk_text));
GRANT SELECT,INSERT,UPDATE ON ai.step_runs TO ai_user;
GRANT SELECT,INSERT ON ai.model_invocations TO ai_user;
GRANT SELECT ON ai.step_runs,ai.model_invocations TO devflow_introspector;
GRANT USAGE ON SCHEMA knowledge,extensions TO ai_user;
GRANT SELECT ON knowledge.ai_search_chunks,knowledge.chunk_embeddings TO ai_user;
GRANT SELECT ON knowledge.ai_search_chunks TO knowledge_user;
INSERT INTO db_migration.schema_capabilities(name) VALUES ('ai-mvp-v1');
GRANT SELECT ON db_migration.schema_capabilities TO ai_user;
ALTER TABLE business.workflow_step_attempts ADD COLUMN error_code text;
