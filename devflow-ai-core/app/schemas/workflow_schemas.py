"""Versioned wire contracts, independent of transport and orchestration frameworks."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class WireModel(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)


class Evidence(WireModel):
    evidence_id: str
    source_id: str
    source_version: str
    title: str
    excerpt: str = Field(max_length=4000)
    content_hash: str
    classification: str
    kind: Literal["ticket", "attachment", "knowledge", "related"]


class Observation(WireModel):
    claim: str = Field(min_length=1, max_length=1000)
    evidence_id: str
    quote: str = Field(min_length=1, max_length=1000)


class Summary(WireModel):
    one_line_summary: str = Field(min_length=1, max_length=300)
    problem_statement: str = Field(min_length=1, max_length=2000)
    business_impact: str | None
    environment: str | None
    affected_components: list[str] = Field(max_length=20)
    unverified_claims: list[str] = Field(max_length=20)
    missing_information: list[str] = Field(max_length=20)
    language: Literal["en-US", "en-GB"]


class Entities(WireModel):
    service: str | None
    environment: str | None
    component: str | None
    build_version: str | None
    target: str | None
    role: str | None
    scope: str | None
    duration: str | None
    model: str | None
    location: str | None


class Classification(WireModel):
    category: Literal["SOFTWARE_SUPPORT", "APPLICATION_ACCESS", "DEVICE_PROVISIONING"]
    subtype: str = Field(max_length=100)
    entities: Entities
    impact_factors: list[str] = Field(max_length=20)
    urgency_factors: list[str] = Field(max_length=20)
    missing_fields: list[str] = Field(max_length=20)
    rationale: str = Field(max_length=2000)
    taxonomy_version: Literal["engineering-support-v1"]


class Hypothesis(WireModel):
    statement: str = Field(max_length=1000)
    evidence_strength: Literal["LOW", "MEDIUM", "HIGH"]
    evidence_ids: list[str] = Field(max_length=20)
    counterevidence: list[str] = Field(max_length=20)
    verification_action: str = Field(min_length=1, max_length=1000)
    verification_needed: Literal[True]


class PlanStep(WireModel):
    description: str = Field(min_length=1, max_length=1500)
    expected_result: str = Field(min_length=1, max_length=1000)
    risk_level: Literal["READ_ONLY", "CHANGE_REQUIRES_APPROVAL", "FORBIDDEN"]
    evidence_ids: list[str] = Field(max_length=20)


class Analysis(WireModel):
    summary: Summary
    classification: Classification
    observations: list[Observation] = Field(max_length=30)
    hypotheses: list[Hypothesis] = Field(max_length=15)
    contradictions: list[str] = Field(max_length=20)
    gaps: list[str] = Field(max_length=20)
    objective: str = Field(min_length=1, max_length=1000)
    preconditions: list[str] = Field(max_length=20)
    steps: list[PlanStep] = Field(max_length=15)
    rollback_considerations: list[str] = Field(max_length=20)
    acceptance_criteria: list[str] = Field(max_length=20)
    open_questions: list[str] = Field(max_length=20)
    change_summary: list[str] = Field(max_length=20)
    requires_human_review: Literal[True]
    business_decision: None


Capability = Literal[
    "summarize",
    "classify",
    "similar",
    "retrieve",
    "hypothesize",
    "plan",
    "render_markdown",
    "rework",
]


class ReviewerFeedback(WireModel):
    reason_codes: list[str] = Field(default_factory=list, max_length=5)
    required_changes: list[str] = Field(default_factory=list, max_length=20)


class Task(WireModel):
    execution_allowed: bool = True
    tenant_id: str
    project_id: str
    attempt_id: str
    input_hash: str
    operation: Literal["investigate", "incident-triage", "human-review", "action-draft"]
    correlation_id: str
    scope_ref: str
    ticket: dict[str, object]
    evidence: list[Evidence] = Field(max_length=100)
    similar_tickets: list[dict[str, object]] = Field(max_length=20)
    policy: dict[str, object]
    feedback: str = Field(max_length=4000)
    previous_analysis: dict[str, object] | None
    capabilities: list[Capability] = Field(max_length=10)
    reviewer_feedback: ReviewerFeedback = Field(default_factory=ReviewerFeedback)
    deadline_at: str
    attempt_number: int = Field(ge=1, le=100)
    template_version_id: str
    step_id: str


class AiFailure(Exception):
    def __init__(self, code: str, *, retryable: bool = False, detail: str = ""):
        self.code, self.retryable, self.detail = code, retryable, detail
        super().__init__(code)


class StepDocuments(WireModel):
    input: str = Field(min_length=1, max_length=100000)
    output: str = Field(min_length=1, max_length=100000)
    review: str = Field(min_length=1, max_length=100000)


class ChunkCitation(WireModel):
    chunkId: str = Field(min_length=1)


class AnalysisEnvelope(WireModel):
    contractVersion: Literal["sdlc-analysis.v1"]
    report: Analysis
    relatedTickets: list[dict[str, object]] = Field(default_factory=list, max_length=20)
    manifest: dict[str, object]
    provenance: dict[str, object]
    usage: dict[str, object]
    businessDecision: None


class StepResult(WireModel):
    contractVersion: Literal["step-result.v2"]
    operation: Literal["investigate", "incident-triage", "human-review", "action-draft"]
    inputHash: str = Field(pattern=r"^sha256:[a-f0-9]{64}$")
    executionMode: Literal["LIVE", "SIMULATED", "BUSINESS_DRAFT"]
    documents: StepDocuments
    citations: list[ChunkCitation] = Field(max_length=50)
    analysis: AnalysisEnvelope
