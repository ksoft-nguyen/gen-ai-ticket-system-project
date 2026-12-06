import asyncio
from dataclasses import replace

import pytest

from app.shared import ActorScope, EvidenceReference
from app.tools import ToolDenied, ToolDispatcher, ToolFailure, ToolResult, ToolSpec, demo_dispatcher


def scope() -> ActorScope:
    return ActorScope(
        tenant_id="tenant-a",
        project_id="project-a",
        actor_id="actor-a",
        scope_id="scope-a",
        capabilities=frozenset({"policy.read"}),
        allowed_source_ids=frozenset({"demo-policy"}),
    )


async def test_demo_policy_requires_scope_and_returns_immutable_provenance() -> None:
    result = await demo_dispatcher().dispatch(
        "policy.read", {"source_id": "demo-policy"}, scope(), frozenset({"policy.read"}), "trace-a"
    )
    assert "human review" in result.content
    assert result.evidence == (
        EvidenceReference("demo-policy", "v1", "synthetic://demo-policy#review", "scope-a"),
    )


@pytest.mark.parametrize(
    "name,args",
    [
        ("jira.write", {"source_id": "demo-policy"}),
        ("policy.read", {"source_id": "other-tenant"}),
        ("policy.read", {"source_id": "demo-policy", "tenant_id": "other"}),
        ("policy.read", {"url": "https://untrusted.example"}),
        ("policy.read", {"source_id": ["demo-policy"]}),
    ],
)
async def test_untrusted_tool_names_arguments_and_sources_are_denied(
    name: str, args: dict[str, object]
) -> None:
    with pytest.raises(ToolDenied):
        await demo_dispatcher().dispatch(name, args, scope(), frozenset({"policy.read"}), "trace-a")


async def test_both_actor_and_execution_capabilities_are_required() -> None:
    for actor, allowed in (
        (replace(scope(), capabilities=frozenset()), frozenset({"policy.read"})),
        (scope(), frozenset()),
    ):
        with pytest.raises(ToolDenied):
            await demo_dispatcher().dispatch(
                "policy.read", {"source_id": "demo-policy"}, actor, allowed, "trace-a"
            )


class FakeReadTool:
    def __init__(self, result: ToolResult, delay: float = 0) -> None:
        self.result = result
        self.delay = delay

    async def invoke(self, args: dict[str, object], actor: ActorScope) -> ToolResult:
        await asyncio.sleep(self.delay)
        return self.result


async def test_tool_timeout_output_size_and_returned_scope_are_checked() -> None:
    cases = [
        (
            ToolSpec(
                "policy.read",
                "policy.read",
                FakeReadTool(ToolResult("x" * 20)),
                max_output_bytes=10,
            ),
            ToolFailure,
        ),
        (
            ToolSpec(
                "policy.read",
                "policy.read",
                FakeReadTool(ToolResult("x"), delay=1),
                timeout_seconds=0.001,
            ),
            ToolFailure,
        ),
        (
            ToolSpec(
                "policy.read",
                "policy.read",
                FakeReadTool(
                    ToolResult("x", (EvidenceReference("demo-policy", "v1", "x", "other-scope"),))
                ),
            ),
            ToolDenied,
        ),
    ]
    for spec, error in cases:
        with pytest.raises(error):
            await ToolDispatcher((spec,)).dispatch(
                "policy.read",
                {"source_id": "demo-policy"},
                scope(),
                frozenset({"policy.read"}),
                "trace-a",
            )


def test_mutating_tools_cannot_be_registered() -> None:
    with pytest.raises(ValueError):
        ToolDispatcher(
            (
                ToolSpec(
                    "policy.read", "policy.read", FakeReadTool(ToolResult("x")), read_only=False
                ),
            )
        )
