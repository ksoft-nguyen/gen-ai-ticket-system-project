"""SQL-scoped lexical/exact-vector fusion; indexes are replaceable projections."""

from typing import Any

import psycopg
from psycopg.rows import dict_row

from app.embeddings.embedding_provider import Embedder
from app.safety import redact
from app.schemas.workflow_schemas import AiFailure, Evidence, Task


class PostgresRetriever:
    def __init__(self, url: str, embedder: Embedder | None = None):
        self.url, self.embedder = url, embedder

    async def related(self, task: Task) -> list[dict[str, object]]:
        return await rank_related(task, self.embedder)

    async def retrieve(self, task: Task, query: str) -> tuple[list[Evidence], str]:
        allowed = [e.evidence_id for e in task.evidence if e.kind == "knowledge"]
        if not allowed:
            return [], "No approved source found"
        async with await psycopg.AsyncConnection.connect(self.url, row_factory=dict_row) as c:
            lexical = await (
                await c.execute(
                    (
                        """
SELECT *, ts_rank_cd(to_tsvector('english', chunk_text), websearch_to_tsquery('english',
%s)) AS score FROM knowledge.ai_search_chunks WHERE tenant_id=%s AND project_id=%s AND
id=ANY(%s) AND to_tsvector('english', chunk_text) @@ websearch_to_tsquery('english', %s)
ORDER BY score DESC, id LIMIT 20
"""
                    ),
                    (query, task.tenant_id, task.project_id, allowed, query),
                )
            ).fetchall()
            vector_rows: list[dict[str, Any]] = []
            mode = "lexical"
            if self.embedder:
                try:
                    embedding = (await self.embedder.embed([query]))[0]
                    vector_rows = await (
                        await c.execute(
                            (
                                """
SELECT s.*, 1-(e.embedding OPERATOR(extensions.<=>) %s::extensions.vector) AS score FROM
knowledge.ai_search_chunks s JOIN knowledge.chunk_embeddings e ON e.chunk_id=s.id WHERE
s.tenant_id=%s AND s.project_id=%s AND s.id=ANY(%s) AND e.embedding_model=%s AND
e.vector_version='ai-mvp-v1' ORDER BY e.embedding OPERATOR(extensions.<=>)
%s::extensions.vector, s.id LIMIT 20
"""
                            ),
                            (
                                str(embedding),
                                task.tenant_id,
                                task.project_id,
                                allowed,
                                self.embedder.model,
                                str(embedding),
                            ),
                        )
                    ).fetchall()
                    if vector_rows:
                        mode = "hybrid-rrf"
                except AiFailure:
                    mode = "lexical-fallback: embedding unavailable"
            scores: dict[str, float] = {}
            candidates: dict[str, dict[str, Any]] = {}
            for ranking in [lexical, vector_rows]:
                for rank, hit in enumerate(ranking, 1):
                    scores[hit["id"]] = scores.get(hit["id"], 0) + 1 / (60 + rank)
                    candidates[hit["id"]] = hit
            selected = sorted(scores, key=lambda identity: (-scores[identity], identity))[:20]
            return [
                Evidence(
                    evidence_id=h["id"],
                    source_id=h["source_id"],
                    source_version=h["source_version"],
                    title=h["title"],
                    excerpt=redact(h["chunk_text"][:4000]),
                    content_hash="sha256:" + h["chunk_sha256"],
                    classification=h["classification"],
                    kind="knowledge",
                )
                for h in [candidates[i] for i in selected]
            ], mode


async def rank_related(task: Task, embedder: Embedder | None) -> list[dict[str, object]]:
    candidates = task.similar_tickets[:20]
    if not candidates:
        return []
    lexical = sorted(candidates, key=lambda c: -float(str(c.get("score", 0))))
    ranks = {str(c["ticket_id"]): 1 / (60 + i) for i, c in enumerate(lexical, 1)}
    methods = ["lexical"]
    if embedder:
        try:
            vectors = await embedder.embed(
                [str(task.ticket.get("title", ""))] + [str(c["title"]) for c in candidates]
            )
            semantic = sorted(
                zip(candidates, vectors[1:], strict=True),
                key=lambda pair: -sum(a * b for a, b in zip(vectors[0], pair[1], strict=True)),
            )
            for i, (candidate, _) in enumerate(semantic, 1):
                ranks[str(candidate["ticket_id"])] += 1 / (60 + i)
            methods.append("synthetic-vector" if embedder.mock else "vector")
        except AiFailure:
            methods.append("vector-unavailable")
    return [
        dict(c, relation="POSSIBLE_RELATED", retrieval_methods=methods, review_required=True)
        for c in sorted(candidates, key=lambda c: -ranks[str(c["ticket_id"])])[:5]
    ]
