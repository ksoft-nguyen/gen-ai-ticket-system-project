"""Run after migrations in the disposable database; exercise the restricted seed principal."""

import hashlib
import json
import os

import psycopg
from devflow_data.relational_loader import operate
from devflow_data.validators import root
from devflow_data.workspace import apply_workspace, canonical_hash, verify_workspace
from psycopg.types.json import Jsonb

with psycopg.connect(os.environ["DATA_DATABASE_URL"]) as connection:
    apply_workspace(connection, "ci")
    roles = {
        row[0]
        for row in connection.execute("SELECT DISTINCT role FROM business.memberships").fetchall()
    }
    assert roles == {"REQUESTER", "SUPPORT_ENGINEER", "APPROVER", "ADMIN"}
    try:
        with connection.transaction():
            connection.execute(
                "UPDATE business.memberships SET role='USER' WHERE \"userId\"='demo-requester'"
            )
    except psycopg.errors.CheckViolation:
        pass
    else:
        raise AssertionError("Broad USER membership role was accepted")
    # Seed verification must not restore pre-upgrade permissions from immutable fixture bytes.
    connection.execute(
        "UPDATE business.memberships SET role='REQUESTER' WHERE \"projectId\"='demo-sdlc' AND \"userId\"='demo-reviewer'"
    )
    connection.commit()
    operate("verify", "ci", "synthetic-baseline-v1")
    assert connection.execute(
        "SELECT role FROM business.memberships WHERE \"projectId\"='demo-sdlc' AND \"userId\"='demo-reviewer'"
    ).fetchone() == ("REQUESTER",)
    # Reconstruct one untouched v1 intake and an immutable summary publication.
    connection.execute(
        "UPDATE business.tickets SET component=NULL,affected_users=NULL,first_observed_at=NULL,version=1 WHERE id='v12:REQ-1042'"
    )
    source = json.loads((root() / "datasets/synthetic/v12-wireframe/workspace.json").read_text())[
        "sources"
    ][0]
    connection.execute(
        "INSERT INTO knowledge.source_versions(id,tenant_id,project_id,source_id,source_version,status,classification,scope_hash,processing_authorized) VALUES ('v12:SRC-01:1','demo-tenant','project-pay','v12:SRC-01','1','PUBLISHED','INTERNAL',%s,true)",
        (canonical_hash(source),),
    )
    summary = "Original v1 summary fixture"
    checksum = hashlib.sha256(summary.encode()).hexdigest()
    connection.execute(
        "INSERT INTO knowledge.document_versions(id,document_id,source_version_id,content_hash,source_uri,visibility_scope) VALUES ('v12:knowledge:KB-014:1','v12:knowledge:KB-014','v12:SRC-01:1',%s,'synthetic://KB-014',%s)",
        ("sha256:" + checksum, Jsonb({"projectId": "project-pay"})),
    )
    connection.execute(
        "INSERT INTO knowledge.chunks(id,document_id,document_version_id,chunk_number,chunk_text,citation_locator,chunk_sha256) VALUES ('v12:knowledge:KB-014:chunk:0','v12:knowledge:KB-014','v12:knowledge:KB-014:1',1,%s,'summary',%s)",
        (summary, checksum),
    )
    original = connection.execute(
        "SELECT title,version FROM business.tickets WHERE id='v12:INC-1041'"
    ).fetchone()
    assert original
    connection.execute(
        "UPDATE business.tickets SET title='User edited intake',version=version+1 WHERE id='v12:INC-1041'"
    )
    apply_workspace(connection, "ci")
    assert connection.execute(
        "SELECT component,version FROM business.tickets WHERE id='v12:REQ-1042'"
    ).fetchone() == (
        next(
            t["component"]
            for t in json.loads(
                (root() / "datasets/synthetic/v12-wireframe/workspace.json").read_text()
            )["tickets"]
            if t["id"] == "REQ-1042"
        ),
        2,
    )
    assert connection.execute(
        "SELECT status FROM knowledge.source_versions WHERE id='v12:SRC-01:1'"
    ).fetchone() == ("REVOKED",)
    assert connection.execute(
        "SELECT chunk_text FROM knowledge.chunks WHERE id='v12:knowledge:KB-014:chunk:0'"
    ).fetchone() == (summary,)
    assert connection.execute(
        "SELECT title FROM business.tickets WHERE id='v12:INC-1041'"
    ).fetchone() == ("User edited intake",)
    assert connection.execute(
        "SELECT count(*) FROM business.tickets WHERE id LIKE 'v12:%' AND component IS NOT NULL AND affected_users IS NOT NULL AND first_observed_at IS NOT NULL"
    ).fetchone() == (60,)
    assert connection.execute(
        "SELECT count(*) FROM knowledge.retrievable_chunks WHERE document_id LIKE 'v12:knowledge:%'"
    ).fetchone() == (13,)
    assert connection.execute(
        "SELECT count(*) FROM business.workflow_instances WHERE \"ticketId\" LIKE 'v12:%'"
    ).fetchone() == (0,)
    for content, checksum in connection.execute(
        "SELECT chunk_text,chunk_sha256 FROM knowledge.chunks WHERE id LIKE 'v12:knowledge:%:chunk:2:0'"
    ):
        assert hashlib.sha256(content.encode()).hexdigest() == checksum
    print(verify_workspace(connection))
