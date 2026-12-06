from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

Identifier = Annotated[str, Field(min_length=1, max_length=100)]
ShortText = Annotated[str, Field(max_length=200)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Payload(StrictModel):
    ticket_id: str = Field(min_length=1, max_length=100)
    contract_version: Literal["ai-triage.v1"]


class Command(StrictModel):
    schema_version: Literal["1.0"]
    event_type: Literal["ai.triage.requested.v1", "workflow.resume.v1"]
    message_id: str = Field(min_length=1, max_length=100)
    correlation_id: str = Field(min_length=1, max_length=100)
    causation_id: str = Field(min_length=1, max_length=100)
    occurred_at: str = Field(json_schema_extra={"format": "date-time"})
    producer: Literal["devflow-business-platform"]
    tenant_id: str = Field(min_length=1, max_length=100)
    project_id: str = Field(min_length=1, max_length=100)
    workflow_instance_id: str = Field(min_length=1, max_length=100)
    step_id: Literal["incident-triage"]
    step_attempt_id: str = Field(min_length=1, max_length=100)
    payload: Payload

    @field_validator("occurred_at")
    @classmethod
    def valid_timestamp(cls, value: str) -> str:
        parsed = datetime.fromisoformat(value)
        if parsed.tzinfo is None:
            raise ValueError("Timezone is required")
        return value


Category = Literal["SOFTWARE_SUPPORT", "DEVICE_PROVISIONING", "APPLICATION_ACCESS"]
Level = Literal["LOW", "MEDIUM", "HIGH"]


class TicketContext(StrictModel):
    ticket_id: Identifier
    tenant_id: Identifier
    project_id: Identifier
    workflow_instance_id: Identifier
    step_attempt_id: Identifier
    correlation_id: Identifier
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=10000)
    category: Category
    feedback: str = Field(max_length=4000)
    attempt_number: int = Field(ge=1)


class TriageResult(StrictModel):
    category: Category
    impact: Level
    urgency: Level
    missing_fields: list[ShortText] = Field(max_length=20)
    summary: str = Field(min_length=1, max_length=2000)
    evidence_refs: list[ShortText] = Field(max_length=20)


class Documents(StrictModel):
    input: str = Field(min_length=1, max_length=50000)
    output: str = Field(min_length=1, max_length=50000)
    review: str = Field(min_length=1, max_length=50000)


class AiResult(StrictModel):
    contract_version: Literal["ai-result.v1"]
    tenant_id: Identifier
    project_id: Identifier
    ticket_id: Identifier
    workflow_instance_id: Identifier
    step_attempt_id: Identifier
    correlation_id: Identifier
    result: TriageResult
    documents: Documents
    prompt_version: Literal["triage-prompt@1"]
    model_id: Literal["mock-classifier-v1"]
