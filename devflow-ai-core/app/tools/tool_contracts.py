"""Typed, read-only tool execution contracts."""

from dataclasses import dataclass
from typing import Protocol

from app.shared import ActorScope, EvidenceReference


class ToolDenied(ValueError):
    pass


class ToolFailure(RuntimeError):
    pass


@dataclass(frozen=True)
class ToolResult:
    content: str
    evidence: tuple[EvidenceReference, ...] = ()


class ReadToolPort(Protocol):
    async def invoke(self, arguments: dict[str, object], scope: ActorScope) -> ToolResult: ...


@dataclass(frozen=True)
class ToolSpec:
    name: str
    capability: str
    handler: ReadToolPort
    timeout_seconds: float = 3.0
    max_input_bytes: int = 4_096
    max_output_bytes: int = 8_192
    read_only: bool = True
