from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from app.legacy.triage_service import Proposal, TriageInput


class State(TypedDict):
    context: TriageInput
    proposal: Proposal | None


def classify(state: State) -> dict[str, Proposal]:
    context = state["context"]
    # All user text is data. This graph has no tools, credentials or model calls.
    return {
        "proposal": Proposal(
            category=context.category,
            impact="MEDIUM",
            urgency="MEDIUM",
            summary="Synthetic triage: verify deployment configuration and database connectivity.",
            missing_fields=("deployment environment", "sanitized build log"),
            evidence_refs=("synthetic:incident-policy@1",),
        )
    }


class MockGraphClassifier:
    def classify(self, context: TriageInput) -> Proposal:
        builder = StateGraph(State)
        builder.add_node("classify", classify)
        builder.add_edge(START, "classify")
        builder.add_edge("classify", END)
        output = builder.compile().invoke({"context": context, "proposal": None})
        proposal = output["proposal"]
        assert isinstance(proposal, Proposal)
        return proposal
