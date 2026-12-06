"""Provider-neutral model contracts and budgets."""

from dataclasses import dataclass, field
from math import isfinite
from typing import Protocol

from app.shared import EvidenceReference


class GatewayError(RuntimeError):
    pass


class ModelBudgetExceeded(GatewayError):
    pass


class ModelPolicyDenied(GatewayError):
    pass


class ModelCircuitOpen(GatewayError):
    """Provider admission stopped until one bounded recovery probe is allowed."""


@dataclass(frozen=True)
class Message:
    role: str
    content: str


@dataclass(frozen=True)
class ToolCall:
    name: str
    arguments: dict[str, object]


@dataclass(frozen=True)
class CompletionRequest:
    messages: tuple[Message, ...]
    model_alias: str
    max_output_tokens: int
    evidence: tuple[EvidenceReference, ...] = ()
    allowed_tools: tuple[str, ...] = ()
    observations: tuple[str, ...] = ()
    trace_id: str = ""
    response_schema: dict[str, object] | None = None


@dataclass(frozen=True)
class CompletionResult:
    text: str
    provider_model: str
    input_tokens: int | None = None
    output_tokens: int | None = None
    estimated_cost_usd: float | None = None
    tool_calls: tuple[ToolCall, ...] = ()
    resolved_model: str | None = None


@dataclass(frozen=True)
class ModelAdmission:
    """Conservative reservation, distinct from provider-reported measured usage."""

    input_tokens_estimate: int
    output_tokens_reserved: int
    estimated_cost_usd: float


class ChatModelPort(Protocol):
    async def complete(self, request: CompletionRequest) -> CompletionResult: ...


@dataclass(frozen=True)
class ModelSpec:
    alias: str
    provider_model: str = "mock-deterministic-v1"
    capabilities: frozenset[str] = field(
        default_factory=lambda: frozenset({"structured_output", "tool_calling"})
    )
    allowed_classifications: frozenset[str] = field(
        default_factory=lambda: frozenset({"synthetic"})
    )
    max_input_tokens: int = 8_192
    max_output_tokens: int = 2_048
    input_cost_per_million: float | None = None
    output_cost_per_million: float | None = None

    def __post_init__(self) -> None:
        if self.provider_model == "mock-deterministic-v1":
            # Known local mock has no external provider charge; unknown live rates stay unknown.
            if self.input_cost_per_million is None:
                object.__setattr__(self, "input_cost_per_million", 0.0)
            if self.output_cost_per_million is None:
                object.__setattr__(self, "output_cost_per_million", 0.0)
        if (
            not self.alias
            or not self.provider_model
            or not self.allowed_classifications
            or self.max_input_tokens < 1
            or self.max_output_tokens < 1
            or any(
                rate is not None and (not isfinite(rate) or rate < 0)
                for rate in (self.input_cost_per_million, self.output_cost_per_million)
            )
        ):
            raise ValueError("Model registry requires valid bounds and nonnegative known rates")


@dataclass(frozen=True)
class ModelBudget:
    max_input_tokens: int = 8_192
    max_output_tokens: int = 2_048
    max_cost_usd: float = 0.05
    timeout_seconds: float = 10.0
    max_input_bytes: int = 32_768
    max_output_bytes: int = 32_768

    def __post_init__(self) -> None:
        if (
            min(
                self.max_input_tokens,
                self.max_output_tokens,
                self.max_input_bytes,
                self.max_output_bytes,
            )
            < 1
            or not isfinite(self.max_cost_usd)
            or self.max_cost_usd < 0
            or not isfinite(self.timeout_seconds)
            or self.timeout_seconds <= 0
        ):
            raise ValueError("Model budgets require finite, bounded positive limits")
