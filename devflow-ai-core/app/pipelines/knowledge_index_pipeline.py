"""Project published, PostgreSQL-authorized chunks and embeddings into Chroma."""

import psycopg
from psycopg.rows import dict_row

from app.embeddings.embedding_provider import Embedder
from app.retrieval.chroma_vector_store import ChromaVectorStore


async def index_published(
    url: str,
    tenant: str,
    projects: list[str],
    embedder: Embedder,
    vectors: ChromaVectorStore,
) -> int:
    async with await psycopg.AsyncConnection.connect(url, row_factory=dict_row) as c:
        active = await (
            await c.execute(
                """
SELECT id FROM knowledge.ai_search_chunks WHERE tenant_id=%s AND project_id=ANY(%s)
""",
                (tenant, projects),
            )
        ).fetchall()
        active_ids = {str(row["id"]) for row in active}
        stored_ids = await vectors.ids_for_scope(tenant, projects)
        # Remove vectors for revoked/unpublished source versions from the live projection.
        await vectors.delete(sorted(stored_ids - active_ids))
        compatible_ids = await vectors.indexed_for_model(sorted(active_ids), embedder.model)
        pending_ids = sorted(active_ids - compatible_ids)[:50]
        if not pending_ids:
            return 0
        pending = await (
            await c.execute(
                """
SELECT id, chunk_text, tenant_id, project_id, source_id, source_version,
       source_version_id, title, classification
FROM knowledge.ai_search_chunks WHERE tenant_id=%s AND project_id=ANY(%s) AND id=ANY(%s)
ORDER BY id
""",
                (tenant, projects, pending_ids),
            )
        ).fetchall()
        if not pending:
            return 0
        embeddings = await embedder.embed([row["chunk_text"][:10000] for row in pending])
        # Recheck every chunk against the governed view immediately before projection so revoked
        # or unpublished source versions are never newly indexed.
        active = await (
            await c.execute(
                """
SELECT id FROM knowledge.ai_search_chunks
WHERE tenant_id=%s AND project_id=ANY(%s) AND id=ANY(%s)
""",
                (tenant, projects, [row["id"] for row in pending]),
            )
        ).fetchall()
        active_ids = {str(row["id"]) for row in active}
        accepted = [
            (row, embedding)
            for row, embedding in zip(pending, embeddings, strict=True)
            if str(row["id"]) in active_ids
        ]
        if not accepted:
            return 0
        await vectors.upsert(
            [str(row["id"]) for row, _ in accepted],
            [row["chunk_text"][:10000] for row, _ in accepted],
            [embedding for _, embedding in accepted],
            [
                {
                    "tenant_id": str(row["tenant_id"]),
                    "project_id": str(row["project_id"]),
                    "source_id": str(row["source_id"]),
                    "source_version": str(row["source_version"]),
                    "source_version_id": str(row["source_version_id"]),
                    "title": str(row["title"]),
                    "classification": str(row["classification"]),
                    "embedding_model": embedder.model,
                    "vector_version": "ai-mvp-v1",
                }
                for row, _ in accepted
            ],
        )
        return len(accepted)
