"""Exercise immutable, scoped human plan revisions in the disposable database."""

import os
import uuid

import psycopg

revision_id = str(uuid.uuid4())
with psycopg.connect(os.environ["BUSINESS_DATABASE_URL"]) as connection:
    seed = connection.execute(
        """SELECT id,"tenantId","projectId","requesterId" FROM business.tickets WHERE "projectId"='project-pay' LIMIT 1"""
    ).fetchone()
    assert seed
    source_ticket, tenant, project, author = seed
    template = connection.execute(
        "SELECT v.id,n.id FROM business.workflow_template_versions v JOIN business.workflow_nodes n ON n.template_version_id=v.id WHERE v.project_id=%s AND v.status='PUBLISHED' AND n.kind NOT IN ('start','end') LIMIT 1",
        (project,),
    ).fetchone()
    assert template
    template_id, node_id = template
    ticket, instance, step, attempt, review = (str(uuid.uuid4()) for _ in range(5))
    connection.execute(
        """INSERT INTO business.tickets(id,"tenantId","projectId","requesterId",type,title,description,status,"correlationId",version) SELECT %s,"tenantId","projectId","requesterId",type,'Plan contract ticket',description,'OPEN','plan-contract',1 FROM business.tickets WHERE id=%s""",
        (ticket, source_ticket),
    )
    connection.execute(
        """INSERT INTO business.workflow_instances(id,"ticketId","templateVersion","bindingVersion","currentAttemptId",template_version_id,tenant_id,project_id,status) VALUES (%s,%s,%s,'1','',%s,%s,%s,'WAITING_REVIEW')""",
        (instance, ticket, template_id, template_id, tenant, project),
    )
    connection.execute(
        "INSERT INTO business.workflow_steps(id,tenant_id,project_id,instance_id,node_id,sequence_index,state) VALUES (%s,%s,%s,%s,%s,0,'WAITING_REVIEW')",
        (step, tenant, project, instance, node_id),
    )
    connection.execute(
        """INSERT INTO business.workflow_step_attempts(id,"workflowId",number,state,feedback,step_id) VALUES (%s,%s,1,'WAITING_REVIEW','',%s)""",
        (attempt, instance, step),
    )
    connection.execute(
        "INSERT INTO business.review_requests(id,tenant_id,project_id,attempt_id,target_hash,target_snapshot,checklist_version_id,requester_id) SELECT %s,%s,%s,%s,'synthetic-hash','{}',id,%s FROM business.checklist_versions ORDER BY id LIMIT 1",
        (review, tenant, project, attempt, author),
    )
    connection.execute(
        "INSERT INTO business.workflow_plan_revisions(id,tenant_id,project_id,attempt_id,revision,markdown,content_hash,author_id,review_request_id,change_note) VALUES (%s,%s,%s,%s,1,'Verify scoped diagnostics before remediation.','synthetic-hash',%s,%s,'Clarify verification checks')",
        (revision_id, tenant, project, attempt, author, review),
    )
    for statement in [
        "UPDATE business.workflow_plan_revisions SET markdown='Changed content' WHERE id=%s",
        "DELETE FROM business.workflow_plan_revisions WHERE id=%s",
    ]:
        try:
            with connection.transaction():
                connection.execute(statement, (revision_id,))
        except psycopg.Error:
            pass
        else:
            raise AssertionError("Application role mutated a saved plan revision")
    try:
        with connection.transaction():
            connection.execute(
                "INSERT INTO business.workflow_plan_revisions(id,tenant_id,project_id,attempt_id,revision,markdown,content_hash,author_id,review_request_id,change_note) VALUES (%s,%s,%s,%s,2,'Verify scoped diagnostics before remediation.','synthetic-hash',%s,%s,'Clarify verification checks')",
                (
                    str(uuid.uuid4()),
                    tenant,
                    "project-city" if project == "project-pay" else "project-pay",
                    attempt,
                    author,
                    review,
                ),
            )
    except psycopg.Error:
        pass
    else:
        raise AssertionError("Cross-project plan accepted")
with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"]) as connection:
    try:
        with connection.transaction():
            connection.execute(
                "UPDATE business.workflow_plan_revisions SET change_note='Rewrite revision history' WHERE id=%s",
                (revision_id,),
            )
    except psycopg.Error:
        pass
    else:
        raise AssertionError("Immutable plan trigger did not reject an owner update")
with psycopg.connect(os.environ["AI_DATABASE_URL"]) as connection:
    try:
        with connection.transaction():
            connection.execute("SELECT * FROM business.workflow_plan_revisions")
    except psycopg.errors.InsufficientPrivilege:
        pass
    else:
        raise AssertionError("AI principal gained plan revision access")
print(
    '{"status":"passed","checks":["scoped-plan-revisions","immutable-human-plan","restricted-ai-principal"]}'
)
