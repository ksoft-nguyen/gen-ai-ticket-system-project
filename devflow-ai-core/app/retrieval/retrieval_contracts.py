"""Provider-independent retrieval contracts; scope is supplied by a trusted boundary."""

from dataclasses import dataclass
from typing import Literal, Protocol

from app.shared import ActorScope, EvidenceReference


@dataclass(frozen=True)
class RetrievalQuery:
    query: str
    project_scope_ref: str
    max_results: int = 5
    search_strategy: Literal["bm25"] = "bm25"

    def __post_init__(self) -> None:
        if not self.query.strip() or len(self.query) > 4_000:
            raise ValueError("retrieval_query_invalid")
        if not 1 <= self.max_results <= 20 or self.search_strategy != "bm25":
            raise ValueError("retrieval_limits_invalid")


@dataclass(frozen=True)
class SourcePolicy:
    """Server-maintained registry snapshot, separate from untrusted chunk metadata."""

    source_id: str
    tenant_id: str
    project_id: str
    active_version: str
    approved: bool = True
    revoked: bool = False
    classification: str = "synthetic"


@dataclass(frozen=True)
class SearchDocument:
    document_id: str
    tenant_id: str
    project_id: str
    text: str
    evidence: EvidenceReference


@dataclass(frozen=True)
class SearchHit:
    evidence: EvidenceReference
    excerpt: str
    score: float
    document_id: str

    @property
    def source_id(self) -> str:
        return self.evidence.source_id


@dataclass(frozen=True)
class CitedResult:
    status: Literal["evidence_found", "insufficient_evidence"]
    hits: tuple[SearchHit, ...]


class EvidenceAuthorizer(Protocol):
    def authorized(self, reference: EvidenceReference, scope: ActorScope) -> bool: ...


class KnowledgeIndexPort(EvidenceAuthorizer, Protocol):
    def authorized_documents(self, scope: ActorScope) -> tuple[SearchDocument, ...]: ...

    def add_documents(self, documents: tuple[SearchDocument, ...], scope: ActorScope) -> int: ...


class RetrieverPort(Protocol):
    async def retrieve(self, query: RetrievalQuery, scope: ActorScope) -> tuple[SearchHit, ...]: ...

    async def validate_references(
        self, references: tuple[EvidenceReference, ...], scope: ActorScope
    ) -> None: ...
