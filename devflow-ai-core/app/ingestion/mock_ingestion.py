from app.ingestion.ingestion_contracts import RawDocument, SourceManifest
from app.ingestion.source_ingestion import IngestSource
from app.retrieval import InMemoryKnowledgeIndex, SourcePolicy
from app.shared import ActorScope


class MockSourceConnector:
    """Exact-key mock content; locators never trigger network or filesystem access."""

    def __init__(self, documents: dict[tuple[str, str], str]) -> None:
        self._documents = dict(documents)
        self.fetch_count = 0

    async def fetch(self, manifest: SourceManifest) -> RawDocument:
        self.fetch_count += 1
        try:
            return RawDocument(self._documents[(manifest.source_id, manifest.source_version)])
        except KeyError as exc:
            raise ValueError("mock_source_not_found") from exc


async def run_mock_ingestion() -> dict[str, object]:
    scope = ActorScope(
        "tenant-demo",
        "project-demo",
        "ingestion-demo",
        "ingestion-scope",
        frozenset({"knowledge.read", "ingestion.write"}),
        frozenset({"demo-policy"}),
    )
    index = InMemoryKnowledgeIndex(
        (SourcePolicy("demo-policy", scope.tenant_id, scope.project_id, "v1"),)
    )
    connector = MockSourceConnector(
        {
            (
                "demo-policy",
                "v1",
            ): "Synthetic evidence requires human review. Contact reviewer@example.test."
        }
    )
    usecase = IngestSource(connector, index)
    manifest = SourceManifest(
        "demo-policy", "v1", scope.tenant_id, scope.project_id, "synthetic://demo-policy"
    )
    first = await usecase.execute(manifest, scope, ingestion_job_id="mock-ingestion-1")
    repeated = await usecase.execute(manifest, scope, ingestion_job_id="mock-ingestion-2")
    assert first.inserted_chunks == 1 and repeated.inserted_chunks == 0
    return {
        "status": "passed",
        "mode": "mock",
        "inserted_chunks": first.inserted_chunks,
        "repeat_inserted": repeated.inserted_chunks,
        "source_hash": first.lineage[0].document_hash,
    }
