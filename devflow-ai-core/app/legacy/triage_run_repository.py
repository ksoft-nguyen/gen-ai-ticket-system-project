import psycopg
from psycopg.rows import dict_row

from app.schemas.legacy_triage_schemas import AiResult


class RunRepository:
    def __init__(self, url: str) -> None:
        self.url = url

    async def get(self, attempt_id: str) -> AiResult | None:
        async with await psycopg.AsyncConnection.connect(self.url, row_factory=dict_row) as conn:
            row = await (
                await conn.execute(
                    "SELECT result FROM ai.runs WHERE attempt_id = %s",
                    (attempt_id,),
                )
            ).fetchone()
            return AiResult.model_validate(row["result"]) if row else None

    async def save(self, attempt_id: str, result: AiResult) -> AiResult:
        async with await psycopg.AsyncConnection.connect(self.url, row_factory=dict_row) as conn:
            await conn.execute(
                "INSERT INTO ai.runs(attempt_id, result) VALUES (%s, %s::jsonb) "
                "ON CONFLICT (attempt_id) DO NOTHING",
                (attempt_id, result.model_dump_json()),
            )
        saved = await self.get(attempt_id)
        if saved is None:
            raise RuntimeError("Durable result missing")
        return saved

    async def ready(self) -> None:
        async with await psycopg.AsyncConnection.connect(self.url, connect_timeout=3) as conn:
            row = await (
                await conn.execute(
                    "SELECT release FROM db_migration.schema_releases "
                    "ORDER BY applied_at DESC, release DESC LIMIT 1"
                )
            ).fetchone()
            if row != ("data-v0.1.0",):
                raise RuntimeError("Unsupported data release")
            await conn.execute("SELECT 1 FROM ai.runs LIMIT 1")
