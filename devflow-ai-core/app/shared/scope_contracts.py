import re
from dataclasses import dataclass


def require_identifier(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}", value) or value in {".", ".."}:
        raise ValueError("invalid_identifier")
    return value


@dataclass(frozen=True)
class ActorScope:
    """Verified by the boundary, never constructed from model or request claims."""

    tenant_id: str
    project_id: str
    actor_id: str
    scope_id: str
    capabilities: frozenset[str]
    allowed_source_ids: frozenset[str]
    data_classification: str = "synthetic"

    def __post_init__(self) -> None:
        for value in (self.tenant_id, self.project_id, self.actor_id, self.scope_id):
            require_identifier(value)
        if self.data_classification not in {"synthetic", "public", "approved_internal"}:
            raise ValueError("unsupported_data_classification")


@dataclass(frozen=True)
class EvidenceReference:
    source_id: str
    source_version: str
    locator: str
    access_scope_id: str
