"""Public knowledge interfaces and explicit B0 adapter composition."""

from app.retrieval.grounding_service import GroundingService
from app.retrieval.in_memory_retriever import BM25Retriever, InMemoryKnowledgeIndex, demo_retriever
from app.retrieval.retrieval_contracts import (
    CitedResult,
    EvidenceAuthorizer,
    KnowledgeIndexPort,
    RetrievalQuery,
    RetrieverPort,
    SearchDocument,
    SearchHit,
    SourcePolicy,
)

__all__ = [
    "BM25Retriever",
    "CitedResult",
    "EvidenceAuthorizer",
    "GroundingService",
    "InMemoryKnowledgeIndex",
    "KnowledgeIndexPort",
    "RetrievalQuery",
    "RetrieverPort",
    "SearchDocument",
    "SearchHit",
    "SourcePolicy",
    "demo_retriever",
]
