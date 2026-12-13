"""Small Chroma HTTP adapter. Embeddings are always supplied by DevFlow."""

import asyncio
from collections.abc import Sequence
from typing import Any

import chromadb


class ChromaVectorStore:
    def __init__(self, host: str, port: int, collection_name: str = "published_knowledge_chunks"):
        self._host = host
        self._port = port
        self._collection_name = collection_name

    def _collection(self) -> Any:
        client = chromadb.HttpClient(host=self._host, port=self._port)
        return client.get_or_create_collection(
            name=self._collection_name,
            metadata={"hnsw:space": "cosine", "devflow:index_version": "ai-mvp-v1"},
            embedding_function=None,
        )

    async def upsert(
        self,
        ids: Sequence[str],
        documents: Sequence[str],
        embeddings: Sequence[Sequence[float]],
        metadatas: Sequence[dict[str, str]],
    ) -> None:
        if not ids:
            return
        await asyncio.to_thread(
            lambda: self._collection().upsert(
                ids=list(ids),
                documents=list(documents),
                embeddings=[list(v) for v in embeddings],
                metadatas=list(metadatas),
            )
        )

    async def query(
        self, embedding: Sequence[float], *, tenant_id: str, project_id: str, limit: int
    ) -> list[tuple[str, float]]:
        result = await asyncio.to_thread(
            lambda: self._collection().query(
                query_embeddings=[list(embedding)],
                n_results=limit,
                where={
                    "$and": [
                        {"tenant_id": {"$eq": tenant_id}},
                        {"project_id": {"$eq": project_id}},
                        {"vector_version": {"$eq": "ai-mvp-v1"}},
                    ]
                },
                include=["distances"],
            )
        )
        ids = result.get("ids", [[]])[0]
        distances = result.get("distances", [[]])[0]
        return [
            (str(identity), float(distance))
            for identity, distance in zip(ids, distances, strict=True)
        ]

    async def indexed_for_model(self, ids: Sequence[str], model: str) -> set[str]:
        if not ids:
            return set()
        result = await asyncio.to_thread(
            lambda: self._collection().get(ids=list(ids), include=["metadatas"])
        )
        return {
            str(identity)
            for identity, metadata in zip(
                result.get("ids", []), result.get("metadatas", []), strict=True
            )
            if metadata and metadata.get("embedding_model") == model
        }

    async def ids_for_scope(self, tenant_id: str, projects: Sequence[str]) -> set[str]:
        result = await asyncio.to_thread(
            lambda: self._collection().get(
                where={
                    "$and": [
                        {"tenant_id": {"$eq": tenant_id}},
                        {"project_id": {"$in": list(projects)}},
                    ]
                },
                include=[],
            )
        )
        return {str(identity) for identity in result.get("ids", [])}

    async def delete(self, ids: Sequence[str]) -> None:
        if ids:
            await asyncio.to_thread(lambda: self._collection().delete(ids=list(ids)))

    async def heartbeat(self) -> None:
        await asyncio.to_thread(lambda: self._collection().count())
