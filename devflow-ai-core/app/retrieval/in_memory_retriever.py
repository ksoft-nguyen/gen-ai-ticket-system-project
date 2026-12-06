"""Deterministic in-memory corpus and real Okapi BM25, without external credentials."""

import math
import re
from collections import Counter

from app.retrieval.retrieval_contracts import (
    KnowledgeIndexPort,
    RetrievalQuery,
    SearchDocument,
    SearchHit,
    SourcePolicy,
)
from app.shared import ActorScope, EvidenceReference


class InMemoryKnowledgeIndex:
    def __init__(
        self,
        policies: tuple[SourcePolicy, ...] = (),
        documents: tuple[SearchDocument, ...] = (),
    ) -> None:
        self._policies = {
            (policy.tenant_id, policy.project_id, policy.source_id): policy for policy in policies
        }
        self._documents = {document.document_id: document for document in documents}

    def set_policy(self, policy: SourcePolicy) -> None:
        """Trusted governance adapter hook; never exposed as an online query action."""
        self._policies[(policy.tenant_id, policy.project_id, policy.source_id)] = policy

    def authorized(self, reference: EvidenceReference, scope: ActorScope) -> bool:
        policy = self._policies.get((scope.tenant_id, scope.project_id, reference.source_id))
        return bool(
            policy
            and policy.approved
            and not policy.revoked
            and policy.tenant_id == scope.tenant_id
            and policy.project_id == scope.project_id
            and reference.source_id in scope.allowed_source_ids
            and reference.source_version == policy.active_version
            and reference.access_scope_id == scope.scope_id
            and policy.classification.casefold() == scope.data_classification.casefold()
        )

    def authorized_documents(self, scope: ActorScope) -> tuple[SearchDocument, ...]:
        if "knowledge.read" not in scope.capabilities:
            raise PermissionError("knowledge_read_denied")
        return tuple(
            document
            for document in self._documents.values()
            if document.tenant_id == scope.tenant_id
            and document.project_id == scope.project_id
            and self.authorized(document.evidence, scope)
        )

    def add_documents(self, documents: tuple[SearchDocument, ...], scope: ActorScope) -> int:
        if "ingestion.write" not in scope.capabilities:
            raise PermissionError("ingestion_write_denied")
        # Validate the whole batch before publishing any document.
        for document in documents:
            if (
                document.tenant_id != scope.tenant_id
                or document.project_id != scope.project_id
                or not self.authorized(document.evidence, scope)
            ):
                raise PermissionError("source_index_denied")
        changed = 0
        for document in documents:
            existing = self._documents.get(document.document_id)
            if existing is not None and existing != document:
                raise ValueError("immutable_chunk_collision")
        for document in documents:
            if document.document_id not in self._documents:
                self._documents[document.document_id] = document
                changed += 1
        return changed


def _tokens(text: str) -> tuple[str, ...]:
    return tuple(re.findall(r"[\w-]+", text.casefold()))


class BM25Retriever:
    """Okapi BM25 with k1=1.2, b=.75; statistics use authorized documents only."""

    def __init__(self, index: KnowledgeIndexPort) -> None:
        self._index = index

    async def retrieve(self, query: RetrievalQuery, scope: ActorScope) -> tuple[SearchHit, ...]:
        if query.project_scope_ref != scope.scope_id:
            raise PermissionError("retrieval_scope_mismatch")
        documents = self._index.authorized_documents(scope)
        if not documents:
            return ()
        token_counts = [Counter(_tokens(document.text)) for document in documents]
        lengths = [sum(counts.values()) for counts in token_counts]
        average_length = sum(lengths) / len(lengths) or 1.0
        query_terms = set(_tokens(query.query))
        hits = []
        for document, counts, length in zip(documents, token_counts, lengths, strict=True):
            score = 0.0
            for term in query_terms:
                frequency = counts.get(term, 0)
                document_frequency = sum(term in candidate for candidate in token_counts)
                inverse_frequency = math.log(
                    1 + (len(documents) - document_frequency + 0.5) / (document_frequency + 0.5)
                )
                denominator = frequency + 1.2 * (0.25 + 0.75 * length / average_length)
                score += inverse_frequency * frequency * 2.2 / denominator
            if score > 0:
                hits.append(
                    SearchHit(document.evidence, document.text[:2_000], score, document.document_id)
                )
        hits.sort(key=lambda hit: (-hit.score, hit.document_id))
        unique_hits: list[SearchHit] = []
        seen: set[EvidenceReference] = set()
        for hit in hits:
            if hit.evidence not in seen:
                unique_hits.append(hit)
                seen.add(hit.evidence)
        selected = tuple(unique_hits[: query.max_results])
        await self.validate_references(tuple(hit.evidence for hit in selected), scope)
        return selected

    async def validate_references(
        self, references: tuple[EvidenceReference, ...], scope: ActorScope
    ) -> None:
        if "knowledge.read" not in scope.capabilities:
            raise PermissionError("knowledge_read_denied")
        documents = self._index.authorized_documents(scope)
        resolvable = {document.evidence for document in documents}
        if any(
            not self._index.authorized(ref, scope) or ref not in resolvable for ref in references
        ):
            raise PermissionError("evidence_access_changed_or_unresolvable")


def demo_retriever(scope: ActorScope) -> BM25Retriever:
    """One invented mock policy, explicitly scoped; not a canonical evaluation corpus."""
    reference = EvidenceReference(
        "demo-policy", "v1", "synthetic://demo-policy#review", scope.scope_id
    )
    index = InMemoryKnowledgeIndex(
        (SourcePolicy("demo-policy", scope.tenant_id, scope.project_id, "v1"),),
        (
            SearchDocument(
                "demo-policy-review",
                scope.tenant_id,
                scope.project_id,
                "Synthetic analysis must remain bounded and require human review. "
                "Summaries cite authorized evidence; missing evidence means insufficient evidence.",
                reference,
            ),
        ),
    )
    return BM25Retriever(index)
