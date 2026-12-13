from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

ID = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$")]
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Text = Annotated[str, Field(min_length=1, max_length=4000)]


class StrictContract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class GenericAnalysisInput(StrictContract):
    schema_version: Literal["devflow.ai.generic-analysis-input.v1"]
    run_id: ID
    workflow_instance_id: ID
    step_id: ID
    attempt_number: int = Field(ge=1, le=1000)
    correlation_id: ID
    scope_ref: ID
    request_text: str = Field(min_length=1, max_length=65536)
    plugin_id: ID = "generic_analysis"
    plugin_version: str = Field(default="0.1.0", pattern=r"^\d+\.\d+\.\d+$")
    previous_output_sha256: Digest | None = None
    review_feedback: str = Field(default="", max_length=4000)


class EvidenceContract(StrictContract):
    source_id: ID
    source_version: str = Field(min_length=1, max_length=100)
    locator: str = Field(min_length=1, max_length=500)
    access_scope_id: ID


class GenericAnalysisOutput(StrictContract):
    summary: Text
    findings: list[Text] = Field(max_length=20)
    evidence: list[EvidenceContract] = Field(max_length=20)
    recommendations: list[Text] = Field(max_length=20)
    uncertainties: list[Text] = Field(max_length=20)
    requires_human_review: Literal[True] = True


class ArtifactReference(StrictContract):
    artifact_id: Digest
    uri: str = Field(min_length=1, max_length=1000)
    sha256: Digest
    media_type: Literal["text/markdown", "application/json"]
    size_bytes: int = Field(ge=1, le=262144)


class ArtifactManifest(StrictContract):
    schema_version: Literal["devflow.ai.artifacts.v1"]
    run_id: ID
    step_id: ID
    attempt_number: int = Field(ge=1)
    prompt_version: str
    result_schema_version: Literal["devflow.ai.generic-analysis-output.v1"]
    artifacts: dict[str, ArtifactReference] = Field(
        json_schema_extra={
            "required": [
                "Input.md",
                "Output.md",
                "Review-Package.md",
                "result.json",
                "evidence-manifest.json",
            ],
            "minProperties": 5,
            "maxProperties": 5,
            "propertyNames": {
                "enum": [
                    "Input.md",
                    "Output.md",
                    "Review-Package.md",
                    "result.json",
                    "evidence-manifest.json",
                ]
            },
        }
    )

    @model_validator(mode="after")
    def required_files(self) -> "ArtifactManifest":
        if set(self.artifacts) != {
            "Input.md",
            "Output.md",
            "Review-Package.md",
            "result.json",
            "evidence-manifest.json",
        }:
            raise ValueError("invalid_artifact_set")
        return self


class GenericRunResponse(StrictContract):
    schema_version: Literal["devflow.ai.run.v1"] = "devflow.ai.run.v1"
    run_id: ID
    correlation_id: ID
    trace_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    status: Literal[
        "REVIEW_REQUIRED",
        "FAILED",
        "CANCELLED",
        "NEEDS_INFORMATION",
        "INSUFFICIENT_EVIDENCE",
        "INCOMPLETE",
    ]
    reason_code: str | None
    output: GenericAnalysisOutput | None
    manifest: ArtifactManifest | None
    versions: dict[str, str]
    partial_evidence: list[EvidenceContract] = Field(default_factory=list, max_length=20)
    usage: dict[str, int | float | None] = Field(default_factory=dict)


class RetrievalInput(StrictContract):
    query: str = Field(min_length=1, max_length=4000)
    scope_ref: ID
    max_results: int = Field(default=5, ge=1, le=20)


class GraphNeighborsInput(StrictContract):
    scope_ref: ID
    entity_ids: list[ID] = Field(min_length=1, max_length=10)
    depth: int = Field(default=1, ge=1, le=3)


class PluginIdentity(StrictContract):
    id: ID
    version: str = Field(pattern=r"^\d+\.\d+\.\d+$")


class InputArtifact(StrictContract):
    artifact_uri: str = Field(min_length=1, max_length=1000, pattern=r"^(s3|local)://[^\s]+$")
    sha256: Digest


class StepRequested(StrictContract):
    event_id: ID
    event_type: Literal["ai.step.requested.v1"]
    schema_version: Literal[1]
    occurred_at: str = Field(
        min_length=20, max_length=40, json_schema_extra={"format": "date-time"}
    )
    correlation_id: ID
    causation_id: ID
    tenant_id: ID
    project_id: ID
    workflow_instance_id: ID
    step_id: ID
    attempt_number: int = Field(ge=1, le=1000)
    idempotency_key: str = Field(min_length=1, max_length=400)
    plugin: PluginIdentity
    input: InputArtifact
    authorization_scope_ref: ID
    deadline_at: str = Field(
        min_length=20, max_length=40, json_schema_extra={"format": "date-time"}
    )

    @model_validator(mode="after")
    def valid_deadline(self) -> "StepRequested":
        start, end = (
            datetime.fromisoformat(self.occurred_at),
            datetime.fromisoformat(self.deadline_at),
        )
        if start.tzinfo is None or end.tzinfo is None or end <= start:
            raise ValueError("timezone_and_future_deadline_required")
        return self


class StepCompleted(StrictContract):
    event_id: ID
    event_type: Literal["ai.step.completed.v1"]
    schema_version: Literal[1]
    correlation_id: ID
    workflow_instance_id: ID
    step_id: ID
    attempt_number: int = Field(ge=1)
    run_id: ID
    status: Literal[
        "REVIEW_REQUIRED",
        "FAILED",
        "CANCELLED",
        "NEEDS_INFORMATION",
        "INSUFFICIENT_EVIDENCE",
        "INCOMPLETE",
    ]
    result_schema_version: Literal["devflow.ai.generic-analysis-output.v1"]
    artifacts_manifest_uri: str | None
    result_sha256: Digest | None
    evidence_count: int = Field(ge=0, le=20)
    prompt_version: str
    model_alias: str
