"""Bounded AI subgraph use case. It cannot advance a business workflow."""

import asyncio
import hashlib
import json
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass, field, replace
from typing import Protocol

from app.agents.analysis_contracts import AgentRunContext, AnalysisPlugin, AnalysisResult, RunStatus
from app.artifacts import PublishedArtifacts, ReviewPackagePort
from app.llm import (
    CompletionRequest,
    CompletionResult,
    GatewayError,
    ModelAdmission,
    ModelBudgetExceeded,
    ModelPolicyDenied,
)
from app.observability import TraceSink
from app.retrieval import RetrievalQuery, RetrieverPort
from app.safety import InputGuard, OutputGuard, SafetyViolation
from app.shared import ActorScope, EvidenceReference
from app.tools import ToolDenied, ToolDispatcher


class RunStopped(RuntimeError):
    def __init__(self, code: str, status: RunStatus = "INCOMPLETE") -> None:
        super().__init__(code)
        self.code = code
        self.status = status


class IdempotencyConflict(ValueError):
    pass


@dataclass(frozen=True)
class RunnerPolicy:
    allowed_capabilities: frozenset[str] = frozenset({"knowledge.read", "policy.read"})
    allowed_tools: tuple[str, ...] = ("policy.read",)
    max_steps: int = 6
    max_tool_calls: int = 5
    timeout_seconds: float = 90
    max_input_bytes: int = 65536
    max_output_tokens: int = 2000
    max_retries: int = 1
    max_model_calls: int = 3
    retrieval_max_results: int = 5
    retrieval_index_version: str = "mock-index-v1"
    model_alias: str = "mock-general"
    emergency_stop: bool = False
    max_cost_usd: float = 0.05
    max_total_tokens: int = 8192


@dataclass(frozen=True)
class RunOutcome:
    run_id: str
    correlation_id: str
    trace_id: str
    status: RunStatus
    reason_code: str | None
    output: AnalysisResult | None
    manifest: PublishedArtifacts | None
    versions: dict[str, str]
    partial_evidence: tuple[EvidenceReference, ...] = ()
    usage: dict[str, int | float | None] = field(default_factory=dict)
    schema_version: str = "devflow.ai.run.v1"


class CompletionPort(Protocol):
    def quote(self, request: CompletionRequest, scope: ActorScope) -> ModelAdmission: ...
    async def complete(self, request: CompletionRequest, scope: ActorScope) -> CompletionResult: ...


class ExecutionGraphPort(Protocol):
    async def execute(self, pipeline: "AnalysisPipeline") -> None: ...


@dataclass
class Cancellation:
    requested: bool = False


class AnalysisPipeline:
    def __init__(
        self,
        context: AgentRunContext,
        plugin: AnalysisPlugin,
        policy: RunnerPolicy,
        completion: CompletionPort,
        tools: ToolDispatcher,
        retriever: RetrieverPort,
        artifacts: ReviewPackagePort,
        trace: TraceSink,
        cancellation: Cancellation,
    ) -> None:
        self.context, self.plugin, self.policy = context, plugin, policy
        self.completion, self.tools, self.retriever = completion, tools, retriever
        self.artifacts, self.trace, self.cancellation = artifacts, trace, cancellation
        self.evidence: tuple[EvidenceReference, ...] = ()
        self.observations: tuple[str, ...] = ()
        self.output: AnalysisResult | None = None
        self.manifest: PublishedArtifacts | None = None
        self.steps = self.tool_calls = self.model_calls = self.retries = 0
        self.started = time.monotonic()
        self.deadline = self.started + min(policy.timeout_seconds, plugin.spec.max_elapsed_seconds)
        self.versions = {
            "plugin_id": plugin.spec.plugin_id,
            "plugin_version": plugin.spec.plugin_version,
            "prompt_id": plugin.spec.plugin_id,
            "prompt_version": plugin.prompt_version,
            "prompt_sha256": hashlib.sha256(plugin.prompt_text.encode()).hexdigest(),
            "model_alias": policy.model_alias,
            "tool_policy_version": "readonly-tools-v1",
            "retrieval_index_version": policy.retrieval_index_version,
            "result_schema_version": "devflow.ai.generic-analysis-output.v1",
            "trace_id": context.trace_id,
        }
        self.usage: dict[str, int | float | None] = {
            "input_tokens": None,
            "output_tokens": None,
            "estimated_cost_usd": None,
        }
        self.admitted_tokens = 0
        self.admitted_cost = 0.0
        self.unknown_usage: set[str] = set()

    def ensure_running(self) -> None:
        if self.cancellation.requested:
            raise RunStopped("CANCELLED", "CANCELLED")
        if self.policy.emergency_stop:
            raise RunStopped("EMERGENCY_STOP", "CANCELLED")
        if time.monotonic() >= self.deadline:
            raise RunStopped("DEADLINE_EXCEEDED")

    def tick(self, stage: str) -> None:
        self.ensure_running()
        self.steps += 1
        if self.steps > min(self.policy.max_steps, self.plugin.spec.max_agent_steps):
            raise RunStopped("STEP_LIMIT")
        self.trace.emit(
            stage, self.context.trace_id, self.context.request.run_id, step_count=self.steps
        )

    async def screen(self) -> None:
        self.tick("input.screened")
        request = self.context.request
        text = InputGuard().check(request.request_text, self.policy.max_input_bytes)
        feedback = (
            InputGuard().check(request.review_feedback, 4000) if request.review_feedback else ""
        )
        self.context = replace(
            self.context, request=replace(request, request_text=text, review_feedback=feedback)
        )

    async def retrieve(self) -> None:
        self.tick("evidence.retrieved")
        if (
            "knowledge.read"
            not in self.context.scope.capabilities
            & self.policy.allowed_capabilities
            & self.plugin.spec.allowed_tool_capabilities
        ):
            raise RunStopped("KNOWLEDGE_SCOPE_DENIED", "FAILED")
        if len(self.context.request.request_text) > 4000:
            raise RunStopped("RETRIEVAL_QUERY_TOO_LARGE", "NEEDS_INFORMATION")
        hits = await self.retriever.retrieve(
            RetrievalQuery(
                self.context.request.request_text,
                self.context.scope.scope_id,
                self.policy.retrieval_max_results,
            ),
            self.context.scope,
        )
        self.evidence = tuple(hit.evidence for hit in hits)
        if not self.evidence:
            raise RunStopped("NO_AUTHORIZED_EVIDENCE", "INSUFFICIENT_EVIDENCE")
        # Excerpts remain user-level untrusted references, never system instructions.
        self.observations = tuple(hit.excerpt for hit in hits)

    async def reason(self) -> None:
        self.tick("model.requested")
        self.model_calls += 1
        if self.model_calls > self.policy.max_model_calls:
            raise RunStopped("MODEL_CALL_LIMIT")
        effective = (
            self.context.scope.capabilities
            & self.plugin.spec.allowed_tool_capabilities
            & self.policy.allowed_capabilities
        )
        allowed = tuple(name for name in self.policy.allowed_tools if name in effective)
        request = CompletionRequest(
            messages=self.plugin.render_prompt(
                {
                    "request": self.context.request.request_text,
                    "review_feedback": self.context.request.review_feedback,
                }
            ),
            model_alias=self.policy.model_alias,
            max_output_tokens=min(
                self.policy.max_output_tokens, self.plugin.spec.max_output_tokens
            ),
            evidence=self.evidence,
            allowed_tools=allowed,
            observations=self.observations,
            trace_id=self.context.trace_id,
        )
        admission = self.completion.quote(request, self.context.scope)
        if (
            self.admitted_tokens
            + admission.input_tokens_estimate
            + admission.output_tokens_reserved
            > self.policy.max_total_tokens
            or self.admitted_cost + admission.estimated_cost_usd > self.policy.max_cost_usd
        ):
            raise ModelBudgetExceeded("Cumulative admission reservation exceeds the run budget")
        self.admitted_tokens += admission.input_tokens_estimate + admission.output_tokens_reserved
        self.admitted_cost += admission.estimated_cost_usd
        self.usage["admission_reserved_tokens"] = self.admitted_tokens
        self.usage["admission_estimated_cost_usd"] = self.admitted_cost
        completion = await self.completion.complete(request, self.context.scope)
        self.versions["provider_model_id"] = completion.provider_model
        self.trace.emit(
            "model.completed",
            self.context.trace_id,
            self.context.request.run_id,
            model_alias=self.policy.model_alias,
            provider_model=completion.provider_model,
            input_tokens=completion.input_tokens,
            output_tokens=completion.output_tokens,
            estimated_cost_usd=completion.estimated_cost_usd,
        )
        for label, amount in [
            ("input_tokens", completion.input_tokens),
            ("output_tokens", completion.output_tokens),
            ("estimated_cost_usd", completion.estimated_cost_usd),
        ]:
            if amount is None:
                self.unknown_usage.add(label)
                self.usage[label] = None
            elif label not in self.unknown_usage:
                self.usage[label] = (self.usage[label] or 0) + amount
        if (
            (self.usage["estimated_cost_usd"] or 0) > self.policy.max_cost_usd
            or (self.usage["input_tokens"] or 0) + (self.usage["output_tokens"] or 0)
            > self.policy.max_total_tokens
            or (self.usage["output_tokens"] or 0) > self.policy.max_output_tokens
        ):
            raise ModelBudgetExceeded("Cumulative model usage exceeds the run budget")
        if completion.tool_calls:
            for call in completion.tool_calls:
                self.tick("tool.requested")
                self.tool_calls += 1
                if self.tool_calls > min(
                    self.policy.max_tool_calls, self.plugin.spec.max_tool_calls
                ):
                    raise RunStopped("TOOL_CALL_LIMIT")
                if call.name not in allowed:
                    raise ToolDenied("Tool not in the effective allowlist")
                result = await self.tools.dispatch(
                    call.name, call.arguments, self.context.scope, effective, self.context.trace_id
                )
                await self.retriever.validate_references(result.evidence, self.context.scope)
                self.evidence = tuple(dict.fromkeys((*self.evidence, *result.evidence)))
                self.observations = (*self.observations, f"tool:{call.name}:{result.content}")
                self.trace.emit(
                    "tool.completed",
                    self.context.trace_id,
                    self.context.request.run_id,
                    tool_count=self.tool_calls,
                )
            return
        try:
            self.output = self.plugin.parse_output(completion.text)
        except ValueError:
            self.retries += 1
            if self.retries > min(self.policy.max_retries, self.plugin.spec.max_retries):
                raise RunStopped("INVALID_STRUCTURED_OUTPUT", "FAILED") from None
            self.observations = (
                *self.observations,
                "Previous output failed the required structured schema; retry once.",
            )

    async def finish(self) -> None:
        self.tick("output.validated")
        result = self.output
        if result is None:
            raise RunStopped("MISSING_OUTPUT", "FAILED")
        OutputGuard().check(result)
        if not result.requires_human_review or not result.evidence:
            raise RunStopped("UNGROUNDED_OUTPUT", "INSUFFICIENT_EVIDENCE")
        if not set(result.evidence).issubset(set(self.evidence)):
            raise RunStopped("UNSUPPORTED_EVIDENCE", "FAILED")
        await self.retriever.validate_references(result.evidence, self.context.scope)
        self.ensure_running()
        self.manifest = await self.artifacts.build(self.context, result, self.versions)
        self.ensure_running()
        await self.artifacts.verify(self.manifest)
        await self.retriever.validate_references(result.evidence, self.context.scope)
        self.ensure_running()
        self.trace.emit(
            "artifacts.published",
            self.context.trace_id,
            self.context.request.run_id,
            evidence_count=len(result.evidence),
        )


class AgentRunner:
    """B0 single-process ledger; durable inbox/outbox/checkpoints are separate B1 ports."""

    def __init__(
        self,
        *,
        graph: ExecutionGraphPort,
        completion: CompletionPort,
        tools: ToolDispatcher,
        retriever: RetrieverPort,
        artifacts: ReviewPackagePort,
        trace: TraceSink,
        policy: RunnerPolicy | None = None,
        max_records: int = 1000,
    ) -> None:
        self.graph, self.completion, self.tools = graph, completion, tools
        self.retriever, self.artifacts, self.trace = retriever, artifacts, trace
        self.policy = policy or RunnerPolicy()
        self.max_records = max_records
        self.records: dict[str, tuple[str, ActorScope, RunOutcome]] = {}
        self.logical_runs: dict[str, str] = {}
        self.active: dict[str, tuple[ActorScope, Cancellation]] = {}
        self.lock = asyncio.Lock()

    @asynccontextmanager
    async def admitted(self, budget_seconds: float) -> AsyncIterator[None]:
        try:
            await asyncio.wait_for(self.lock.acquire(), timeout=budget_seconds)
        except TimeoutError:
            raise RunStopped("ADMISSION_DEADLINE_EXCEEDED") from None
        try:
            yield
        finally:
            self.lock.release()

    async def run(self, context: AgentRunContext, plugin: AnalysisPlugin) -> RunOutcome:
        if (context.request.plugin_id, context.request.plugin_version) != (
            plugin.spec.plugin_id,
            plugin.spec.plugin_version,
        ):
            raise ValueError("plugin_version_mismatch")
        encoded = json.dumps(asdict(context.request), sort_keys=True)
        fingerprint = hashlib.sha256(encoded.encode()).hexdigest()
        timeout = min(self.policy.timeout_seconds, plugin.spec.max_elapsed_seconds)
        deadline = time.monotonic() + timeout
        # Serial B0 execution gives atomic local replay. Distributed locking belongs in B1.
        async with self.admitted(timeout):
            run_id = context.request.run_id
            if run_id in self.records:
                previous_fingerprint, previous_scope, outcome = self.records[run_id]
                if previous_fingerprint != fingerprint or previous_scope != context.scope:
                    raise IdempotencyConflict("run_id_conflict")
                await self.assert_readable(outcome, context.scope)
                self.trace.emit("run.replayed", context.trace_id, run_id, cache_hit=True)
                return outcome
            if context.idempotency_key in self.logical_runs:
                raise IdempotencyConflict("attempt_already_has_run")
            if len(self.records) >= self.max_records:
                raise RunStopped("LOCAL_LEDGER_CAPACITY")
            cancellation = Cancellation()
            self.active[run_id] = (context.scope, cancellation)
            pipeline = AnalysisPipeline(
                context,
                plugin,
                self.policy,
                self.completion,
                self.tools,
                self.retriever,
                self.artifacts,
                self.trace,
                cancellation,
            )
            pipeline.deadline = min(pipeline.deadline, deadline)
            status: RunStatus = "REVIEW_REQUIRED"
            code: str | None = None
            try:
                async with asyncio.timeout(max(0, deadline - time.monotonic())):
                    await self.graph.execute(pipeline)
            except RunStopped as exc:
                status, code = exc.status, exc.code
            except TimeoutError:
                status, code = "INCOMPLETE", "DEADLINE_EXCEEDED"
            except (ToolDenied, ModelPolicyDenied, PermissionError):
                status, code = "FAILED", "UNAUTHORIZED_CAPABILITY_OR_SOURCE"
            except SafetyViolation:
                status, code = "NEEDS_INFORMATION", "CONTENT_POLICY_BLOCKED"
            except ModelBudgetExceeded:
                status, code = "INCOMPLETE", "MODEL_BUDGET_EXCEEDED"
            except GatewayError:
                status, code = "FAILED", "MODEL_UNAVAILABLE"
            except Exception:
                # Never return payloads, exception strings, SDK errors or credentials.
                status, code = "FAILED", "DEPENDENCY_OR_ARTIFACT_FAILURE"
            finally:
                self.active.pop(run_id, None)
            if status == "REVIEW_REQUIRED" and (
                pipeline.output is None or pipeline.manifest is None
            ):
                status, code = "FAILED", "MISSING_REVIEW_PACKAGE"
            pipeline.usage["duration_ms"] = round((time.monotonic() - pipeline.started) * 1000, 3)
            outcome = RunOutcome(
                run_id,
                context.request.correlation_id,
                context.trace_id,
                status,
                code,
                pipeline.output if status == "REVIEW_REQUIRED" else None,
                pipeline.manifest if status == "REVIEW_REQUIRED" else None,
                pipeline.versions,
                pipeline.evidence,
                pipeline.usage,
            )
            self.records[run_id] = (fingerprint, context.scope, outcome)
            self.logical_runs[context.idempotency_key] = run_id
            self.trace.emit(
                "run.completed", context.trace_id, run_id, status=status, reason_code=code
            )
            return outcome

    async def get(self, run_id: str, scope: ActorScope) -> RunOutcome | None:
        record = self.records.get(run_id)
        if not record or record[1] != scope:
            return None
        await self.assert_readable(record[2], scope)
        return record[2]

    async def assert_readable(self, outcome: RunOutcome, scope: ActorScope) -> None:
        refs = outcome.output.evidence if outcome.output else outcome.partial_evidence
        await self.retriever.validate_references(refs, scope)
        if outcome.manifest:
            await self.artifacts.verify(outcome.manifest)

    def cancel(self, run_id: str, scope: ActorScope) -> bool:
        active = self.active.get(run_id)
        if not active or active[0] != scope:
            return False
        active[1].requested = True
        return True
