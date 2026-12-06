--liquibase formatted sql
--changeset devflow-data:0014-v12-integrity splitStatements:false
ALTER TABLE business.projects ADD CONSTRAINT projects_scope UNIQUE(id,"tenantId");
ALTER TABLE business.tickets ADD CONSTRAINT tickets_scope UNIQUE(id,"tenantId","projectId");
ALTER TABLE business.tickets ADD FOREIGN KEY("projectId","tenantId") REFERENCES business.projects(id,"tenantId");
DO $$ DECLARE item text; BEGIN
FOREACH item IN ARRAY ARRAY['teams','ticket_evidence','ticket_activity','workflow_templates','workflow_bindings','workflow_steps','connectors','jira_drafts','async_jobs','review_requests','external_actions','audit_logs'] LOOP
EXECUTE format('ALTER TABLE business.%I ADD FOREIGN KEY(project_id,tenant_id) REFERENCES business.projects(id,"tenantId")',item);
END LOOP; END $$;
CREATE FUNCTION business.v12_same_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE j jsonb:=to_jsonb(NEW); p text; t text; BEGIN
IF TG_TABLE_NAME IN ('ticket_evidence','ticket_activity','jira_drafts') THEN SELECT "projectId","tenantId" INTO p,t FROM business.tickets WHERE id=j->>'ticket_id';
ELSIF TG_TABLE_NAME='workflow_steps' THEN SELECT project_id,tenant_id INTO p,t FROM business.workflow_instances WHERE id=j->>'instance_id';
ELSIF TG_TABLE_NAME='ticket_links' THEN
IF (SELECT "projectId" FROM business.tickets WHERE id=NEW.ticket_id) IS DISTINCT FROM (SELECT "projectId" FROM business.tickets WHERE id=NEW.related_ticket_id) THEN RAISE EXCEPTION 'Ticket link scope mismatch'; END IF; RETURN NEW;
ELSIF TG_TABLE_NAME='team_members' THEN
IF NOT EXISTS(SELECT 1 FROM business.teams t JOIN business.memberships m ON m."projectId"=t.project_id AND m."userId"=NEW.user_id AND m.status='ACTIVE' WHERE t.id=NEW.team_id) THEN RAISE EXCEPTION 'Team membership scope mismatch'; END IF; RETURN NEW;
END IF;
IF p IS NOT NULL AND (p IS DISTINCT FROM j->>'project_id' OR t IS DISTINCT FROM j->>'tenant_id') THEN RAISE EXCEPTION 'Resource scope mismatch'; END IF;
RETURN NEW; END $$;
DO $$ DECLARE item text; BEGIN FOREACH item IN ARRAY ARRAY['ticket_evidence','ticket_activity','jira_drafts','workflow_steps','ticket_links','team_members'] LOOP EXECUTE format('CREATE TRIGGER same_scope BEFORE INSERT OR UPDATE ON business.%I FOR EACH ROW EXECUTE FUNCTION business.v12_same_scope()',item); END LOOP; END $$;
CREATE FUNCTION business.v12_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Immutable evidence or decision cannot be changed'; END $$;
DO $$ DECLARE item text; BEGIN FOREACH item IN ARRAY ARRAY['workflow_artifacts','checklist_versions','ticket_activity','audit_logs','jira_draft_revisions','artifact_citations'] LOOP EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON business.%I FOR EACH ROW EXECUTE FUNCTION business.v12_immutable()',item); END LOOP; END $$;
CREATE TRIGGER immutable_completed_attempt_delete BEFORE DELETE ON business.workflow_step_attempts FOR EACH ROW WHEN (OLD.result IS NOT NULL) EXECUTE FUNCTION business.v12_immutable();
CREATE FUNCTION business.v12_definition_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v text; BEGIN
IF TG_TABLE_NAME='workflow_template_versions' THEN
 IF OLD.status='PUBLISHED' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Published template is immutable'; END IF;
ELSE
 v:=CASE WHEN TG_OP='DELETE' THEN OLD.template_version_id ELSE NEW.template_version_id END;
 IF (SELECT status FROM business.workflow_template_versions WHERE id=v)<>'DRAFT' THEN RAISE EXCEPTION 'Only draft graph nodes and edges may change'; END IF;
 IF TG_OP='UPDATE' AND OLD.template_version_id<>NEW.template_version_id THEN RAISE EXCEPTION 'Node version is immutable'; END IF;
END IF;
IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$;
CREATE TRIGGER immutable_published BEFORE UPDATE ON business.workflow_template_versions FOR EACH ROW EXECUTE FUNCTION business.v12_definition_guard();
CREATE TRIGGER immutable_nodes BEFORE INSERT OR UPDATE OR DELETE ON business.workflow_nodes FOR EACH ROW EXECUTE FUNCTION business.v12_definition_guard();
CREATE TRIGGER immutable_edges BEFORE INSERT OR UPDATE OR DELETE ON business.workflow_edges FOR EACH ROW EXECUTE FUNCTION business.v12_definition_guard();
CREATE UNIQUE INDEX draft_template_version ON business.workflow_template_versions(template_id,version);
CREATE INDEX review_scope_status ON business.review_requests(tenant_id,project_id,status,created_at,id);
CREATE INDEX audit_scope_time ON business.audit_logs(tenant_id,project_id,created_at,id);
CREATE INDEX activity_ticket_time ON business.ticket_activity(ticket_id,created_at,id);
CREATE INDEX steps_instance_order ON business.workflow_steps(instance_id,sequence_index);
CREATE INDEX source_version_status ON knowledge.source_versions(tenant_id,project_id,status);
CREATE TABLE db_migration.schema_capabilities(name text PRIMARY KEY, installed_at timestamptz NOT NULL DEFAULT now());
INSERT INTO db_migration.schema_capabilities(name) VALUES('v12-workspace');
GRANT SELECT ON db_migration.schema_capabilities TO business_user,devflow_introspector,devflow_seed;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA business TO business_user;
REVOKE DELETE,UPDATE ON business.audit_logs,business.ticket_activity,business.workflow_artifacts,business.review_decisions,business.checklist_versions,business.jira_draft_revisions,business.artifact_citations FROM business_user;
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA knowledge TO business_user;
GRANT SELECT ON ALL TABLES IN SCHEMA business,knowledge TO devflow_introspector;
GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA business,knowledge TO devflow_seed;
-- Neither business_user nor seed acquires schema CREATE/DDL permission.
