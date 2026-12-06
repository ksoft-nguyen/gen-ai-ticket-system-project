"""Bounded metadata-only telemetry. Prompts, bodies and credentials are never accepted."""

import json
import re
import sys
from collections import deque
from dataclasses import asdict, dataclass
from typing import Protocol, TextIO


@dataclass(frozen=True)
class TraceEvent:
    event: str
    trace_id: str
    run_id: str
    metadata: dict[str, str | int | float | bool | None]


class TraceSink(Protocol):
    def emit(self, event: str, trace_id: str, run_id: str, **metadata: object) -> None: ...


_ALLOWED = frozenset(
    {
        "status",
        "reason_code",
        "model_alias",
        "provider_model",
        "prompt_version",
        "tool_policy_version",
        "retrieval_index_version",
        "plugin_version",
        "step_count",
        "tool_count",
        "evidence_count",
        "duration_ms",
        "input_tokens",
        "output_tokens",
        "estimated_cost_usd",
        "attempt",
        "cache_hit",
        "schema_version",
    }
)


def _event(event: str, trace_id: str, run_id: str, metadata: dict[str, object]) -> TraceEvent:
    if any(not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", v) for v in (event, trace_id, run_id)):
        raise ValueError("Trace identifiers must be bounded opaque identifiers")
    bounded: dict[str, str | int | float | bool | None] = {}
    for key, value in metadata.items():
        if key not in _ALLOWED or not isinstance(value, (str, int, float, bool, type(None))):
            raise ValueError("Telemetry accepts approved scalar metadata only")
        if isinstance(value, str) and not re.fullmatch(r"[A-Za-z0-9_.:/-]{0,128}", value):
            raise ValueError("Telemetry metadata must be an opaque label")
        bounded[key] = value
    json.dumps(bounded, allow_nan=False)
    return TraceEvent(event, trace_id, run_id, bounded)


class InMemoryTraceSink:
    def __init__(self, max_events: int = 1_000) -> None:
        if max_events < 1:
            raise ValueError("Trace retention must be bounded")
        self.events: deque[TraceEvent] = deque(maxlen=max_events)

    def emit(self, event: str, trace_id: str, run_id: str, **metadata: object) -> None:
        self.events.append(_event(event, trace_id, run_id, metadata))


class JsonTraceSink:
    def __init__(self, stream: TextIO | None = None) -> None:
        self.stream = stream if stream is not None else sys.stdout

    def emit(self, event: str, trace_id: str, run_id: str, **metadata: object) -> None:
        record = _event(event, trace_id, run_id, metadata)
        self.stream.write(json.dumps(asdict(record), sort_keys=True, allow_nan=False) + "\n")
        self.stream.flush()
