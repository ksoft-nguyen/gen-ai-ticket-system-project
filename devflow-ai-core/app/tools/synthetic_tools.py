"""Synthetic B0 read tools; no network, database or business side effects."""

from app.shared import ActorScope, EvidenceReference
from app.tools.tool_contracts import ToolDenied, ToolResult, ToolSpec
from app.tools.tool_dispatcher import ToolDispatcher


class SyntheticReadTool:
    def __init__(self, *, policy: bool = False) -> None:
        self.policy = policy

    async def invoke(self, arguments: dict[str, object], scope: ActorScope) -> ToolResult:
        if scope.data_classification != "synthetic":
            raise ToolDenied("Synthetic tools accept synthetic scopes only")
        source_id = str(arguments["source_id"])
        if self.policy and source_id != "demo-policy":
            raise ToolDenied("No approved policy is registered for this source")
        text = (
            "Synthetic policy: recommendations require human review before business action."
            if self.policy
            else "Synthetic knowledge reference for a bounded generic analysis."
        )
        return ToolResult(
            content=text,
            evidence=(
                EvidenceReference(
                    source_id=source_id,
                    source_version="v1",
                    locator=(
                        "synthetic://demo-policy#review"
                        if self.policy
                        else f"synthetic://{source_id}#summary"
                    ),
                    access_scope_id=scope.scope_id,
                ),
            ),
        )


def demo_dispatcher() -> ToolDispatcher:
    return ToolDispatcher(
        (
            ToolSpec("policy.read", "policy.read", SyntheticReadTool(policy=True)),
            ToolSpec("knowledge.read", "knowledge.read", SyntheticReadTool()),
        )
    )
