from dataclasses import replace

import pytest

from app.retrieval import (
    BM25Retriever,
    GroundingService,
    InMemoryKnowledgeIndex,
    RetrievalQuery,
    SearchDocument,
    SourcePolicy,
)
from app.shared import ActorScope, EvidenceReference


def scope() -> ActorScope:
    return ActorScope(
        "tenant", "project", "actor", "scope", frozenset({"knowledge.read"}), frozenset({"policy"})
    )


def corpus() -> tuple[InMemoryKnowledgeIndex, EvidenceReference]:
    ref = EvidenceReference("policy", "v1", "synthetic://policy#review", "scope")
    return InMemoryKnowledgeIndex(
        (SourcePolicy("policy", "tenant", "project", "v1"),),
        (SearchDocument("doc-1", "tenant", "project", "human review review evidence", ref),),
    ), ref


@pytest.mark.asyncio
async def test_bm25_is_deterministic_and_returns_resolvable_citations() -> None:
    index, ref = corpus()
    retriever = BM25Retriever(index)
    query = RetrievalQuery("human review", "scope")
    first = await retriever.retrieve(query, scope())
    assert first == await retriever.retrieve(query, scope())
    assert first[0].evidence == ref
    assert first[0].score > 0
    await retriever.validate_references((ref,), scope())


@pytest.mark.asyncio
async def test_unauthorized_corpus_cannot_influence_scores_and_citations_deduplicate() -> None:
    index, ref = corpus()
    query = RetrievalQuery("review", "scope")
    baseline = await BM25Retriever(index).retrieve(query, scope())
    with_private = InMemoryKnowledgeIndex(
        (SourcePolicy("policy", "tenant", "project", "v1"),),
        (
            SearchDocument("doc-1", "tenant", "project", "human review review evidence", ref),
            SearchDocument("private", "another", "project", "review " * 200, ref),
            SearchDocument("duplicate", "tenant", "project", "human review review evidence", ref),
        ),
    )
    result = await BM25Retriever(with_private).retrieve(query, scope())
    assert len(result) == 1 and result[0].evidence == baseline[0].evidence
    without_duplicate = InMemoryKnowledgeIndex(
        (SourcePolicy("policy", "tenant", "project", "v1"),),
        (
            SearchDocument("doc-1", "tenant", "project", "human review review evidence", ref),
            SearchDocument("private", "another", "project", "review " * 200, ref),
        ),
    )
    assert await BM25Retriever(without_duplicate).retrieve(query, scope()) == baseline


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "change",
    [
        {"approved": False},
        {"revoked": True},
        {"active_version": "v2"},
        {"tenant_id": "another"},
        {"project_id": "another"},
        {"classification": "public"},
    ],
)
async def test_governance_excluded_before_search(change: dict[str, object]) -> None:
    _, ref = corpus()
    # Typed construction keeps each governance dimension explicit.
    policy = SourcePolicy("policy", "tenant", "project", "v1")
    index = InMemoryKnowledgeIndex(
        (replace(policy, **change),),  # type: ignore[arg-type]
        (SearchDocument("doc-1", "tenant", "project", "human review", ref),),
    )
    assert await BM25Retriever(index).retrieve(RetrievalQuery("review", "scope"), scope()) == ()


@pytest.mark.asyncio
async def test_request_filters_cannot_grant_authority() -> None:
    index, _ = corpus()
    retriever = BM25Retriever(index)
    with pytest.raises(PermissionError, match="scope_mismatch"):
        await retriever.retrieve(RetrievalQuery("review", "someone-elses-scope"), scope())
    with pytest.raises(PermissionError, match="knowledge_read_denied"):
        await retriever.retrieve(
            RetrievalQuery("review", "scope"), replace(scope(), capabilities=frozenset())
        )
    denied = replace(scope(), allowed_source_ids=frozenset())
    assert await retriever.retrieve(RetrievalQuery("review", "scope"), denied) == ()


@pytest.mark.asyncio
async def test_revocation_between_retrieval_and_publish_blocks_citation() -> None:
    index, ref = corpus()
    retriever = BM25Retriever(index)
    assert await retriever.retrieve(RetrievalQuery("review", "scope"), scope())
    index.set_policy(SourcePolicy("policy", "tenant", "project", "v1", revoked=True))
    with pytest.raises(PermissionError, match="evidence_access_changed"):
        await retriever.validate_references((ref,), scope())


@pytest.mark.asyncio
async def test_fabricated_locator_is_not_a_resolvable_citation() -> None:
    index, ref = corpus()
    with pytest.raises(PermissionError, match="unresolvable"):
        await BM25Retriever(index).validate_references((replace(ref, locator="#made-up"),), scope())


@pytest.mark.asyncio
async def test_missing_evidence_is_explicit() -> None:
    index, _ = corpus()
    result = await GroundingService(BM25Retriever(index)).answer(
        RetrievalQuery("unknown", "scope"), scope()
    )
    assert result.status == "insufficient_evidence"
    assert result.hits == ()


def test_retrieval_limits_are_bounded() -> None:
    with pytest.raises(ValueError):
        RetrievalQuery("review", "scope", 21)
    with pytest.raises(ValueError):
        RetrievalQuery(" " * 5, "scope")
