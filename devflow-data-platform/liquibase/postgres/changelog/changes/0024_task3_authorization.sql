--liquibase formatted sql
--changeset devflow-data:0024-task3-authorization splitStatements:false
ALTER TABLE business.memberships DROP CONSTRAINT membership_role;
UPDATE business.memberships SET role='REQUESTER',version=version+1 WHERE role='USER';
ALTER TABLE business.memberships ALTER COLUMN role SET DEFAULT 'REQUESTER';
ALTER TABLE business.memberships ADD CONSTRAINT membership_role CHECK(role IN ('REQUESTER','SUPPORT_ENGINEER','APPROVER','ADMIN'));
ALTER TABLE business.review_requests ALTER COLUMN expected_role SET DEFAULT 'APPROVER';

-- Enforce separation for future decisions without rewriting historical approvals.
CREATE FUNCTION business.task3_independent_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r business.review_requests; t business.tickets; p text; tenant text; actor_role text;
BEGIN
 IF NEW.review_request_id IS NOT NULL THEN
  SELECT * INTO r FROM business.review_requests WHERE id=NEW.review_request_id;
  p:=r.project_id; tenant:=r.tenant_id;
  IF r.requester_id=NEW."actorId" OR (r.expected_user_id IS NOT NULL AND r.expected_user_id<>NEW."actorId") THEN RAISE EXCEPTION 'Independent assigned reviewer required'; END IF;
  IF r.expected_team_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM business.team_members WHERE team_id=r.expected_team_id AND user_id=NEW."actorId") THEN RAISE EXCEPTION 'Assigned review team required'; END IF;
 END IF;
 IF COALESCE(NEW."attemptId",r.attempt_id) IS NOT NULL THEN
  SELECT tk.* INTO t FROM business.tickets tk JOIN business.workflow_instances i ON i."ticketId"=tk.id JOIN business.workflow_step_attempts a ON a."workflowId"=i.id WHERE a.id=COALESCE(NEW."attemptId",r.attempt_id);
 ELSIF r.jira_draft_revision_id IS NOT NULL THEN
  SELECT tk.* INTO t FROM business.tickets tk JOIN business.jira_drafts d ON d.ticket_id=tk.id JOIN business.jira_draft_revisions v ON v.draft_id=d.id WHERE v.id=r.jira_draft_revision_id;
 END IF;
 IF t.id IS NOT NULL THEN
  p:=t."projectId"; tenant:=t."tenantId";
  IF t."requesterId"=NEW."actorId" THEN RAISE EXCEPTION 'Self approval is forbidden'; END IF;
 END IF;
 SELECT m.role INTO actor_role FROM business.memberships m JOIN business.users u ON u.id=m."userId" JOIN business.projects pr ON pr.id=m."projectId" WHERE m."projectId"=p AND m."userId"=NEW."actorId" AND m.status='ACTIVE' AND u.status='ACTIVE' AND u.tenant_id=tenant AND pr."tenantId"=tenant;
 IF actor_role IS NULL OR actor_role NOT IN ('APPROVER','ADMIN') THEN RAISE EXCEPTION 'Approver permission required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER independent_review BEFORE INSERT ON business.review_decisions FOR EACH ROW EXECUTE FUNCTION business.task3_independent_review();
INSERT INTO db_migration.schema_capabilities(name) VALUES('task3-authorization-v1');
