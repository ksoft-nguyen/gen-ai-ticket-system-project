"""Explicit synthetic v12 fixture import; never runs in application startup or production."""

import hashlib
import json
import uuid
from datetime import UTC, datetime
from typing import Any

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

from devflow_data.request_fixtures import apply_request_fixtures
from devflow_data.validators import root


def canonical_hash(value: Any) -> str:
    return (
        "sha256:"
        + hashlib.sha256(
            json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()
    )


def apply_workspace(connection: psycopg.Connection[Any], environment: str) -> dict[str, Any]:
    if environment not in {"local", "ci", "demo"}:
        raise ValueError("Synthetic workspace fixtures are restricted to local/ci/demo")
    fixture_path = root() / "datasets/synthetic/v12-wireframe/workspace.json"
    manifest = json.loads(fixture_path.with_name("manifest.json").read_text())
    checksum = hashlib.sha256(fixture_path.read_bytes()).hexdigest()
    if checksum != manifest["sha256"]:
        raise ValueError("Workspace fixture checksum mismatch")
    articles_path = fixture_path.with_name("articles.json")
    if hashlib.sha256(articles_path.read_bytes()).hexdigest() != manifest["articles_sha256"]:
        raise ValueError("Workspace articles checksum mismatch")
    articles = json.loads(articles_path.read_text())
    source = json.loads(fixture_path.read_text())
    additions_path = fixture_path.with_name("mvp-additions.json")
    if (
        hashlib.sha256(additions_path.read_bytes()).hexdigest()
        != manifest["additional_tickets_sha256"]
    ):
        raise ValueError("MVP ticket fixture checksum mismatch")
    source["tickets"].extend(json.loads(additions_path.read_text()))
    tenant = "demo-tenant"
    with connection.transaction():
        connection.execute("SELECT pg_advisory_xact_lock(2026120401)")
        if not connection.execute(
            "SELECT 1 FROM db_migration.schema_capabilities WHERE name='v12-workspace'"
        ).fetchone():
            raise ValueError("Install the v12 data capability before importing fixtures")
        connection.execute(
            "INSERT INTO db_migration.dataset_runs(seed_run_id,dataset_id,dataset_version,manifest_sha256,environment,actor,outcome) VALUES (%s,'v12-wireframe','3',%s,%s,'workspace-cli','APPLIED')",
            (
                uuid.uuid4(),
                hashlib.sha256(fixture_path.with_name("manifest.json").read_bytes()).hexdigest(),
                environment,
            ),
        )
        for uid, display_name in [
            ("demo-requester", "Alex Morgan"),
            ("demo-reviewer", "Taylor Chen"),
            ("demo-admin", "Casey Jordan"),
            ("demo-support", "Jamie Patel"),
            ("demo-qa", "Robin Ellis"),
            ("demo-engineer", "Sam Rivera"),
        ]:
            connection.execute(
                "INSERT INTO business.users(id,display_name,classification,tenant_id,identity_subject) VALUES (%s,%s,'SYNTHETIC',%s,%s) ON CONFLICT DO NOTHING",
                (uid, display_name, tenant, uid),
            )
        for key, name in [("PAY", "Payments Engineering"), ("CITY", "CityOS SDLC")]:
            project = "project-" + key.lower()
            connection.execute(
                'INSERT INTO business.projects(id,"tenantId",name,key) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING',
                (project, tenant, name, key),
            )
            for uid in [
                "demo-requester",
                "demo-reviewer",
                "demo-admin",
                "demo-support",
                "demo-qa",
                "demo-engineer",
            ]:
                connection.execute(
                    'INSERT INTO business.memberships("projectId","userId",role) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING',
                    (project, uid, "REQUESTER"),
                )
            connection.execute(
                "INSERT INTO business.ticket_counters(project_id,value) VALUES (%s,3000) ON CONFLICT DO NOTHING",
                (project,),
            )
            for template in source["templates"]:
                tid = project + ":" + template["id"]
                vid = tid + ":" + template["version"]
                exists = connection.execute(
                    "SELECT 1 FROM business.workflow_template_versions WHERE id=%s", (vid,)
                ).fetchone()
                if exists:
                    continue
                connection.execute(
                    "INSERT INTO business.workflow_templates(id,tenant_id,project_id,name,category,owner_id) VALUES (%s,%s,%s,%s,%s,'demo-support') ON CONFLICT DO NOTHING",
                    (tid, tenant, project, template["name"], template["type"]),
                )
                nodes = [
                    {
                        "id": n["id"],
                        "name": n["name"],
                        "kind": n["type"],
                        "position": {"x": n["x"], "y": n["y"]},
                        "config": {
                            "operation": "investigate"
                            if n["type"] == "ai"
                            else "human-review"
                            if n["type"] == "human"
                            else "action-draft"
                        },
                    }
                    for n in template["nodes"]
                ]
                definition = {
                    "nodes": nodes,
                    "edges": [{"from": a, "to": b} for a, b in template["edges"]],
                }
                connection.execute(
                    "INSERT INTO business.workflow_template_versions(id,name,version,status,definition,template_id,tenant_id,project_id,owner_id,definition_hash) VALUES (%s,%s,%s,'DRAFT',%s,%s,%s,%s,'demo-support',%s)",
                    (
                        vid,
                        template["name"],
                        template["version"],
                        Jsonb(definition),
                        tid,
                        tenant,
                        project,
                        canonical_hash(definition),
                    ),
                )
                for node in nodes:
                    connection.execute(
                        "INSERT INTO business.workflow_nodes(id,template_version_id,node_key,name,kind,config,position) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                        (
                            vid + ":" + node["id"],
                            vid,
                            node["id"],
                            node["name"],
                            node["kind"],
                            Jsonb(node["config"]),
                            Jsonb(node["position"]),
                        ),
                    )
                for index, edge in enumerate(definition["edges"]):
                    connection.execute(
                        "INSERT INTO business.workflow_edges(id,template_version_id,from_node_id,to_node_id) VALUES (%s,%s,%s,%s)",
                        (
                            vid + ":edge:" + str(index),
                            vid,
                            vid + ":" + edge["from"],
                            vid + ":" + edge["to"],
                        ),
                    )
                connection.execute(
                    "UPDATE business.workflow_template_versions SET status='PUBLISHED' WHERE id=%s",
                    (vid,),
                )
            for category, template in [
                ("SOFTWARE_SUPPORT", "tpl-cicd"),
                ("APPLICATION_ACCESS", "tpl-access"),
                ("DEVICE_PROVISIONING", "tpl-device"),
            ]:
                t = next(t for t in source["templates"] if t["id"] == template)
                connection.execute(
                    "INSERT INTO business.workflow_bindings(id,tenant_id,project_id,template_version_id,ticket_type,binding_version) VALUES (%s,%s,%s,%s,%s,1) ON CONFLICT DO NOTHING",
                    (
                        project + ":binding:" + category,
                        tenant,
                        project,
                        project + ":" + template + ":" + t["version"],
                        category,
                    ),
                )
            teams = {t["assignee"] for t in source["tickets"] if t["project"] == key}
            for index, team in enumerate(sorted(teams)):
                team_id = project + ":team:" + str(index)
                connection.execute(
                    "INSERT INTO business.teams(id,tenant_id,project_id,name) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                    (team_id, tenant, project, team),
                )
                connection.execute(
                    "INSERT INTO business.team_members(team_id,user_id) VALUES (%s,'demo-support') ON CONFLICT DO NOTHING",
                    (team_id,),
                )
            for ticket in (t for t in source["tickets"] if t["project"] == key):
                team_row = connection.execute(
                    "SELECT id FROM business.teams WHERE project_id=%s AND name=%s",
                    (project, ticket["assignee"]),
                ).fetchone()
                if team_row is None:
                    raise ValueError("Expected team fixture is missing")
                team_id = team_row[0]
                values = {
                    "id": "v12:" + ticket["id"],
                    "tenantId": tenant,
                    "projectId": project,
                    "requesterId": "demo-requester",
                    "type": ticket["type"],
                    "title": ticket["title"],
                    "description": ticket["description"],
                    "status": "OPEN",
                    "version": 1,
                    "correlationId": "v12:" + ticket["id"],
                    "ticket_key": ticket["id"],
                    "priority": ticket["priority"],
                    "assignee_team_id": team_id,
                    **{
                        field: ticket[field]
                        for field in [
                            "service",
                            "component",
                            "environment",
                            "impact",
                            "urgency",
                            "expected",
                            "actual",
                        ]
                    },
                    "affected_users": ticket["affected"],
                    "build_version": ticket["version"],
                    "first_observed_at": datetime.strptime(
                        ticket["firstSeen"],
                        "%Y-%m-%d %H:%M UTC" if " UTC" in ticket["firstSeen"] else "%b %d, %Y",
                    ).replace(tzinfo=UTC),
                    **{
                        field: Jsonb(ticket[field])
                        for field in ["reproduction", "acceptance", "tags"]
                    },
                }
                connection.execute(
                    sql.SQL(
                        "INSERT INTO business.tickets ({}) VALUES ({}) ON CONFLICT DO NOTHING"
                    ).format(
                        sql.SQL(",").join(map(sql.Identifier, values)),
                        sql.SQL(",").join(sql.Placeholder() for _ in values),
                    ),
                    list(values.values()),
                )
                # Enrich untouched v1 intakes; leave edited or started tickets intact.
                connection.execute(
                    "UPDATE business.tickets SET component=COALESCE(component,%s),urgency=COALESCE(urgency,%s),affected_users=COALESCE(affected_users,%s),first_observed_at=COALESCE(first_observed_at,%s),build_version=COALESCE(build_version,%s),version=version+1 WHERE id=%s AND status='OPEN' AND version=1 AND title=%s AND description=%s AND (component IS NULL OR urgency IS NULL OR affected_users IS NULL OR first_observed_at IS NULL OR build_version IS NULL)",
                    (
                        ticket["component"],
                        ticket["urgency"],
                        ticket["affected"],
                        values["first_observed_at"],
                        ticket["version"],
                        values["id"],
                        ticket["title"],
                        ticket["description"],
                    ),
                )
                connection.execute(
                    "INSERT INTO business.ticket_activity(id,tenant_id,project_id,ticket_id,actor_id,event_type,details,correlation_id) VALUES (%s,%s,%s,%s,'demo-support','Synthetic intake imported',%s,%s) ON CONFLICT DO NOTHING",
                    (
                        "v12:intake:" + ticket["id"],
                        tenant,
                        project,
                        "v12:" + ticket["id"],
                        Jsonb(
                            {
                                "dataset": "v12-wireframe",
                                "version": manifest["version"],
                                "sourceReference": ticket["sourceRef"],
                                "classification": "SYNTHETIC",
                            }
                        ),
                        "v12:" + ticket["id"],
                    ),
                )
            for provider in ["JIRA", "DOCUMENTS"]:
                connection.execute(
                    "INSERT INTO business.connectors(id,tenant_id,project_id,provider,mode,status,config) VALUES (%s,%s,%s,%s,'SIMULATED','SIMULATED',%s) ON CONFLICT DO NOTHING",
                    (
                        project + ":connector:" + provider.lower(),
                        tenant,
                        project,
                        provider,
                        Jsonb({"jiraProjectKey": key} if provider == "JIRA" else {}),
                    ),
                )
            connection.execute(
                "INSERT INTO business.audit_logs(id,tenant_id,project_id,actor_id,action,object_type,object_id,details,correlation_id) VALUES (%s,%s,%s,'demo-support','Engineering fixtures imported','dataset','v12-wireframe',%s,%s) ON CONFLICT DO NOTHING",
                (
                    project + ":seed:v" + manifest["version"],
                    tenant,
                    project,
                    Jsonb(
                        {
                            "version": manifest["version"],
                            "classification": "SYNTHETIC",
                            "articlesSha256": manifest["articles_sha256"],
                        }
                    ),
                    project + ":seed:v" + manifest["version"],
                ),
            )
            for ticket in (t for t in source["tickets"] if t["project"] == key):
                for related in ticket["related"]:
                    if any(t["id"] == related and t["project"] == key for t in source["tickets"]):
                        connection.execute(
                            "INSERT INTO business.ticket_links(ticket_id,related_ticket_id,relation_type) VALUES (%s,%s,'RELATED') ON CONFLICT DO NOTHING",
                            ("v12:" + ticket["id"], "v12:" + related),
                        )
            for source_row in (s for s in source["sources"] if s["project"] == key):
                sid = "v12:" + source_row["id"]
                sv = sid + ":2"
                connection.execute(
                    "INSERT INTO knowledge.sources(id,tenant_id,project_id,source_version,status,classification,checksum,name,type,owner_id) VALUES (%s,%s,%s,'2','APPROVED',%s,%s,%s,%s,'demo-support') ON CONFLICT DO NOTHING",
                    (
                        sid,
                        tenant,
                        project,
                        source_row["classification"].upper(),
                        canonical_hash(source_row)[7:],
                        source_row["name"],
                        source_row["type"],
                    ),
                )
                documents = [
                    {
                        "externalKey": article["id"],
                        "title": article["title"],
                        "content": articles[article["id"]],
                        "sourceUri": "synthetic://" + article["id"],
                    }
                    for article in source["knowledge"]
                    if article["project"] == key and article["source"] == source_row["name"]
                ]
                source_manifest = {"documents": documents}
                connection.execute(
                    "INSERT INTO knowledge.source_versions(id,tenant_id,project_id,source_id,source_version,status,classification,scope_hash,processing_authorized,manifest) VALUES (%s,%s,%s,%s,'2','PUBLISHED',%s,%s,true,%s) ON CONFLICT DO NOTHING",
                    (
                        sv,
                        tenant,
                        project,
                        sid,
                        source_row["classification"].upper(),
                        canonical_hash(
                            {
                                "manifest": source_manifest,
                                "classification": source_row["classification"].upper(),
                                "projectId": project,
                            }
                        ),
                        Jsonb(source_manifest),
                    ),
                )
                # Retire only the original fixture version, preserving immutable content and user edits.
                connection.execute(
                    "UPDATE knowledge.source_versions SET status='REVOKED' WHERE id=%s AND status='PUBLISHED' AND scope_hash=%s",
                    (sid + ":1", canonical_hash(source_row)),
                )
                for article in (
                    k
                    for k in source["knowledge"]
                    if k["project"] == key and k["source"] == source_row["name"]
                ):
                    did = "v12:knowledge:" + article["id"]
                    content = articles[article["id"]]
                    checksum = hashlib.sha256(content.encode()).hexdigest()
                    connection.execute(
                        "INSERT INTO knowledge.documents(id,tenant_id,project_id,source_id,source_version,classification,visibility_scope,content_sha256,source_uri,external_key,title,type,summary,tags) VALUES (%s,%s,%s,%s,'2',%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                        (
                            did,
                            tenant,
                            project,
                            sid,
                            source_row["classification"].upper(),
                            Jsonb({"projectId": project}),
                            checksum,
                            "synthetic://" + article["id"],
                            article["id"],
                            article["title"],
                            article["type"],
                            article["summary"],
                            Jsonb(article["tags"]),
                        ),
                    )
                    connection.execute(
                        "INSERT INTO knowledge.document_versions(id,document_id,source_version_id,content_hash,source_uri,visibility_scope) VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                        (
                            did + ":2",
                            did,
                            sv,
                            "sha256:" + checksum,
                            "synthetic://" + article["id"],
                            Jsonb({"projectId": project}),
                        ),
                    )
                    connection.execute(
                        "INSERT INTO knowledge.chunks(id,document_id,document_version_id,chunk_number,chunk_text,citation_locator,chunk_sha256) VALUES (%s,%s,%s,(SELECT COALESCE(max(chunk_number),-1)+1 FROM knowledge.chunks WHERE document_id=%s),%s,'document',%s) ON CONFLICT (id) DO NOTHING",
                        (did + ":chunk:2:0", did, did + ":2", did, content, checksum),
                    )
            for ticket in (t for t in source["tickets"] if t["project"] == key):
                for evidence in ticket["evidence"]:
                    connection.execute(
                        "INSERT INTO business.ticket_evidence(id,tenant_id,project_id,ticket_id,uploaded_by,title,kind,excerpt,classification,content_hash,scan_state) VALUES (%s,%s,%s,%s,'demo-requester',%s,%s,%s,'SYNTHETIC',%s,'VERIFIED') ON CONFLICT DO NOTHING",
                        (
                            "v12:" + evidence["id"],
                            tenant,
                            project,
                            "v12:" + ticket["id"],
                            evidence["title"],
                            evidence["kind"],
                            evidence["excerpt"],
                            "sha256:" + hashlib.sha256(evidence["excerpt"].encode()).hexdigest(),
                        ),
                    )
        apply_request_fixtures(connection, environment)
    return {
        "status": "applied",
        "projects": 2,
        "templates": 16,
        "tickets": len(source["tickets"]),
        "knowledgeDocuments": len(articles),
        "connectors": 4,
        "classification": "SYNTHETIC",
        "datasetVersion": "3",
        "execution": "not-started",
        "environment": environment,
    }


def verify_workspace(connection: psycopg.Connection[Any]) -> dict[str, Any]:
    """Verify persisted fixture coverage without assuming that users left drafts unchanged."""
    expected = {
        "tickets": ("business.tickets", "v12:%", 60),
        "templates": ("business.workflow_template_versions", "project-%:tpl-%", 16),
        "knowledgeDocuments": ("knowledge.document_versions", "v12:knowledge:%:2", 13),
        "connectors": ("business.connectors", "project-%:connector:%", 4),
    }
    counts = {}
    for label, (table, pattern, minimum) in expected.items():
        result = connection.execute(
            sql.SQL("SELECT count(*) FROM {} WHERE id LIKE %s").format(
                sql.Identifier(*table.split("."))
            ),
            (pattern,),
        ).fetchone()
        count = int(result[0]) if result else 0
        if count < minimum:
            raise ValueError(f"Workspace seed is incomplete: {label}={count}, expected {minimum}")
        counts[label] = count
    return {"status": "verified", "classification": "SYNTHETIC", "records": counts}
