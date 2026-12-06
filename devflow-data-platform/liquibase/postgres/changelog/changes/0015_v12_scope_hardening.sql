--liquibase formatted sql
--changeset devflow-data:0015-v12-scope-hardening splitStatements:false
GRANT USAGE ON SCHEMA knowledge,extensions TO business_user,devflow_introspector;
ALTER TABLE business.users DROP CONSTRAINT users_classification_check;
ALTER TABLE business.users ADD CONSTRAINT users_classification_check CHECK(classification IN ('SYNTHETIC','INTERNAL'));
ALTER TABLE business.memberships ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE business.memberships ADD CONSTRAINT membership_role CHECK(role IN ('REQUESTER','REVIEWER','SUPPORT_ENGINEER','TECH_LEAD','ADMIN'));
ALTER TABLE business.workflow_step_attempts ADD COLUMN lease_until timestamptz, ADD COLUMN claim_id text;
CREATE FUNCTION business.v12_relation_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE j jsonb:=to_jsonb(NEW); p text; t text; parent jsonb; BEGIN
IF TG_TABLE_NAME='tickets' AND NEW.assignee_team_id IS NOT NULL THEN
 SELECT to_jsonb(x) INTO parent FROM business.teams x WHERE x.id=NEW.assignee_team_id;
 IF parent->>'project_id' IS DISTINCT FROM NEW."projectId" OR parent->>'tenant_id' IS DISTINCT FROM NEW."tenantId" THEN RAISE EXCEPTION 'Assignee scope mismatch'; END IF;
ELSIF TG_TABLE_NAME='workflow_steps' THEN
 IF NOT EXISTS(SELECT 1 FROM business.workflow_instances i JOIN business.workflow_nodes n ON n.template_version_id=i.template_version_id WHERE i.id=NEW.instance_id AND n.id=NEW.node_id) THEN RAISE EXCEPTION 'Step node version mismatch'; END IF;
ELSIF TG_TABLE_NAME='workflow_step_attempts' AND NEW.step_id IS NOT NULL THEN
 IF NOT EXISTS(SELECT 1 FROM business.workflow_steps s WHERE s.id=NEW.step_id AND s.instance_id=NEW."workflowId") THEN RAISE EXCEPTION 'Attempt instance mismatch'; END IF;
ELSIF TG_TABLE_NAME='workflow_bindings' THEN
 IF NOT EXISTS(SELECT 1 FROM business.workflow_template_versions v WHERE v.id=NEW.template_version_id AND v.status='PUBLISHED' AND v.project_id=NEW.project_id AND v.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Binding version scope mismatch'; END IF;
ELSIF TG_TABLE_NAME='jira_drafts' THEN
 IF NOT EXISTS(SELECT 1 FROM business.connectors c WHERE c.id=NEW.connector_id AND c.project_id=NEW.project_id AND c.tenant_id=NEW.tenant_id) THEN RAISE EXCEPTION 'Connector scope mismatch'; END IF;
ELSIF TG_TABLE_NAME='document_versions' THEN
 IF NOT EXISTS(SELECT 1 FROM knowledge.documents d JOIN knowledge.source_versions s ON s.source_id=d.source_id WHERE d.id=NEW.document_id AND s.id=NEW.source_version_id AND s.tenant_id=d.tenant_id AND s.project_id=d.project_id) THEN RAISE EXCEPTION 'Document version scope mismatch'; END IF;
ELSIF TG_TABLE_NAME='chunks' AND NEW.document_version_id IS NOT NULL THEN
 IF NOT EXISTS(SELECT 1 FROM knowledge.document_versions v WHERE v.id=NEW.document_version_id AND v.document_id=NEW.document_id) THEN RAISE EXCEPTION 'Chunk version scope mismatch'; END IF;
ELSIF TG_TABLE_NAME='review_requests' THEN
 IF NEW.attempt_id IS NOT NULL THEN SELECT to_jsonb(w) INTO parent FROM business.workflow_step_attempts a JOIN business.workflow_instances w ON w.id=a."workflowId" WHERE a.id=NEW.attempt_id;
 ELSIF NEW.template_version_id IS NOT NULL THEN SELECT to_jsonb(v) INTO parent FROM business.workflow_template_versions v WHERE v.id=NEW.template_version_id;
 ELSIF NEW.source_version_id IS NOT NULL THEN SELECT to_jsonb(v) INTO parent FROM knowledge.source_versions v WHERE v.id=NEW.source_version_id;
 ELSE SELECT to_jsonb(d) INTO parent FROM business.jira_draft_revisions r JOIN business.jira_drafts d ON d.id=r.draft_id WHERE r.id=NEW.jira_draft_revision_id; END IF;
 IF parent->>'project_id' IS DISTINCT FROM NEW.project_id OR parent->>'tenant_id' IS DISTINCT FROM NEW.tenant_id THEN RAISE EXCEPTION 'Review target scope mismatch'; END IF;
ELSIF TG_TABLE_NAME='artifact_citations' THEN
 IF NOT EXISTS(SELECT 1 FROM business.workflow_artifacts a JOIN business.workflow_step_attempts st ON st.id=a.attempt_id JOIN business.workflow_instances w ON w.id=st."workflowId" JOIN knowledge.chunks c ON c.id=NEW.chunk_id JOIN knowledge.documents d ON d.id=c.document_id WHERE a.id=NEW.artifact_id AND w.tenant_id=d.tenant_id AND w.project_id=d.project_id) THEN RAISE EXCEPTION 'Citation scope mismatch'; END IF;
END IF;
RETURN NEW; END $$;
DO $$ DECLARE item text; BEGIN FOREACH item IN ARRAY ARRAY['tickets','workflow_steps','workflow_step_attempts','workflow_bindings','jira_drafts','review_requests','artifact_citations'] LOOP EXECUTE format('CREATE TRIGGER relation_scope BEFORE INSERT OR UPDATE ON business.%I FOR EACH ROW EXECUTE FUNCTION business.v12_relation_scope()',item); END LOOP; END $$;
CREATE TRIGGER relation_scope BEFORE INSERT OR UPDATE ON knowledge.document_versions FOR EACH ROW EXECUTE FUNCTION business.v12_relation_scope();
CREATE TRIGGER relation_scope BEFORE INSERT OR UPDATE ON knowledge.chunks FOR EACH ROW EXECUTE FUNCTION business.v12_relation_scope();
CREATE FUNCTION business.v12_review_freeze() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF (to_jsonb(NEW)-ARRAY['status','version','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','updated_at']) THEN RAISE EXCEPTION 'Review snapshot is immutable'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER immutable_review_snapshot BEFORE UPDATE ON business.review_requests FOR EACH ROW EXECUTE FUNCTION business.v12_review_freeze();
CREATE FUNCTION business.v12_source_freeze() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
IF OLD.status<>'DRAFT' AND (to_jsonb(NEW)-ARRAY['status','version','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','updated_at']) THEN RAISE EXCEPTION 'Submitted source manifest is immutable'; END IF;
RETURN NEW; END $$;
CREATE TRIGGER immutable_source_manifest BEFORE UPDATE ON knowledge.source_versions FOR EACH ROW EXECUTE FUNCTION business.v12_source_freeze();
CREATE TRIGGER immutable_document_version BEFORE UPDATE OR DELETE ON knowledge.document_versions FOR EACH ROW EXECUTE FUNCTION business.v12_immutable();
