--liquibase formatted sql
--changeset devflow-data:0026-resolve-executed-tickets
-- Earlier action-only runs left OPEN tickets behind. Only repair records with
-- an execution for every action, and no unfinished workflow.
WITH completed AS (
  SELECT a.ticket_id, max(e.created_at) AS executed_at
  FROM business.request_actions a
  LEFT JOIN business.request_action_executions e ON e.action_id = a.id
  GROUP BY a.ticket_id
  HAVING bool_and(a.state = 'EXECUTED' AND e.id IS NOT NULL)
), repaired AS (
  UPDATE business.tickets t SET status = 'RESOLVED',
    updated_at = c.executed_at, version = t.version + 1
  FROM completed c
  WHERE t.id = c.ticket_id AND t.status IN ('OPEN','IN_PROGRESS')
    AND t.type IN ('APPLICATION_ACCESS','DEVICE_PROVISIONING')
    AND NOT EXISTS (SELECT 1 FROM business.workflow_instances w
                    WHERE w."ticketId" = t.id AND w.status <> 'COMPLETED')
  RETURNING t.id, t."tenantId", t."projectId", t.updated_at
)
INSERT INTO business.ticket_activity
  (id, tenant_id, project_id, ticket_id, actor_kind, event_type, details, correlation_id, created_at)
SELECT 'resolved-0026-' || id, "tenantId", "projectId", id, 'SYSTEM', 'Ticket resolved',
       '{"status":"RESOLVED","source":"migration-0026"}'::jsonb, 'migration-0026-' || id, updated_at
FROM repaired;
