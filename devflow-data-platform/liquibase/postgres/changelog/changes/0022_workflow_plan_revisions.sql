--liquibase formatted sql
--changeset devflow-data:0022-workflow-plan-revisions splitStatements:false
CREATE TABLE business.workflow_plan_revisions (
 id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL REFERENCES business.projects(id),
 attempt_id text NOT NULL REFERENCES business.workflow_step_attempts(id),
 revision integer NOT NULL CHECK(revision>0), markdown text NOT NULL CHECK(length(markdown) BETWEEN 18 AND 30000),
 content_hash text NOT NULL, author_id text NOT NULL REFERENCES business.users(id),
 review_request_id text NOT NULL UNIQUE REFERENCES business.review_requests(id),
 change_note text NOT NULL CHECK(length(change_note) BETWEEN 8 AND 500), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(attempt_id,revision)
);
CREATE FUNCTION business.workflow_plan_scope() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM business.workflow_step_attempts a
  JOIN business.workflow_instances w ON w.id=a."workflowId"
  JOIN business.review_requests r ON r.id=NEW.review_request_id AND r.attempt_id=a.id
  JOIN business.users u ON u.id=NEW.author_id AND u.tenant_id=NEW.tenant_id
  WHERE a.id=NEW.attempt_id AND w.tenant_id=NEW.tenant_id AND w.project_id=NEW.project_id
   AND r.tenant_id=NEW.tenant_id AND r.project_id=NEW.project_id
 ) THEN RAISE EXCEPTION 'Plan revision scope mismatch'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER workflow_plan_scope BEFORE INSERT ON business.workflow_plan_revisions FOR EACH ROW EXECUTE FUNCTION business.workflow_plan_scope();
CREATE TRIGGER workflow_plan_immutable BEFORE UPDATE OR DELETE ON business.workflow_plan_revisions FOR EACH ROW EXECUTE FUNCTION business.v12_immutable();
GRANT SELECT,INSERT ON business.workflow_plan_revisions TO business_user;
GRANT SELECT ON business.workflow_plan_revisions TO devflow_introspector;
INSERT INTO db_migration.schema_capabilities(name) VALUES ('workflow-plan-revisions-v1');
