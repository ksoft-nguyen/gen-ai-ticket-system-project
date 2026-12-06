"""Seed/verify real legacy workflow evidence around the forward migration."""

import hashlib
import json
import os
import sys

import psycopg
from psycopg.types.json import Jsonb


def main():
    documents = {
        "input": "# Legacy input",
        "output": "# Legacy output",
        "review": "# Legacy review",
    }
    expected = (
        "sha256:"
        + hashlib.sha256(
            json.dumps(list(documents.values()), separators=(",", ":")).encode()
        ).hexdigest()
    )
    with psycopg.connect(os.environ["MIGRATION_DATABASE_URL"]) as connection:
        if sys.argv[1] == "seed":
            connection.execute(
                "INSERT INTO business.projects(id,\"tenantId\",name) VALUES ('upgrade-project','demo-tenant','Legacy upgrade fixture')"
            )
            for user in ["upgrade-requester", "upgrade-reviewer"]:
                connection.execute(
                    'INSERT INTO business.memberships("projectId","userId",role) VALUES (\'upgrade-project\',%s,%s)',
                    (user, "REVIEWER" if user.endswith("reviewer") else "REQUESTER"),
                )
            for number, state in [(1, "WAITING_REVIEW"), (2, "APPROVED")]:
                tid, wid, aid, rid = (
                    f"upgrade-{kind}-{number}"
                    for kind in ["ticket", "workflow", "attempt", "review"]
                )
                connection.execute(
                    "INSERT INTO business.tickets(id,\"tenantId\",\"projectId\",\"requesterId\",type,title,description,status,version,\"correlationId\",\"createdAt\") VALUES (%s,'demo-tenant','upgrade-project','upgrade-requester','SOFTWARE_SUPPORT','Legacy fixture','Preserve immutable evidence',%s,1,%s,'2026-12-01 01:00:00')",
                    (tid, "CLOSED" if number == 2 else "PENDING_APPROVAL", tid),
                )
                connection.execute(
                    'INSERT INTO business.workflow_instances(id,"ticketId","templateVersion","bindingVersion","currentAttemptId") VALUES (%s,%s,\'incident-triage@1.0.0\',\'legacy@1\',%s)',
                    (wid, tid, aid),
                )
                connection.execute(
                    'INSERT INTO business.workflow_step_attempts(id,"workflowId",number,state,feedback,result,"artifactHash","reviewId") VALUES (%s,%s,1,%s,\'\',%s,%s,%s)',
                    (aid, wid, state, Jsonb({"documents": documents}), expected, rid),
                )
                if number == 2:
                    connection.execute(
                        'INSERT INTO business.review_decisions(id,"attemptId","actorId",payload) VALUES (%s,%s,\'upgrade-reviewer\',%s)',
                        (rid, aid, Jsonb({"decision": "APPROVE", "original": True})),
                    )
        else:
            for number in [1, 2]:
                aid = f"upgrade-attempt-{number}"
                row = connection.execute(
                    'SELECT "artifactHash",result,step_id FROM business.workflow_step_attempts WHERE id=%s',
                    (aid,),
                ).fetchone()
                assert row and row[0] == expected and row[1] == {"documents": documents}
                assert row[2] == f"legacy-step:upgrade-workflow-{number}"
                assert connection.execute(
                    "SELECT count(*) FROM business.workflow_artifacts WHERE attempt_id=%s", (aid,)
                ).fetchone() == (3,)
                assert connection.execute(
                    "SELECT checklist_version_id FROM business.review_requests WHERE attempt_id=%s",
                    (aid,),
                ).fetchone() == ("legacy-quality-v1",)
            assert connection.execute(
                "SELECT payload,review_request_id FROM business.review_decisions WHERE id='upgrade-review-2'"
            ).fetchone() == ({"decision": "APPROVE", "original": True}, "upgrade-review-2")
            assert (
                str(
                    connection.execute(
                        "SELECT \"createdAt\" FROM business.tickets WHERE id='upgrade-ticket-1'"
                    ).fetchone()[0]
                )
                == "2026-12-01 01:00:00+00:00"
            )
            print(
                '{"status":"passed","checks":["legacy-ids","legacy-result-hashes","legacy-decisions","backfilled-steps-artifacts","utc-instant"]}'
            )


if __name__ == "__main__":
    main()
