from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class SourceManifest:
    source_id: str
    source_version: str
    tenant_id: str
    project_id: str
    locator: str
    classification: str = "synthetic"


@dataclass(frozen=True)
class RawDocument:
    text: str


@dataclass(frozen=True)
class ChunkLineage:
    source_id: str
    source_version: str
    document_hash: str
    chunk_hash: str
    source_locator: str
    classification: str
    ingestion_job_id: str


@dataclass(frozen=True)
class IngestionResult:
    inserted_chunks: int
    total_chunks: int
    lineage: tuple[ChunkLineage, ...]


class SourceConnectorPort(Protocol):
    async def fetch(self, manifest: SourceManifest) -> RawDocument: ...
