"""Kernel acceptance tests: replay, policy boundaries and bounded failure outcomes."""

import asyncio
import json
from dataclasses import asdict, replace
from pathlib import Path

import pytest

from app.agents import AgentRunContext, AnalysisRequest
from app.agents.analysis_runner import IdempotencyConflict
from app.config.settings import Settings
from app.dependencies import build_container
from app.llm import (
    CompletionRequest,
    CompletionResult,
    CompletionService,
    MockChatModel,
    ModelBudget,
    ToolCall,
)


class CountingProvider:
    def __init__(self) -> None:
        self.calls = 0
        self.mock = MockChatModel()

    async def complete(self, request: CompletionRequest) -> CompletionResult:
        self.calls += 1
        return await self.mock.complete(request)


class ScriptedProvider:
    def __init__(self, mode: str = "valid") -> None:
        self.mode = mode
        self.calls = 0
        self.started = asyncio.Event()
        self.release = asyncio.Event()

    async def complete(self, request: CompletionRequest) -> CompletionResult:
        self.calls += 1
        self.started.set()
        if self.mode == "blocked":
            await self.release.wait()
        if self.mode == "slow":
            await asyncio.sleep(10)
        if self.mode in {"tools_forever", "mutating_tool"}:
            name = "policy.read" if self.mode == "tools_forever" else "jira.write"
            return CompletionResult(
                "",
                "mock-deterministic-v1",
                tool_calls=(ToolCall(name, {"source_id": "demo-policy"}),),
            )
        if self.mode == "invalid" or (self.mode == "invalid_once" and self.calls == 1):
            return CompletionResult("not valid json", "mock-deterministic-v1")
        output: dict[str, object] = {
            "summary": "Synthetic analysis ready for review.",
            "findings": ["The supplied synthetic evidence supports a manual review."],
            "evidence": [asdict(ref) for ref in request.evidence],
            "recommendations": ["A human should inspect the evidence."],
            "uncertainties": [],
            "requires_human_review": True,
        }
        if self.mode == "invented_citation":
            output["evidence"] = [
                {
                    "source_id": "invented-source",
                    "source_version": "v1",
                    "locator": "section#one",
                    "access_scope_id": request.evidence[0].access_scope_id,
                }
            ]
        if self.mode == "approval_field":
            output["approved"] = True
        if self.mode == "skip_review":
            output["requires_human_review"] = False
        if self.mode == "secret":
            output["summary"] = "api_key=unredacted-synthetic-example"
        return CompletionResult(json.dumps(output), "mock-deterministic-v1")


def request(run_id: str = "run-one", attempt: int = 1) -> AnalysisRequest:
    return AnalysisRequest(
        run_id=run_id,
        workflow_instance_id="workflow-one",
        step_id="analysis-one",
        attempt_number=attempt,
        request_text="Analyze the synthetic review policy and evidence.",
        correlation_id="correlation-one",
    )


def context(container: object, value: AnalysisRequest | None = None) -> AgentRunContext:
    # Container is deliberately duck-typed here; tests exercise only its documented public fields.
    from app.dependencies import Container

    assert isinstance(container, Container)
    return AgentRunContext(value or request(), container.scope, "a" * 32)


async def test_generic_end_to_end_artifacts_are_deterministic_and_replayed(tmp_path: Path) -> None:
    provider = CountingProvider()
    container = build_container(Settings(artifact_root=tmp_path), provider=provider)
    plugin = container.plugins.require("generic_analysis", "0.1.0")
    run_context = context(container)
    first = await container.runner.run(run_context, plugin)
    assert first.status == "REVIEW_REQUIRED"
    assert first.output is not None and first.output.requires_human_review
    assert first.manifest is not None
    assert set(first.manifest.artifacts) == {
        "Input.md",
        "Output.md",
        "Review-Package.md",
        "result.json",
        "evidence-manifest.json",
    }
    assert provider.calls == 2  # One bounded policy tool round, then the final answer.
    repeated = await container.runner.run(run_context, plugin)
    assert repeated == first
    assert provider.calls == 2
    paths = await asyncio.to_thread(lambda: tuple(tmp_path.rglob("*.md")))
    assert sorted(path.name for path in paths) == ["Input.md", "Output.md", "Review-Package.md"]
    assert first.versions["prompt_sha256"]
    assert first.versions["provider_model_id"] == "mock-deterministic-v1"


async def test_concurrent_duplicate_is_one_logical_run_and_rework_is_new_attempt(
    tmp_path: Path,
) -> None:
    provider = CountingProvider()
    container = build_container(Settings(artifact_root=tmp_path), provider=provider)
    plugin = container.plugins.require("generic_analysis", "0.1.0")
    first, second = await asyncio.gather(
        container.runner.run(context(container), plugin),
        container.runner.run(context(container), plugin),
    )
    assert first == second and first.status == "REVIEW_REQUIRED"
    assert provider.calls == 2
    assert first.manifest is not None
    rework_request = replace(
        request("run-two", 2),
        previous_output_sha256=first.manifest.artifacts["Output.md"].sha256,
        review_feedback="Make the uncertainty and evidence boundaries explicit.",
    )
    rework = await container.runner.run(context(container, rework_request), plugin)
    assert rework.status == "REVIEW_REQUIRED"
    assert rework.manifest is not None and rework.manifest.attempt_number == 2
    assert rework.manifest.artifacts["Output.md"].uri != first.manifest.artifacts["Output.md"].uri
    assert provider.calls == 4


async def test_idempotency_rejects_changed_payload_logical_key_and_actor(tmp_path: Path) -> None:
    provider = CountingProvider()
    container = build_container(Settings(artifact_root=tmp_path), provider=provider)
    plugin = container.plugins.require("generic_analysis", "0.1.0")
    original = context(container)
    await container.runner.run(original, plugin)
    conflicts = (
        replace(
            original, request=replace(original.request, request_text="Changed synthetic request")
        ),
        replace(original, request=request("different-run-same-attempt")),
        replace(original, scope=replace(original.scope, actor_id="different-actor")),
    )
    for conflict in conflicts:
        with pytest.raises(IdempotencyConflict):
            await container.runner.run(conflict, plugin)
    assert provider.calls == 2
    assert await container.runner.get(original.request.run_id, conflicts[-1].scope) is None


@pytest.mark.parametrize(
    "mode,status,reason",
    [
        ("mutating_tool", "FAILED", "UNAUTHORIZED_CAPABILITY_OR_SOURCE"),
        ("invalid", "FAILED", "INVALID_STRUCTURED_OUTPUT"),
        ("invented_citation", "FAILED", "UNSUPPORTED_EVIDENCE"),
        ("approval_field", "FAILED", "INVALID_STRUCTURED_OUTPUT"),
        ("skip_review", "FAILED", "INVALID_STRUCTURED_OUTPUT"),
        ("secret", "NEEDS_INFORMATION", "CONTENT_POLICY_BLOCKED"),
    ],
)
async def test_untrusted_model_output_never_publishes_review_artifacts(
    tmp_path: Path, mode: str, status: str, reason: str
) -> None:
    provider = ScriptedProvider(mode)
    container = build_container(Settings(artifact_root=tmp_path), provider=provider)
    result = await container.runner.run(
        context(container), container.plugins.require("generic_analysis", "0.1.0")
    )
    assert result.status == status and result.reason_code == reason
    assert result.output is None and result.manifest is None
    assert not await asyncio.to_thread(lambda: tuple(tmp_path.rglob("Output.md")))
    assert provider.calls <= 2


async def test_invalid_structured_output_is_retried_once_and_can_recover(tmp_path: Path) -> None:
    provider = ScriptedProvider("invalid_once")
    container = build_container(Settings(artifact_root=tmp_path), provider=provider)
    result = await container.runner.run(
        context(container), container.plugins.require("generic_analysis", "0.1.0")
    )
    assert result.status == "REVIEW_REQUIRED" and provider.calls == 2


@pytest.mark.parametrize(
    "mode,policy,reason",
    [
        ("valid", {"max_steps": 2}, "STEP_LIMIT"),
        ("tools_forever", {"max_tool_calls": 0}, "TOOL_CALL_LIMIT"),
        ("tools_forever", {"max_steps": 30, "max_model_calls": 1}, "MODEL_CALL_LIMIT"),
        ("slow", {"timeout_seconds": 0.01}, "DEADLINE_EXCEEDED"),
    ],
)
async def test_step_tool_model_and_elapsed_time_limits_return_incomplete(
    tmp_path: Path, mode: str, policy: dict[str, int | float], reason: str
) -> None:
    provider = ScriptedProvider(mode)
    container = build_container(Settings(artifact_root=tmp_path), provider=provider)
    container.runner.policy = replace(container.runner.policy, **policy)
    result = await container.runner.run(
        context(container), container.plugins.require("generic_analysis", "0.1.0")
    )
    assert result.status == "INCOMPLETE" and result.reason_code == reason
    assert result.output is None and result.manifest is None
    assert provider.calls <= 1


async def test_input_admission_budget_blocks_model_before_call(tmp_path: Path) -> None:
    provider = CountingProvider()
    container = build_container(Settings(artifact_root=tmp_path), provider=provider)
    container.runner.completion = CompletionService(
        provider, budget=ModelBudget(max_input_tokens=1)
    )
    result = await container.runner.run(
        context(container), container.plugins.require("generic_analysis", "0.1.0")
    )
    assert result.status == "INCOMPLETE" and result.reason_code == "MODEL_BUDGET_EXCEEDED"
    assert provider.calls == 0 and result.manifest is None


async def test_cancel_requires_same_actor_scope_and_stops_before_publication(
    tmp_path: Path,
) -> None:
    provider = ScriptedProvider("blocked")
    container = build_container(Settings(artifact_root=tmp_path), provider=provider)
    run_context = context(container)
    task = asyncio.create_task(
        container.runner.run(run_context, container.plugins.require("generic_analysis", "0.1.0"))
    )
    await asyncio.wait_for(provider.started.wait(), timeout=2)
    assert not container.runner.cancel("run-one", replace(container.scope, actor_id="other-actor"))
    assert container.runner.cancel("run-one", container.scope)
    provider.release.set()
    result = await asyncio.wait_for(task, timeout=2)
    assert result.status == "CANCELLED" and result.reason_code == "CANCELLED"
    assert result.manifest is None and result.output is None
    assert not container.runner.cancel("run-one", container.scope)


async def test_emergency_stop_never_calls_model(tmp_path: Path) -> None:
    provider = CountingProvider()
    container = build_container(
        Settings(artifact_root=tmp_path, emergency_stop=True), provider=provider
    )
    result = await container.runner.run(
        context(container), container.plugins.require("generic_analysis", "0.1.0")
    )
    assert result.status == "CANCELLED" and result.reason_code == "EMERGENCY_STOP"
    assert provider.calls == 0 and result.manifest is None
