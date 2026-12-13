"""PostgreSQL-authorized lexical retrieval fused with scoped Chroma vector results."""

from typing import Any

import psycopg
from psycopg.rows import dict_row

from app.embeddings.embedding_provider import Embedder
from app.retrieval.chroma_vector_store import ChromaVectorStore
from app.safety import redact
from app.schemas.workflow_schemas import AiFailure, Evidence, Task


class PostgresRetriever:
    def __init__(
        self,
        url: str,
        embedder: Embedder | None = None,
        vectors: ChromaVectorStore | None = None,
    ):
        self.url, self.embedder, self.vectors = url, embedder, vectors

    async def related(self, task: Task) -> list[dict[str, object]]:
        return await rank_related(task, self.embedder)

    async def ready(self) -> None:
        if self.vectors:
            await self.vectors.heartbeat()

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
            if self.embedder and self.vectors:
                try:
                    embedding = (await self.embedder.embed([query]))[0]
                    vector_hits = await self.vectors.query(
                        embedding,
                        tenant_id=task.tenant_id,
                        project_id=task.project_id,
                        limit=20,
                    )
                    vector_ids = [identity for identity, _ in vector_hits if identity in allowed]
                    if vector_ids:
                        vector_rows = await (
                            await c.execute(
                                """
SELECT * FROM knowledge.ai_search_chunks
WHERE tenant_id=%s AND project_id=%s AND id=ANY(%s)
""",
                                (task.tenant_id, task.project_id, vector_ids),
                            )
                        ).fetchall()
                        by_id = {row["id"]: row for row in vector_rows}
                        vector_rows = [
                            by_id[identity] for identity in vector_ids if identity in by_id
                        ]
                    if vector_hits:
                        mode = "hybrid-rrf"
                except AiFailure:
                    mode = "lexical-fallback: embedding unavailable"
                except Exception:
                    mode = "lexical-fallback: vector store unavailable"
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
        dict(
            c,
            relation="POSSIBLE_RELATED",
            retrieval_methods=methods,
            review_required=True,
        )
        for c in sorted(candidates, key=lambda c: -ranks[str(c["ticket_id"])])[:5]
    ]
