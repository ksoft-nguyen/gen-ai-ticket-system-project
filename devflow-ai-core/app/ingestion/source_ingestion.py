import hashlib
import re
import unicodedata

from app.ingestion.ingestion_contracts import (
    ChunkLineage,
    IngestionResult,
    SourceConnectorPort,
    SourceManifest,
)
from app.retrieval import KnowledgeIndexPort, SearchDocument
from app.shared import ActorScope, EvidenceReference


def normalize_and_redact(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", text).replace("\x00", "")
    normalized = re.sub(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}", "[REDACTED_EMAIL]", normalized)
    normalized = re.sub(
        r"(?i)\b(?:api[_-]?key|password|secret|token)\s*[:=]\s*(?:\"[^\"]*\"|'[^']*'|[^\s]+)",
        "[REDACTED_SECRET]",
        normalized,
    )
    normalized = re.sub(r"(?i)\bbearer\s+[A-Za-z0-9._~-]+", "Bearer [REDACTED]", normalized)
    return "\n".join(line.strip() for line in normalized.splitlines()).strip()


class IngestSource:
    """Bounded text-only baseline; it does not fetch files, URLs or create indexes."""

    def __init__(
        self,
        connector: SourceConnectorPort,
        index: KnowledgeIndexPort,
        *,
        chunk_size: int = 512,
        max_chunks: int = 128,
        max_characters: int = 65_536,
    ) -> None:
        if not 64 <= chunk_size <= 2_000 or not 1 <= max_chunks <= 128:
            raise ValueError("chunk_limits_invalid")
        if not 1 <= max_characters <= 1_000_000:
            raise ValueError("source_character_limit_invalid")
        self._connector = connector
        self._index = index
        self._chunk_size = chunk_size
        self._max_chunks = max_chunks
        self._max_characters = max_characters

    async def execute(
        self, manifest: SourceManifest, scope: ActorScope, *, ingestion_job_id: str
    ) -> IngestionResult:
        source_ref = EvidenceReference(
            manifest.source_id, manifest.source_version, manifest.locator, scope.scope_id
        )
        if (
            "ingestion.write" not in scope.capabilities
            or manifest.tenant_id != scope.tenant_id
            or manifest.project_id != scope.project_id
            or manifest.classification.casefold() != scope.data_classification.casefold()
            or not self._index.authorized(source_ref, scope)
        ):
            raise PermissionError("source_ingestion_denied")
        if not ingestion_job_id or len(ingestion_job_id) > 128:
            raise ValueError("ingestion_job_id_invalid")
        raw = await self._connector.fetch(manifest)
        if len(raw.text) > self._max_characters:
            raise ValueError("source_too_large")
        text = normalize_and_redact(raw.text)
        chunks = tuple(
            text[start : start + self._chunk_size]
            for start in range(0, len(text), self._chunk_size)
        )
        if len(chunks) > self._max_chunks:
            raise ValueError("chunk_limit_exceeded")
        document_hash = hashlib.sha256(text.encode()).hexdigest()
        documents = []
        lineage = []
        seen = set()
        for number, chunk in enumerate(chunks):
            chunk_hash = hashlib.sha256(chunk.encode()).hexdigest()
            if chunk_hash in seen:
                continue
            seen.add(chunk_hash)
            locator = f"{manifest.locator}#chunk-{number + 1}"
            evidence = EvidenceReference(
                manifest.source_id, manifest.source_version, locator, scope.scope_id
            )
            chunk_id = hashlib.sha256(
                f"{manifest.tenant_id}|{manifest.project_id}|{manifest.source_id}|"
                f"{manifest.source_version}|{locator}|{chunk_hash}".encode()
            ).hexdigest()
            documents.append(
                SearchDocument(chunk_id, scope.tenant_id, scope.project_id, chunk, evidence)
            )
            lineage.append(
                ChunkLineage(
                    manifest.source_id,
                    manifest.source_version,
                    document_hash,
                    chunk_hash,
                    locator,
                    manifest.classification,
                    ingestion_job_id,
                )
            )
        inserted = self._index.add_documents(tuple(documents), scope)
        return IngestionResult(inserted, len(documents), tuple(lineage))
