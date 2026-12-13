"""Replaceable embedding projection over published, governed document chunks."""

import asyncio
import signal

from app.config.settings import MvpSettings
from app.embeddings.embedding_provider import Embedder
from app.pipelines.knowledge_index_pipeline import index_published
from app.retrieval.chroma_vector_store import ChromaVectorStore
from app.workers.health_server import start_health_server


async def main() -> None:
    cfg = MvpSettings()
    import os

    url = os.environ.get("KNOWLEDGE_DATABASE_URL")
    if not url:
        raise ValueError("Ingestion requires its separate knowledge runtime role")
    embedder = Embedder(
        key=cfg.provider_key.get_secret_value() if cfg.provider_key else None,
        model=cfg.embedding_model,
        base_url=cfg.provider_url,
        mock=cfg.sdlc_provider == "mock",
    )
    stop = asyncio.Event()
    vectors = ChromaVectorStore(cfg.chroma_host, cfg.chroma_port)
    for sig in [signal.SIGINT, signal.SIGTERM]:
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)
    ready_state = True

    async def ready() -> None:
        if not ready_state:
            raise RuntimeError("Index projection unavailable")

    health = await start_health_server(ready)
    try:
        while not stop.is_set():
            try:
                await index_published(
                    url,
                    cfg.tenant_id,
                    cfg.allowed_projects.split(","),
                    embedder,
                    vectors,
                )
                ready_state = True
            except Exception:
                ready_state = False
            try:
                await asyncio.wait_for(stop.wait(), timeout=5)
            except TimeoutError:
                pass
    finally:
        await embedder.aclose()
        health.close()
        await health.wait_closed()


if __name__ == "__main__":
    asyncio.run(main())
