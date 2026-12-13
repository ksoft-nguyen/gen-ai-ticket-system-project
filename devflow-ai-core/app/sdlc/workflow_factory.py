"""Composition root for the durable, server-authorized AI step executor."""

from app.config.settings import MvpSettings
from app.embeddings.embedding_provider import Embedder
from app.retrieval.chroma_vector_store import ChromaVectorStore
from app.retrieval.postgres_retriever import PostgresRetriever
from app.sdlc.business_api_client import AuthorizedClient
from app.sdlc.model_gateway import LangChainModelGateway, MockModelGateway
from app.sdlc.step_run_repository import RunStore
from app.sdlc.workflow_artifacts import LocalStore, S3Store
from app.sdlc.workflow_graph import BoundedSdlcGraph
from app.sdlc.workflow_runner import SdlcRunner


def build_sdlc(*, database_url: str, business_url: str, token: str, cfg: MvpSettings) -> SdlcRunner:
    key = cfg.provider_key.get_secret_value() if cfg.provider_key else None
    gateway = (
        MockModelGateway()
        if cfg.sdlc_provider == "mock"
        else LangChainModelGateway(
            key=key or "",
            model=cfg.model,
            base_url=cfg.provider_url,
            timeout=cfg.provider_timeout_seconds,
            max_retries=cfg.provider_max_retries,
        )
    )
    embedder = Embedder(
        key=key,
        model=cfg.embedding_model,
        base_url=cfg.provider_url,
        mock=cfg.sdlc_provider == "mock",
    )
    vector_store = ChromaVectorStore(cfg.chroma_host, cfg.chroma_port)
    close_callbacks = [embedder.aclose]
    if isinstance(gateway, LangChainModelGateway):
        close_callbacks.append(gateway.aclose)
    artifacts = LocalStore(cfg.artifact_root)
    if cfg.artifact_backend == "s3":
        import boto3  # type: ignore[import-untyped]
        from botocore.config import Config  # type: ignore[import-untyped]

        store = S3Store(
            boto3.client(
                "s3",
                endpoint_url=cfg.s3_endpoint,
                config=Config(
                    signature_version="s3v4",
                    retries={"max_attempts": 3},
                    connect_timeout=5,
                    read_timeout=20,
                ),
            ),
            cfg.artifact_bucket,
        )
        return SdlcRunner(
            close_callbacks=tuple(close_callbacks),
            graph=BoundedSdlcGraph(),
            store=RunStore(database_url),
            gateway=gateway,
            artifacts=store,
            client=AuthorizedClient(business_url, token),
            retriever=PostgresRetriever(database_url, embedder, vector_store),
        )
    return SdlcRunner(
        close_callbacks=tuple(close_callbacks),
        graph=BoundedSdlcGraph(),
        store=RunStore(database_url),
        gateway=gateway,
        artifacts=artifacts,
        client=AuthorizedClient(business_url, token),
        retriever=PostgresRetriever(database_url, embedder, vector_store),
    )
