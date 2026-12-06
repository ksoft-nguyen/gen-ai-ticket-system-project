import json
from typing import Any
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

from app.schemas.workflow_schemas import AiFailure, Analysis, Task


class RunStore:
    def __init__(self, url: str):
        self.url = url

    async def ready(self) -> None:
        async with await psycopg.AsyncConnection.connect(self.url, connect_timeout=3) as c:
            if not await (
                await c.execute(
                    "SELECT 1 FROM db_migration.schema_capabilities WHERE name='ai-mvp-v1'"
                )
            ).fetchone():
                raise AiFailure("DATA_CAPABILITY_MISSING")

    async def get(self, attempt_id: str) -> dict[str, Any] | None:
        async with await psycopg.AsyncConnection.connect(self.url, row_factory=dict_row) as c:
            return await (
                await c.execute("SELECT * FROM ai.step_runs WHERE attempt_id=%s", (attempt_id,))
            ).fetchone()

    async def claim(
        self, attempt_id: str, tenant: str, project: str, input_hash: str
    ) -> str | None:
        claim = str(uuid4())
        async with await psycopg.AsyncConnection.connect(self.url, row_factory=dict_row) as c:
            await c.execute(
                (
                    """
INSERT INTO ai.step_runs(attempt_id, tenant_id, project_id, input_hash, state) VALUES
(%s, %s, %s, %s, 'RUNNING') ON CONFLICT DO NOTHING
"""
                ),
                (attempt_id, tenant, project, input_hash),
            )
            existing = await (
                await c.execute(
                    "SELECT * FROM ai.step_runs WHERE attempt_id=%s FOR UPDATE", (attempt_id,)
                )
            ).fetchone()
            if not existing or (
                existing["tenant_id"],
                existing["project_id"],
                existing["input_hash"],
            ) != (tenant, project, input_hash):
                raise AiFailure("ATTEMPT_SCOPE_CONFLICT")
            if existing["result"] is not None:
                return None
            if existing["cancel_requested"]:
                raise AiFailure("CANCELLED")
            record = await (
                await c.execute(
                    (
                        """
UPDATE ai.step_runs SET claim_id=%s, lease_until=now()+interval '330 seconds',
state='RUNNING', retry_count=retry_count+1, updated_at=now() WHERE attempt_id=%s AND
retry_count<5 AND (lease_until IS NULL OR lease_until<now()) RETURNING attempt_id
"""
                    ),
                    (claim, attempt_id),
                )
            ).fetchone()
            if not record:
                raise AiFailure("ATTEMPT_BUSY", retryable=True)
        return claim

    async def save_checkpoint(
        self,
        attempt_id: str,
        claim_id: str,
        report: Analysis,
        usage: dict[str, object],
        task: Task,
        retrieval_mode: str,
    ) -> None:
        async with await psycopg.AsyncConnection.connect(self.url) as c:
            result = await c.execute(
                (
                    """
UPDATE ai.step_runs SET checkpoint=%s::jsonb WHERE attempt_id=%s AND claim_id=%s AND
result IS NULL AND NOT cancel_requested
"""
                ),
                (
                    json.dumps(
                        {
                            "report": report.model_dump(),
                            "usage": usage,
                            "context": task.model_dump(exclude={"scope_ref"}),
                            "retrieval_mode": retrieval_mode,
                        }
                    ),
                    attempt_id,
                    claim_id,
                ),
            )
            if result.rowcount != 1:
                raise AiFailure(
                    "CANCELLED" if await self.is_cancelled(attempt_id) else "CLAIM_LOST"
                )

    async def finish(
        self, attempt_id: str, claim_id: str, result: dict[str, object], manifest: dict[str, object]
    ) -> None:
        async with await psycopg.AsyncConnection.connect(self.url) as c:
            saved = await c.execute(
                (
                    """
UPDATE ai.step_runs SET result=%s::jsonb, manifest=%s::jsonb, state='REVIEW_READY',
lease_until=NULL, error_code=NULL, updated_at=now() WHERE attempt_id=%s AND claim_id=%s
AND result IS NULL AND NOT cancel_requested
"""
                ),
                (json.dumps(result), json.dumps(manifest), attempt_id, claim_id),
            )
            if saved.rowcount != 1:
                raise AiFailure(
                    "CANCELLED" if await self.is_cancelled(attempt_id) else "CLAIM_LOST"
                )

    async def submitted(self, attempt_id: str) -> None:
        async with await psycopg.AsyncConnection.connect(self.url) as c:
            await c.execute(
                "UPDATE ai.step_runs SET submitted_at=now() WHERE attempt_id=%s", (attempt_id,)
            )

    async def fail(self, attempt_id: str, claim_id: str, code: str) -> None:
        async with await psycopg.AsyncConnection.connect(self.url) as c:
            await c.execute(
                (
                    """
UPDATE ai.step_runs SET state=CASE WHEN %s='CANCELLED' THEN 'CANCELLED' ELSE 'FAILED' END,
error_code=%s, lease_until=NULL WHERE
attempt_id=%s AND claim_id=%s AND result IS NULL
"""
                ),
                (code, code, attempt_id, claim_id),
            )

    async def cancel(self, attempt_id: str) -> bool:
        async with await psycopg.AsyncConnection.connect(self.url) as c:
            result = await c.execute(
                (
                    "UPDATE ai.step_runs SET cancel_requested=true WHERE attempt_id=%s"
                    " AND result IS NULL"
                ),
                (attempt_id,),
            )
            return result.rowcount == 1

    async def is_cancelled(self, attempt_id: str) -> bool:
        record = await self.get(attempt_id)
        return bool(record and record["cancel_requested"])

    async def invocation(self, attempt_id: str, usage: dict[str, object]) -> None:
        async with await psycopg.AsyncConnection.connect(self.url) as c:
            await c.execute(
                (
                    """
INSERT INTO ai.model_invocations(id, attempt_id, capability, provider, model,
prompt_version, input_tokens, output_tokens, duration_ms, estimated_cost_usd) VALUES
(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
"""
                ),
                (
                    str(uuid4()),
                    attempt_id,
                    "sdlc-analysis",
                    usage["provider"],
                    usage["model"],
                    usage["prompt_version"],
                    usage.get("input_tokens"),
                    usage.get("output_tokens"),
                    usage["duration_ms"],
                    usage.get("estimated_cost_usd"),
                ),
            )
