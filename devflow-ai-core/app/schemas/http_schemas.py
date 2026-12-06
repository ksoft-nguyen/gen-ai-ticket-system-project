"""HTTP response schemas owned by the API boundary."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.retrieval import SearchHit
from app.schemas.agent_schemas import ArtifactReference, PluginIdentity


class HttpResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ApiError(HttpResponse):
    detail: str


class LivenessResponse(HttpResponse):
    status: Literal["ok"]
    mode: Literal["mock"]


class ReadinessResponse(HttpResponse):
    status: Literal["ready"]


class CapabilitiesResponse(HttpResponse):
    schema_version: Literal["devflow.ai.capabilities.v1"]
    mode: Literal["mock"]
    plugins: list[PluginIdentity]
    tool_capabilities: list[str]
    model_alias: str
    data_release: str
    generic_transport_enabled: Literal[False]
    generic_persistence: Literal["bounded-process-memory"]


class EmptyArtifactsResponse(HttpResponse):
    run_id: str
    artifacts: dict[str, ArtifactReference] = Field(max_length=0)


class CancellationResponse(HttpResponse):
    status: Literal["CANCELLATION_REQUESTED"]


class RetrievalResponse(HttpResponse):
    hits: list[SearchHit]


class IncidentRunResponse(HttpResponse):
    attempt_id: str
    status: Literal["OUTPUT_READY"]
