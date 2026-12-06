import re
from dataclasses import dataclass
from typing import Literal, Protocol

from app.llm import Message
from app.shared import ActorScope, EvidenceReference, require_identifier

RunStatus = Literal[
    "REVIEW_REQUIRED",
    "FAILED",
    "CANCELLED",
    "NEEDS_INFORMATION",
    "INSUFFICIENT_EVIDENCE",
    "INCOMPLETE",
]


@dataclass(frozen=True)
class AnalysisRequest:
    run_id: str
    workflow_instance_id: str
    step_id: str
    attempt_number: int
    request_text: str
    correlation_id: str
    plugin_id: str = "generic_analysis"
    plugin_version: str = "0.1.0"
    previous_output_sha256: str | None = None
    review_feedback: str = ""

    def __post_init__(self) -> None:
        for value in (self.run_id, self.workflow_instance_id, self.step_id, self.correlation_id):
            require_identifier(value)
        if not 1 <= self.attempt_number <= 1000:
            raise ValueError("invalid_attempt")
        if self.previous_output_sha256 is not None and not re.fullmatch(
            r"[a-f0-9]{64}", self.previous_output_sha256
        ):
            raise ValueError("invalid_previous_output_digest")


@dataclass(frozen=True)
class AnalysisResult:
    summary: str
    findings: tuple[str, ...]
    evidence: tuple[EvidenceReference, ...]
    recommendations: tuple[str, ...]
    uncertainties: tuple[str, ...]
    requires_human_review: Literal[True] = True


@dataclass(frozen=True)
class AgentSpec:
    plugin_id: str
    plugin_version: str
    allowed_tool_capabilities: frozenset[str]
    max_agent_steps: int = 6
    max_tool_calls: int = 5
    max_elapsed_seconds: float = 90
    max_output_tokens: int = 2000
    max_retries: int = 1


class AnalysisPlugin(Protocol):
    @property
    def spec(self) -> AgentSpec: ...
    @property
    def prompt_text(self) -> str: ...
    @property
    def prompt_version(self) -> str: ...
    def render_prompt(self, payload: dict[str, object]) -> tuple[Message, ...]: ...
    def parse_output(self, text: str) -> AnalysisResult: ...


@dataclass(frozen=True)
class AgentRunContext:
    request: AnalysisRequest
    scope: ActorScope
    trace_id: str

    @property
    def idempotency_key(self) -> str:
        return (
            f"ai-step:{self.scope.tenant_id}:{self.scope.project_id}:"
            f"{self.request.workflow_instance_id}:{self.request.step_id}:"
            f"{self.request.attempt_number}"
        )
