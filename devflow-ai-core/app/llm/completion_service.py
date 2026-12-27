"""Gateway policy before any provider call; no SDKs or environment reads."""

import asyncio
import json
import math
import time
from collections.abc import Callable

from app.llm.completion_contracts import (
    ChatModelPort,
    CompletionRequest,
    CompletionResult,
    GatewayError,
    ModelAdmission,
    ModelBudget,
    ModelBudgetExceeded,
    ModelCircuitOpen,
    ModelPolicyDenied,
    ModelSpec,
)
from app.resilience import CircuitBreaker, CircuitOpen, CircuitState
from app.shared import ActorScope


class CompletionService:
    """One provider and local circuit per instance, shared within one async event loop.

    State transitions happen before any await. Epochs prevent an older in-flight
    completion from resetting a circuit opened by a newer provider failure.
    """

    def __init__(
        self,
        provider: ChatModelPort,
        *,
        catalog: tuple[ModelSpec, ...] | None = None,
        budget: ModelBudget | None = None,
        breaker: CircuitBreaker | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.provider = provider
        entries = catalog or (
            ModelSpec("mock-general"),
            ModelSpec("mock-default"),
            ModelSpec("mock-generic"),
        )
        self.catalog = {entry.alias: entry for entry in entries}
        if len(self.catalog) != len(entries):
            raise ValueError("Duplicate model aliases")
        self.budget = budget or ModelBudget()
        self.breaker = breaker if breaker is not None else CircuitBreaker()
        self.clock = clock
        self._circuit_epoch = 0
        if (
            self.budget.timeout_seconds <= 0
            or self.budget.max_input_bytes < 1
            or self.budget.max_output_bytes < 1
            or self.budget.max_cost_usd < 0
        ):
            raise ValueError("Model budgets must be positive and cost nonnegative")

    def quote(self, request: CompletionRequest, scope: ActorScope) -> ModelAdmission:
        """Validate a request and reserve a conservative price without calling a provider."""
        spec = self.catalog.get(request.model_alias)
        if (
            spec is None
            or scope.data_classification not in spec.allowed_classifications
        ):
            raise ModelPolicyDenied("Model alias or data classification is not allowed")
        if not request.messages or any(
            message.role not in {"system", "user", "assistant", "tool"}
            for message in request.messages
        ):
            raise ModelPolicyDenied("A nonempty typed message list is required")
        if any(tool not in scope.capabilities for tool in request.allowed_tools):
            raise ModelPolicyDenied("Requested tool exceeds trusted capabilities")
        if any(
            evidence.access_scope_id != scope.scope_id
            or evidence.source_id not in scope.allowed_source_ids
            for evidence in request.evidence
        ):
            raise ModelPolicyDenied("Evidence exceeds trusted source scope")
        if request.allowed_tools and "tool_calling" not in spec.capabilities:
            raise ModelPolicyDenied("Model does not support tools")
        if "structured_output" not in spec.capabilities:
            raise ModelPolicyDenied("Model does not support structured output")
        if spec.input_cost_per_million is None or spec.output_cost_per_million is None:
            raise ModelPolicyDenied(
                "Model pricing must be registered before a budgeted call"
            )
        content = json.dumps(
            {
                "messages": [(m.role, m.content) for m in request.messages],
                "observations": request.observations,
                "response_schema": request.response_schema,
                "evidence": [
                    (e.source_id, e.source_version, e.locator) for e in request.evidence
                ],
            },
            ensure_ascii=False,
        )
        size = len(content.encode())
        # Conservative application admission estimate, not provider token accounting.
        estimated_input = size
        if size > self.budget.max_input_bytes or estimated_input > min(
            spec.max_input_tokens, self.budget.max_input_tokens
        ):
            raise ModelBudgetExceeded("Input exceeds the admission budget")
        if (
            not 1
            <= request.max_output_tokens
            <= min(spec.max_output_tokens, self.budget.max_output_tokens)
        ):
            raise ModelBudgetExceeded("Requested output exceeds the token budget")
        estimated_cost = (
            estimated_input * spec.input_cost_per_million
            + request.max_output_tokens * spec.output_cost_per_million
        ) / 1_000_000
        if (
            not math.isfinite(estimated_cost)
            or estimated_cost > self.budget.max_cost_usd
        ):
            raise ModelBudgetExceeded("Estimated completion cost exceeds the budget")
        return ModelAdmission(
            estimated_input, request.max_output_tokens, estimated_cost
        )

    async def complete(
        self, request: CompletionRequest, scope: ActorScope
    ) -> CompletionResult:
        self.quote(request, scope)
        spec = self.catalog[request.model_alias]
        try:
            self.breaker.before_call(self.clock())
        except CircuitOpen as exc:
            raise ModelCircuitOpen("Model provider circuit is open") from exc
        epoch = self._circuit_epoch
        try:
            async with asyncio.timeout(self.budget.timeout_seconds):
                result = await self.provider.complete(request)
        except asyncio.CancelledError:
            self._release_probe(epoch)
            raise
        except TimeoutError as exc:
            self._record_failure(epoch)
            raise GatewayError("Model provider timed out") from exc
        except (ModelPolicyDenied, ModelBudgetExceeded):
            self._release_probe(epoch)
            raise
        except Exception as exc:
            self._record_failure(epoch)
            safe_provider_codes = {
                "LLM_OUTPUT_INVALID",
                "MODEL_UNAVAILABLE",
                "MODEL_REFUSED_OR_TRUNCATED",
                "LLM_RATE_LIMITED",
                "CONTENT_POLICY_BLOCKED",
            }
            code = getattr(exc, "code", None)
            if code in safe_provider_codes:
                raise GatewayError(code) from None
            raise GatewayError("Model provider failed") from exc
        self._record_success(epoch)
        if result.provider_model != spec.provider_model:
            raise ModelPolicyDenied("Provider returned an unregistered model")
        output_size = len(result.text.encode()) + len(
            json.dumps(
                [(call.name, call.arguments) for call in result.tool_calls]
            ).encode()
        )
        if output_size > self.budget.max_output_bytes:
            raise ModelBudgetExceeded("Provider output exceeds the byte budget")
        if any(call.name not in request.allowed_tools for call in result.tool_calls):
            raise ModelPolicyDenied("Provider requested an unapproved tool")
        if (
            result.output_tokens is not None
            and not 0 <= result.output_tokens <= request.max_output_tokens
        ):
            raise ModelBudgetExceeded("Provider output exceeds the token budget")
        if result.input_tokens is not None and not 0 <= result.input_tokens <= min(
            spec.max_input_tokens, self.budget.max_input_tokens
        ):
            raise ModelBudgetExceeded("Provider input usage exceeds the token budget")
        if result.estimated_cost_usd is not None and (
            not math.isfinite(result.estimated_cost_usd)
            or not 0 <= result.estimated_cost_usd <= self.budget.max_cost_usd
        ):
            raise ModelBudgetExceeded("Provider cost exceeds the budget")
        return result

    def _record_failure(self, epoch: int) -> None:
        if epoch != self._circuit_epoch:
            return
        self.breaker.record_failure(self.clock())
        if self.breaker.state == CircuitState.OPEN:
            self._circuit_epoch += 1

    def _record_success(self, epoch: int) -> None:
        if epoch != self._circuit_epoch:
            return
        was_probe = self.breaker.state == CircuitState.HALF_OPEN
        self.breaker.record_success()
        if was_probe:
            self._circuit_epoch += 1

    def _release_probe(self, epoch: int) -> None:
        if (
            epoch == self._circuit_epoch
            and self.breaker.state == CircuitState.HALF_OPEN
        ):
            # Cancellation/policy rejection is not a provider outage. Permit a later probe.
            self.breaker.probe_in_flight = False
