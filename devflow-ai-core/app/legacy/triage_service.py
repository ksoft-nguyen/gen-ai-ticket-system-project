from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class TriageInput:
    title: str
    description: str
    category: str


@dataclass(frozen=True)
class Proposal:
    category: str
    impact: str
    urgency: str
    summary: str
    missing_fields: tuple[str, ...]
    evidence_refs: tuple[str, ...]


class Classifier(Protocol):
    def classify(self, context: TriageInput) -> Proposal: ...


class TriageService:
    def __init__(self, classifier: Classifier) -> None:
        self.classifier = classifier

    def execute(self, context: TriageInput) -> Proposal:
        proposal = self.classifier.classify(context)
        if len(proposal.summary) > 2000 or not proposal.evidence_refs:
            raise ValueError("Proposal failed output guard")
        return proposal
