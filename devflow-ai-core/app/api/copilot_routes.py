"""Internal-only employee assistance composition; public identity remains in NestJS."""

import asyncio
import logging
import secrets
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict

from app.config.settings import CopilotSettings, MvpSettings, Settings
from app.llm import CompletionService, LangChainChatModel, ModelBudget, ModelSpec
from app.plugins.employee_copilot.checkpoint_store import CopilotCheckpointStore
from app.plugins.employee_copilot.copilot_graph import (
    CopilotMockModel,
    EmployeeCopilotGraph,
)
from app.schemas.copilot_schemas import CopilotRequest

logger = logging.getLogger(__name__)


class ForgetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    tenant_id: str
    project_id: str
    conversation_id: str


def install_copilot_routes(app: FastAPI, cfg: Settings) -> None:
    mvp, settings = MvpSettings(), CopilotSettings()
    mock = mvp.sdlc_provider == "mock"
    provider = (
        CopilotMockModel()
        if mock
        else LangChainChatModel(
            key=mvp.provider_key.get_secret_value() if mvp.provider_key else "",
            model=mvp.model,
            base_url=mvp.provider_url,
            timeout=mvp.provider_timeout_seconds,
            max_retries=mvp.provider_max_retries,
        )
    )
    gateway = CompletionService(
        provider,
        catalog=(
            ModelSpec(
                alias="employee-copilot",
                provider_model="mock-deterministic-v1" if mock else mvp.model,
                allowed_classifications=frozenset({"synthetic"})
                if mock
                else frozenset({"approved_internal"}),
                max_input_tokens=10000,
                max_output_tokens=1500,
                input_cost_per_million=0 if mock else settings.input_usd_per_million,
                output_cost_per_million=0 if mock else settings.output_usd_per_million,
            ),
        ),
        budget=ModelBudget(
            max_input_tokens=10000,
            max_output_tokens=1500,
            max_cost_usd=settings.max_cost_usd,
            timeout_seconds=50,
            max_output_bytes=40000,
        ),
    )
    if isinstance(provider, LangChainChatModel):
        app.state.close_callbacks.append(provider.aclose)
    admission = asyncio.Semaphore(mvp.max_concurrency)
    graph = EmployeeCopilotGraph(gateway, mock=mock)
    store = CopilotCheckpointStore(cfg.ai_database_url) if cfg.ai_database_url else None
    bearer = HTTPBearer(scheme_name="internalBearer", auto_error=False)

    def authorize(
        credentials: Annotated[
            HTTPAuthorizationCredentials | None, Depends(bearer)
        ] = None,
    ) -> None:
        if (
            not cfg.internal_service_token
            or credentials is None
            or not secrets.compare_digest(
                credentials.credentials, cfg.internal_service_token
            )
        ):
            raise HTTPException(401, "Service authentication required")
        if store is None:
            raise HTTPException(503, "Durable Copilot execution is not configured")

    def scope(tenant: str, project: str) -> None:
        if tenant != mvp.tenant_id or project not in mvp.allowed_projects.split(","):
            raise HTTPException(403, "Scope denied")

    @app.post(
        "/internal/v1/ai/copilot/turns",
        dependencies=[Depends(authorize)],
        tags=["Employee Copilot"],
        responses={401: {"description": "Internal service authentication required"}},
    )
    async def turn(body: CopilotRequest) -> dict[str, object]:
        scope(body.tenant_id, body.project_id)
        assert store is not None
        try:
            async with admission:
                return await store.execute(body, graph)
        except Exception as error:
            known_codes = {
                "LLM_OUTPUT_INVALID",
                "MODEL_UNAVAILABLE",
                "MODEL_REFUSED_OR_TRUNCATED",
                "LLM_RATE_LIMITED",
                "CONTENT_POLICY_BLOCKED",
                "MODEL_BUDGET_EXCEEDED",
                "unverified_citation",
                "missing_grounding",
                "unsolicited_ticket_draft",
                "invalid_ticket_draft",
                "unverified_ticket_field",
            }
            detail = str(error) if str(error) in known_codes else type(error).__name__
            logger.warning(
                "ai.copilot.turn_failed error_type=%s reason=%s",
                type(error).__name__,
                detail,
            )
            raise HTTPException(503, "MODEL_UNAVAILABLE") from None

    @app.post(
        "/internal/v1/ai/copilot/forget",
        dependencies=[Depends(authorize)],
        tags=["Employee Copilot"],
        responses={401: {"description": "Internal service authentication required"}},
    )
    async def forget(body: ForgetRequest) -> dict[str, bool]:
        scope(body.tenant_id, body.project_id)
        assert store is not None
        await store.forget(body.tenant_id, body.project_id, body.conversation_id)
        return {"deleted": True}
