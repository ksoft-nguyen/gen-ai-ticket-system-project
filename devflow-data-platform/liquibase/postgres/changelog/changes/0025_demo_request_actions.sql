--liquibase formatted sql
--changeset devflow-data:0025-demo-request-actions splitStatements:false
CREATE TABLE business.demo_applications (
 id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL, name text NOT NULL,
 allowed_roles jsonb NOT NULL, allowed_scopes jsonb NOT NULL, max_duration_days integer NOT NULL CHECK(max_duration_days BETWEEN 1 AND 365),
 UNIQUE(id,tenant_id,project_id), FOREIGN KEY(project_id,tenant_id) REFERENCES business.projects(id,"tenantId")
);
CREATE TABLE business.demo_assets (
 id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL, model text NOT NULL,
 status text NOT NULL DEFAULT 'AVAILABLE' CHECK(status IN ('AVAILABLE','ALLOCATED')),
 UNIQUE(id,tenant_id,project_id), FOREIGN KEY(project_id,tenant_id) REFERENCES business.projects(id,"tenantId")
);
CREATE TABLE business.request_actions (
 id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL, ticket_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('APPLICATION_ACCESS','DEVICE_PROVISIONING')),
 state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','PENDING_APPROVAL','APPROVED','REJECTED','EXECUTED')),
 current_revision_id text, version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,tenant_id,project_id), FOREIGN KEY(ticket_id,tenant_id,project_id) REFERENCES business.tickets(id,"tenantId","projectId")
);
CREATE TABLE business.request_action_revisions (
 id text PRIMARY KEY, action_id text NOT NULL REFERENCES business.request_actions(id), revision integer NOT NULL CHECK(revision>0),
 author_id text NOT NULL REFERENCES business.users(id), exact_payload jsonb NOT NULL, payload_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(action_id,revision), UNIQUE(id,action_id)
);
ALTER TABLE business.request_actions ADD CONSTRAINT request_current_revision FOREIGN KEY(current_revision_id,id) REFERENCES business.request_action_revisions(id,action_id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE business.request_action_approvals (
 id text PRIMARY KEY, revision_id text NOT NULL UNIQUE REFERENCES business.request_action_revisions(id),
 actor_id text NOT NULL REFERENCES business.users(id), decision text NOT NULL CHECK(decision IN ('APPROVE','REJECT')),
 payload_hash text NOT NULL, feedback text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '1 day'
);
CREATE TABLE business.request_action_executions (
 id text PRIMARY KEY, action_id text NOT NULL UNIQUE REFERENCES business.request_actions(id),
 revision_id text NOT NULL UNIQUE REFERENCES business.request_action_revisions(id), approval_id text NOT NULL UNIQUE REFERENCES business.request_action_approvals(id),
 actor_id text NOT NULL REFERENCES business.users(id), payload_hash text NOT NULL, execution_mode text NOT NULL DEFAULT 'SIMULATED' CHECK(execution_mode='SIMULATED'),
 result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE business.demo_access_grants (
 id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL, user_id text NOT NULL REFERENCES business.users(id),
 application_id text NOT NULL, access_role text NOT NULL, scope text NOT NULL, expires_at timestamptz NOT NULL,
 execution_id text NOT NULL UNIQUE REFERENCES business.request_action_executions(id),
 UNIQUE(project_id,user_id,application_id,access_role,scope), FOREIGN KEY(application_id,tenant_id,project_id) REFERENCES business.demo_applications(id,tenant_id,project_id)
);
CREATE TABLE business.demo_device_allocations (
 id text PRIMARY KEY, tenant_id text NOT NULL, project_id text NOT NULL, user_id text NOT NULL REFERENCES business.users(id),
 asset_id text NOT NULL UNIQUE, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 execution_id text NOT NULL UNIQUE REFERENCES business.request_action_executions(id),
 FOREIGN KEY(asset_id,tenant_id,project_id) REFERENCES business.demo_assets(id,tenant_id,project_id)
);
CREATE FUNCTION business.demo_action_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a business.request_actions; v business.request_action_revisions; d business.request_action_approvals; t business.tickets; e business.request_action_executions; role_value text;
BEGIN
 IF TG_TABLE_NAME='request_actions' THEN
  IF OLD.state='EXECUTED' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Executed request is immutable'; END IF;
  IF (NEW.ticket_id,NEW.tenant_id,NEW.project_id,NEW.kind) IS DISTINCT FROM (OLD.ticket_id,OLD.tenant_id,OLD.project_id,OLD.kind) THEN RAISE EXCEPTION 'Request identity is immutable'; END IF;
  RETURN NEW;
 END IF;
 IF TG_TABLE_NAME IN ('demo_access_grants','demo_device_allocations') THEN
  SELECT * INTO e FROM business.request_action_executions WHERE id=NEW.execution_id;
  SELECT * INTO a FROM business.request_actions WHERE id=e.action_id;
  SELECT * INTO v FROM business.request_action_revisions WHERE id=e.revision_id;
  SELECT * INTO t FROM business.tickets WHERE id=a.ticket_id;
  IF (NEW.tenant_id,NEW.project_id,NEW.user_id) IS DISTINCT FROM (a.tenant_id,a.project_id,t."requesterId") THEN RAISE EXCEPTION 'Execution scope mismatch'; END IF;
  IF TG_TABLE_NAME='demo_access_grants' THEN
   IF a.kind<>'APPLICATION_ACCESS' OR (NEW.application_id,NEW.access_role,NEW.scope) IS DISTINCT FROM (v.exact_payload->>'applicationId',v.exact_payload->>'accessRole',v.exact_payload->>'scope') OR NEW.expires_at<>e.created_at+make_interval(days=>(v.exact_payload->>'durationDays')::integer) THEN RAISE EXCEPTION 'Grant differs from approved payload'; END IF;
  ELSE
   IF a.kind<>'DEVICE_PROVISIONING' OR NEW.asset_id IS DISTINCT FROM v.exact_payload->>'assetId' OR NEW.starts_at<>e.created_at OR NEW.ends_at<>e.created_at+make_interval(days=>(v.exact_payload->>'durationDays')::integer) THEN RAISE EXCEPTION 'Allocation differs from approved payload'; END IF;
  END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO v FROM business.request_action_revisions WHERE id=NEW.revision_id;
 SELECT * INTO a FROM business.request_actions WHERE id=v.action_id;
 SELECT * INTO t FROM business.tickets WHERE id=a.ticket_id;
 IF a.current_revision_id IS DISTINCT FROM v.id OR NEW.payload_hash IS DISTINCT FROM v.payload_hash THEN RAISE EXCEPTION 'Stale request payload'; END IF;
 IF TG_TABLE_NAME='request_action_approvals' THEN
  IF a.state<>'PENDING_APPROVAL' OR NEW.actor_id IN (v.author_id,t."requesterId") THEN RAISE EXCEPTION 'Independent pending approval required'; END IF;
  SELECT m.role INTO role_value FROM business.memberships m JOIN business.users u ON u.id=m."userId" WHERE m."projectId"=a.project_id AND m."userId"=NEW.actor_id AND m.status='ACTIVE' AND u.status='ACTIVE' AND u.tenant_id=a.tenant_id;
  IF role_value IS NULL OR role_value NOT IN ('APPROVER','ADMIN') THEN RAISE EXCEPTION 'Approver permission required'; END IF;
 ELSE
  SELECT * INTO d FROM business.request_action_approvals WHERE id=NEW.approval_id;
  IF a.state<>'APPROVED' OR NEW.action_id<>a.id OR d.revision_id<>v.id OR d.decision<>'APPROVE' OR d.payload_hash<>v.payload_hash OR d.expires_at<=now() OR d.actor_id IN (v.author_id,t."requesterId") THEN RAISE EXCEPTION 'Exact current approval required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM business.memberships m JOIN business.users u ON u.id=m."userId" WHERE m."projectId"=a.project_id AND m."userId"=d.actor_id AND m.status='ACTIVE' AND m.role IN ('APPROVER','ADMIN') AND u.status='ACTIVE' AND u.tenant_id=a.tenant_id) THEN RAISE EXCEPTION 'Approver authorization revoked'; END IF;
  IF NOT EXISTS(SELECT 1 FROM business.memberships m JOIN business.users u ON u.id=m."userId" WHERE m."projectId"=a.project_id AND m."userId"=t."requesterId" AND m.status='ACTIVE' AND u.status='ACTIVE' AND u.tenant_id=a.tenant_id) THEN RAISE EXCEPTION 'Beneficiary authorization revoked'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER request_identity BEFORE UPDATE ON business.request_actions FOR EACH ROW EXECUTE FUNCTION business.demo_action_guard();
CREATE TRIGGER request_approval_guard BEFORE INSERT ON business.request_action_approvals FOR EACH ROW EXECUTE FUNCTION business.demo_action_guard();
CREATE TRIGGER request_execution_guard BEFORE INSERT ON business.request_action_executions FOR EACH ROW EXECUTE FUNCTION business.demo_action_guard();
CREATE TRIGGER grant_payload_guard BEFORE INSERT ON business.demo_access_grants FOR EACH ROW EXECUTE FUNCTION business.demo_action_guard();
CREATE TRIGGER allocation_payload_guard BEFORE INSERT ON business.demo_device_allocations FOR EACH ROW EXECUTE FUNCTION business.demo_action_guard();
DO $$ DECLARE item text; BEGIN FOREACH item IN ARRAY ARRAY['request_action_revisions','request_action_approvals','request_action_executions','demo_access_grants','demo_device_allocations'] LOOP
 EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON business.%I FOR EACH ROW EXECUTE FUNCTION business.v12_immutable()',item);
END LOOP; END $$;
GRANT SELECT ON business.demo_applications,business.demo_assets TO business_user;
GRANT UPDATE(status) ON business.demo_assets TO business_user;
GRANT SELECT,INSERT,UPDATE ON business.request_actions TO business_user;
GRANT SELECT,INSERT ON business.request_action_revisions,business.request_action_approvals,business.request_action_executions,business.demo_access_grants,business.demo_device_allocations TO business_user;
GRANT SELECT,INSERT,UPDATE ON business.demo_applications,business.demo_assets TO devflow_seed;
GRANT SELECT ON business.request_actions,business.request_action_revisions,business.request_action_approvals,business.request_action_executions,business.demo_applications,business.demo_assets,business.demo_access_grants,business.demo_device_allocations TO devflow_introspector,devflow_readonly_eval;
INSERT INTO db_migration.schema_capabilities(name) VALUES('demo-request-actions-v1');
