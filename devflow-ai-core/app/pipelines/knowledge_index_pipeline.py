"""Offline published-chunk embedding projection; Data Platform owns the schema."""

import psycopg
from psycopg.rows import dict_row

from app.embeddings.embedding_provider import Embedder


async def index_published(url: str, tenant: str, projects: list[str], embedder: Embedder) -> int:
    async with await psycopg.AsyncConnection.connect(url, row_factory=dict_row) as c:
        chunks = await (
            await c.execute(
                (
                    """
SELECT r.id, r.chunk_text FROM knowledge.ai_search_chunks r WHERE r.tenant_id=%s AND
r.project_id=ANY(%s) AND NOT EXISTS(SELECT 1 FROM knowledge.chunk_embeddings e WHERE
e.chunk_id=r.id AND e.embedding_model=%s AND e.vector_version='ai-mvp-v1') ORDER BY r.id
LIMIT 50
"""
                ),
                (tenant, projects, embedder.model),
            )
        ).fetchall()
        if not chunks:
            return 0
        vectors = await embedder.embed([row["chunk_text"][:10000] for row in chunks])
        for chunk, vector in zip(chunks, vectors, strict=True):
            # A publication can be revoked during embedding; recheck eligibility before insert.
            await c.execute(
                (
                    """
INSERT INTO knowledge.chunk_embeddings(chunk_id, embedding_model, embedding_dimension,
vector_version, embedding) SELECT %s, %s, 1536, 'ai-mvp-v1', %s::extensions.vector WHERE
EXISTS(SELECT 1 FROM knowledge.ai_search_chunks WHERE id=%s AND tenant_id=%s AND
project_id=ANY(%s)) ON CONFLICT DO NOTHING
"""
                ),
                (chunk["id"], embedder.model, str(vector), chunk["id"], tenant, projects),
            )
        return len(chunks)
