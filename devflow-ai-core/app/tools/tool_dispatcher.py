"""Tool authorization is deterministic and independent of model decisions."""

import asyncio
import json
from dataclasses import asdict

from app.shared import ActorScope
from app.tools.tool_contracts import ToolDenied, ToolFailure, ToolResult, ToolSpec


class ToolDispatcher:
    def __init__(self, tools: tuple[ToolSpec, ...], policy_version: str = "tools-v1") -> None:
        self.tools = {tool.name: tool for tool in tools}
        self.policy_version = policy_version
        if len(self.tools) != len(tools):
            raise ValueError("Duplicate tool names")
        if any(
            not tool.read_only
            or tool.capability not in {"knowledge.read", "policy.read"}
            or tool.name != tool.capability
            or tool.timeout_seconds <= 0
            or tool.max_input_bytes < 1
            or tool.max_output_bytes < 1
            for tool in tools
        ):
            raise ValueError("Only bounded, approved read tools can be registered")

    async def dispatch(
        self,
        name: str,
        args: dict[str, object],
        scope: ActorScope,
        allowed_capabilities: frozenset[str],
        trace_id: str,
    ) -> ToolResult:
        tool = self.tools.get(name)
        if (
            tool is None
            or tool.capability not in scope.capabilities
            or tool.capability not in allowed_capabilities
            or not trace_id
        ):
            raise ToolDenied("Tool is not allowed by the trusted execution policy")
        # Narrow B0 schemas: connectors add typed adapters rather than arbitrary URLs.
        if set(args) != {"source_id"} or not isinstance(args.get("source_id"), str):
            raise ToolDenied("Tool requires exactly one source_id string argument")
        if args["source_id"] not in scope.allowed_source_ids:
            raise ToolDenied("Tool source is outside the trusted scope")
        try:
            encoded = json.dumps(args, allow_nan=False)
        except (ValueError, TypeError) as exc:
            raise ToolDenied("Tool arguments must be finite JSON") from exc
        if len(encoded.encode()) > tool.max_input_bytes:
            raise ToolDenied("Tool arguments exceed the byte limit")
        try:
            async with asyncio.timeout(tool.timeout_seconds):
                result = await tool.handler.invoke(dict(args), scope)
        except TimeoutError as exc:
            raise ToolFailure("Read tool timed out") from exc
        except (ToolDenied, ToolFailure):
            raise
        except Exception as exc:
            raise ToolFailure("Read tool failed") from exc
        if len(json.dumps(asdict(result), ensure_ascii=False).encode()) > tool.max_output_bytes:
            raise ToolFailure("Tool output exceeds the byte limit")
        if any(
            evidence.access_scope_id != scope.scope_id
            or evidence.source_id not in scope.allowed_source_ids
            or evidence.source_id != args["source_id"]
            for evidence in result.evidence
        ):
            raise ToolDenied("Tool returned evidence outside its requested source scope")
        return result
