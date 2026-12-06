"""Restricted AI-owned execution checkpoints. No business table access."""

import hashlib
import json
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

from app.plugins.employee_copilot.copilot_graph import EmployeeCopilotGraph
from app.schemas.copilot_schemas import CopilotRequest


class CopilotCheckpointStore:
    def __init__(self, url: str) -> None:
        self.url = url

    async def execute(
        self, request: CopilotRequest, graph: EmployeeCopilotGraph
    ) -> dict[str, object]:
        fingerprint = hashlib.sha256(request.model_dump_json().encode()).hexdigest()
        claim = str(uuid4())
        async with await psycopg.AsyncConnection.connect(self.url, row_factory=dict_row) as db:
            await db.execute("DELETE FROM ai.copilot_checkpoints WHERE expires_at<now()")
            await db.execute(
                (
                    "INSERT INTO "
                    "ai.copilot_checkpoints(run_id,tenant_id,project_id,input_hash,state) "
                    "VALUES (%s,%s,%s,%s,'RUNNING') ON CONFLICT DO NOTHING"
                ),
                (request.execution_id, request.tenant_id, request.project_id, fingerprint),
            )
            record = await (
                await db.execute(
                    "SELECT * FROM ai.copilot_checkpoints WHERE run_id=%s FOR UPDATE",
                    (request.execution_id,),
                )
            ).fetchone()
            if record is None or (
                record["tenant_id"],
                record["project_id"],
                record["input_hash"],
            ) != (request.tenant_id, request.project_id, fingerprint):
                raise ValueError("run_scope_conflict")
            if record["result"] is not None:
                return dict(record["result"])
            updated = await db.execute(
                (
                    "UPDATE ai.copilot_checkpoints SET "
                    "state='RUNNING',claim_id=%s,lease_until=now()+interval '75 "
                    "seconds',checkpoint=%s::jsonb WHERE run_id=%s AND (lease_until IS NULL "
                    "OR lease_until<now())"
                ),
                (
                    claim,
                    json.dumps(
                        {
                            "phase": "authorized_input_loaded",
                            "conversation_id": request.conversation_id,
                        }
                    ),
                    request.execution_id,
                ),
            )
            if updated.rowcount != 1:
                raise ValueError("run_busy")
        try:
            result = await graph.execute(request)
            async with await psycopg.AsyncConnection.connect(self.url) as db:
                saved = await db.execute(
                    (
                        "UPDATE ai.copilot_checkpoints SET "
                        "result=%s::jsonb,checkpoint=%s::jsonb,state='COMPLETE',lease_until=NULL "
                        "WHERE run_id=%s AND claim_id=%s AND result IS NULL"
                    ),
                    (
                        json.dumps(result),
                        json.dumps(
                            {
                                "phase": "grounding_validated",
                                "conversation_id": request.conversation_id,
                            }
                        ),
                        request.execution_id,
                        claim,
                    ),
                )
                if saved.rowcount != 1:
                    raise ValueError("claim_lost")
            return result
        except Exception:
            async with await psycopg.AsyncConnection.connect(self.url) as db:
                await db.execute(
                    (
                        "UPDATE ai.copilot_checkpoints SET "
                        "state='FAILED',error_code='MODEL_UNAVAILABLE',lease_until=NULL WHERE "
                        "run_id=%s AND claim_id=%s AND result IS NULL"
                    ),
                    (request.execution_id, claim),
                )
            raise

    async def forget(self, tenant: str, project: str, conversation: str) -> None:
        async with await psycopg.AsyncConnection.connect(self.url) as db:
            await db.execute(
                (
                    "DELETE FROM ai.copilot_checkpoints WHERE tenant_id=%s AND project_id=%s "
                    "AND checkpoint->>'conversation_id'=%s"
                ),
                (tenant, project, conversation),
            )
