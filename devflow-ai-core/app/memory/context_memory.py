import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Protocol

from app.retrieval import EvidenceAuthorizer
from app.shared import ActorScope, EvidenceReference


@dataclass(frozen=True)
class WorkingContext:
    """Current attempt only; never an approval record or durable checkpoint."""

    run_id: str
    text: str

    def __post_init__(self) -> None:
        _validate_summary(self.text)


@dataclass(frozen=True)
class ApprovedProjectFact:
    fact_id: str
    text: str
    tenant_id: str
    project_id: str
    evidence: EvidenceReference


class ProjectFactReader(Protocol):
    async def read(self, scope: ActorScope) -> tuple[ApprovedProjectFact, ...]: ...


@dataclass(frozen=True)
class Episode:
    run_id: str
    summary: str
    tenant_id: str
    project_id: str
    actor_id: str
    scope_id: str
    expires_at: datetime
    source_refs: tuple[EvidenceReference, ...] = ()


class EpisodeStore(Protocol):
    async def append(
        self,
        run_id: str,
        summary: str,
        scope: ActorScope,
        source_refs: tuple[EvidenceReference, ...] = (),
    ) -> None: ...

    async def read(self, scope: ActorScope) -> tuple[Episode, ...]: ...


def _validate_summary(summary: str) -> None:
    if not summary.strip() or len(summary) > 4_000:
        raise ValueError("memory_summary_invalid")
    if re.search(r"(?i)\bbearer\s+\S+|\b(?:password|api[_-]?key|secret|token)\s*[:=]", summary):
        raise ValueError("memory_secret_rejected")


class InMemoryProjectFactReader:
    """Accepts trusted approved-fact snapshots at composition; no fact-write method."""

    def __init__(
        self, facts: tuple[ApprovedProjectFact, ...], authorizer: EvidenceAuthorizer
    ) -> None:
        self._facts = facts
        self._authorizer = authorizer

    async def read(self, scope: ActorScope) -> tuple[ApprovedProjectFact, ...]:
        if "memory.read" not in scope.capabilities:
            raise PermissionError("memory_read_denied")
        return tuple(
            fact
            for fact in self._facts
            if fact.tenant_id == scope.tenant_id
            and fact.project_id == scope.project_id
            and self._authorizer.authorized(fact.evidence, scope)
        )


class InMemoryEpisodeStore:
    def __init__(
        self,
        *,
        retention: timedelta = timedelta(hours=1),
        max_entries: int = 100,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
        authorizer: EvidenceAuthorizer | None = None,
    ) -> None:
        if (
            retention <= timedelta(0)
            or retention > timedelta(days=7)
            or not 1 <= max_entries <= 1_000
        ):
            raise ValueError("memory_retention_invalid")
        self._retention = retention
        self._max_entries = max_entries
        self._clock = clock
        self._authorizer = authorizer
        self._episodes: list[Episode] = []

    def _purge(self) -> None:
        now = self._clock()
        self._episodes = [episode for episode in self._episodes if episode.expires_at > now]

    async def append(
        self,
        run_id: str,
        summary: str,
        scope: ActorScope,
        source_refs: tuple[EvidenceReference, ...] = (),
    ) -> None:
        if "memory.write" not in scope.capabilities:
            raise PermissionError("memory_write_denied")
        _validate_summary(summary)
        if source_refs and (
            self._authorizer is None
            or any(not self._authorizer.authorized(ref, scope) for ref in source_refs)
        ):
            raise PermissionError("memory_source_reference_denied")
        self._purge()
        self._episodes.append(
            Episode(
                run_id,
                summary,
                scope.tenant_id,
                scope.project_id,
                scope.actor_id,
                scope.scope_id,
                self._clock() + self._retention,
                source_refs,
            )
        )
        self._episodes = self._episodes[-self._max_entries :]

    async def read(self, scope: ActorScope) -> tuple[Episode, ...]:
        if "memory.read" not in scope.capabilities:
            raise PermissionError("memory_read_denied")
        self._purge()
        return tuple(
            episode
            for episode in self._episodes
            if episode.tenant_id == scope.tenant_id
            and episode.project_id == scope.project_id
            and episode.actor_id == scope.actor_id
            and episode.scope_id == scope.scope_id
            and (
                not episode.source_refs
                or self._authorizer is not None
                and all(self._authorizer.authorized(ref, scope) for ref in episode.source_refs)
            )
        )


__all__ = [
    "ApprovedProjectFact",
    "Episode",
    "EpisodeStore",
    "InMemoryEpisodeStore",
    "InMemoryProjectFactReader",
    "ProjectFactReader",
    "WorkingContext",
]
