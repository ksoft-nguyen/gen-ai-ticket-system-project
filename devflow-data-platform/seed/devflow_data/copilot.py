"""Pinned synthetic personal conversations. Never overwrite a user's existing history."""

import hashlib
import json
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from devflow_data.validators import root


def apply_copilot(connection: psycopg.Connection[Any], environment: str) -> dict[str, Any]:
    if environment not in {"local", "ci", "demo"}:
        raise ValueError("Synthetic Copilot fixtures are restricted to local/ci/demo")
    folder = root() / "datasets/synthetic/copilot"
    manifest = json.loads((folder / "manifest.json").read_text())
    for name, expected in manifest["files"].items():
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != expected:
            raise ValueError("Copilot fixture checksum mismatch")
    specs = json.loads((folder / "conversation-history.json").read_text())
    count = 0
    with connection.transaction():
        connection.execute("SELECT pg_advisory_xact_lock(2026120501)")
        for spec in specs:
            project = spec["project_id"]
            article = connection.execute(
                "SELECT d.id,d.source_id,d.title,v.id,c.id,c.chunk_text FROM knowledge.documents d JOIN knowledge.document_versions v ON v.document_id=d.id JOIN knowledge.chunks c ON c.document_version_id=v.id JOIN knowledge.source_versions s ON s.id=v.source_version_id WHERE d.project_id=%s AND d.external_key=%s AND s.status='PUBLISHED' ORDER BY v.created_at DESC LIMIT 1",
                (project, spec["article"]),
            ).fetchone()
            if not article:
                raise ValueError("Seed the approved v12 knowledge before Copilot fixtures")
            for (owner,) in connection.execute(
                'SELECT "userId" FROM business.memberships WHERE "projectId"=%s AND status=\'ACTIVE\'',
                (project,),
            ).fetchall():
                identity = f"copilot-v1:{project}:{owner}:{spec['key']}"
                connection.execute(
                    "INSERT INTO business.copilot_conversations(id,tenant_id,project_id,owner_user_id,title) VALUES (%s,'demo-tenant',%s,%s,%s) ON CONFLICT DO NOTHING",
                    (identity, project, owner, spec["title"]),
                )
                citation = {
                    "id": article[4],
                    "kind": "knowledge",
                    "document_id": article[0],
                    "source_id": article[1],
                    "document_version_id": article[3],
                    "chunk_id": article[4],
                    "title": article[2],
                    "source_version": "2",
                }
                answer = {
                    "answer_markdown": spec["answer"],
                    "answer_kind": "evidence_guidance",
                    "citations": [citation],
                    "unverified_hypotheses": [],
                    "suggested_actions": [],
                    "execution_mode": "SIMULATED",
                }
                connection.execute(
                    "INSERT INTO business.copilot_messages(id,conversation_id,role,text,created_at,correlation_id) VALUES (%s,%s,'user',%s,now()-interval '1 second','synthetic-copilot-seed') ON CONFLICT DO NOTHING",
                    (identity + ":user", identity, spec["question"]),
                )
                connection.execute(
                    "INSERT INTO business.copilot_messages(id,conversation_id,role,text,answer,correlation_id) VALUES (%s,%s,'assistant',%s,%s,'synthetic-copilot-seed') ON CONFLICT DO NOTHING",
                    (identity + ":answer", identity, spec["answer"], Jsonb(answer)),
                )
                connection.execute(
                    "INSERT INTO business.copilot_citations(id,answer_message_id,evidence_id,kind,reference) VALUES (%s,%s,%s,'knowledge',%s) ON CONFLICT DO NOTHING",
                    (identity + ":citation", identity + ":answer", article[4], Jsonb(citation)),
                )
                count += 1
    return {
        "status": "applied",
        "dataset": "employee-copilot-v1",
        "classification": "SYNTHETIC",
        "conversations": count,
    }
