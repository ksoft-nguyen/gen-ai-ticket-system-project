"""Independently callable capabilities over an already authorized task envelope."""

from app.schemas.workflow_schemas import (
    AiFailure,
    Analysis,
    Classification,
    Hypothesis,
    Summary,
    Task,
)
from app.sdlc.workflow_artifacts import render
from app.sdlc.workflow_contracts import Gateway, Retriever
from app.sdlc.workflow_validation import screen, validate


class SdlcCapabilities:
    def __init__(self, gateway: Gateway, retriever: Retriever | None = None):
        self.gateway, self.retriever = gateway, retriever

    async def analyze(self, task: Task) -> Analysis:
        task = screen(task)
        report, _ = await self.gateway.generate(task)
        validate(report, task)
        return report

    async def summarize(self, task: Task) -> Summary:
        return (await self.analyze(task)).summary

    async def classify(self, task: Task) -> Classification:
        return (await self.analyze(task)).classification

    async def similar(self, task: Task) -> list[dict[str, object]]:
        return await self.retriever.related(task) if self.retriever else task.similar_tickets[:5]

    async def retrieve(self, task: Task) -> list[dict[str, object]]:
        if self.retriever:
            evidence, _ = await self.retriever.retrieve(task, str(task.ticket.get("title", "")))
        else:
            evidence = [e for e in task.evidence if e.kind == "knowledge"]
        return [e.model_dump() for e in evidence]

    async def hypothesize(self, task: Task) -> list[Hypothesis]:
        return (await self.analyze(task)).hypotheses

    async def plan(self, task: Task) -> dict[str, object]:
        report = await self.analyze(task)
        return {
            name: report.model_dump()[name]
            for name in [
                "objective",
                "preconditions",
                "steps",
                "rollback_considerations",
                "acceptance_criteria",
                "open_questions",
            ]
        }

    async def markdown(self, task: Task) -> dict[str, str]:
        return render(task, await self.analyze(task))

    async def rework(self, task: Task) -> Analysis:
        if not task.feedback.strip() or task.previous_analysis is None or task.attempt_number < 2:
            raise AiFailure("REWORK_CONTEXT_REQUIRED")
        return await self.analyze(task)
