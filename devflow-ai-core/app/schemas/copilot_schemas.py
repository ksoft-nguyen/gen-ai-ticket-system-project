from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class Wire(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)


class HistoryMessage(Wire):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=1500)


class CopilotRequest(Wire):
    contract_version: Literal["employee-copilot.v1"]
    run_id: str = Field(min_length=1, max_length=200)
    execution_id: str = Field(min_length=1, max_length=240)
    conversation_id: str = Field(min_length=1, max_length=200)
    tenant_id: str
    project_id: str
    actor_id: str
    actor_scope_ref: str
    user_text: str = Field(min_length=1, max_length=2500)
    history: list[HistoryMessage] = Field(max_length=10)
    evidence: list[dict[str, Any]] = Field(max_length=10)
    locale: Literal["en-US", "en-GB"] = "en-US"


class Draft(Wire):
    type: Literal["SOFTWARE_SUPPORT", "APPLICATION_ACCESS", "DEVICE_PROVISIONING"]
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=18, max_length=10000)
    service: str | None
    environment: str | None
    impact: str | None
    expected: str | None
    actual: str | None
    first_observed_at: datetime | None


class Citation(Wire):
    evidence_id: str
    quote: str = Field(min_length=1, max_length=1000)


class Proposal(Wire):
    answer_markdown: str = Field(min_length=1, max_length=8000)
    answer_kind: Literal["evidence_guidance", "policy", "clarification", "draft", "refusal"]
    citations: list[Citation] = Field(max_length=10)
    unverified_hypotheses: list[str] = Field(max_length=10)
    suggested_actions: list[str] = Field(max_length=10)
    missing_fields: list[str] = Field(max_length=12)
    proposed_ticket_draft: Draft | None
