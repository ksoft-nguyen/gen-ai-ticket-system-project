"""Grounding selects evidence; it does not label model assertions as verified facts."""

from app.retrieval.retrieval_contracts import CitedResult, RetrievalQuery, RetrieverPort
from app.shared import ActorScope


class GroundingService:
    def __init__(self, retriever: RetrieverPort) -> None:
        self._retriever = retriever

    async def answer(self, query: RetrievalQuery, scope: ActorScope) -> CitedResult:
        hits = await self._retriever.retrieve(query, scope)
        return CitedResult("evidence_found" if hits else "insufficient_evidence", hits)
