from dataclasses import dataclass
from typing import Protocol

from app.agents import AgentRunContext, AnalysisResult


@dataclass(frozen=True)
class ArtifactReference:
    artifact_id: str
    uri: str
    sha256: str
    media_type: str
    size_bytes: int


@dataclass(frozen=True)
class PublishedArtifacts:
    schema_version: str
    run_id: str
    step_id: str
    attempt_number: int
    prompt_version: str
    result_schema_version: str
    artifacts: dict[str, ArtifactReference]


class ArtifactStorePort(Protocol):
    async def publish(
        self, key: str, files: dict[str, str], context: AgentRunContext, versions: dict[str, str]
    ) -> PublishedArtifacts: ...

    async def verify(self, manifest: PublishedArtifacts) -> None: ...


class ReviewPackagePort(Protocol):
    async def build(
        self, context: AgentRunContext, result: AnalysisResult, versions: dict[str, str]
    ) -> PublishedArtifacts: ...

    async def verify(self, manifest: PublishedArtifacts) -> None: ...
