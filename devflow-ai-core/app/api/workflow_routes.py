import secrets
from typing import Annotated, Any, Literal

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field

from app.config.settings import MvpSettings, Settings
from app.generation.grounded_answer import answer
from app.schemas.workflow_schemas import AiFailure
from app.sdlc.workflow_factory import build_sdlc


class StepRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    projectId: str
    attemptId: str


class AnswerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    contractVersion: Literal["grounded-answer.v1"]
    tenantId: str
    projectId: str
    query: str = Field(min_length=1, max_length=2000)
    evidence: list[dict[str, Any]] = Field(min_length=1, max_length=20)


def install_sdlc_routes(app: FastAPI, cfg: Settings) -> None:
    @app.exception_handler(AiFailure)
    async def failure_response(_request: Request, error: AiFailure) -> JSONResponse:
        status = 503 if error.retryable else 422
        if error.code == "SCOPE_DENIED":
            status = 403
        elif error.code in {"REVIEW_VERSION_CONFLICT", "ATTEMPT_SCOPE_CONFLICT"}:
            status = 409
        return JSONResponse(status_code=status, content={"code": error.code})

    mvp = MvpSettings()
    runner = (
        build_sdlc(
            database_url=cfg.ai_database_url,
            business_url=cfg.business_api_url,
            token=cfg.internal_service_token,
            cfg=mvp,
        )
        if cfg.ai_database_url and cfg.internal_service_token
        else None
    )

    app.state.sdlc_runner = runner
    if runner is not None:
        app.state.close_callbacks.append(runner.aclose)

    bearer = HTTPBearer(scheme_name="internalBearer", auto_error=False)

    def authorize(
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)] = None,
    ) -> None:
        authorization = "Bearer " + credentials.credentials if credentials else ""
        expected = cfg.internal_service_token
        if not expected or not secrets.compare_digest(authorization or "", "Bearer " + expected):
            raise HTTPException(401, "Service authentication required")
        if not runner:
            raise HTTPException(503, "Durable AI execution is not configured")

    async def execute(body: StepRequest) -> None:
        assert runner
        if body.projectId not in mvp.allowed_projects.split(","):
            return
        try:
            await runner.execute(body.projectId, body.attemptId)
        except AiFailure:
            pass  # Durable status contains only the machine error code.

    @app.post(
        "/internal/v1/ai/answers",
        dependencies=[Depends(authorize)],
        tags=["SDLC AI"],
        responses={401: {"description": "Service authentication required"}},
    )
    async def grounded_answer(body: AnswerRequest) -> dict[str, object]:
        if body.tenantId != mvp.tenant_id or body.projectId not in mvp.allowed_projects.split(","):
            raise HTTPException(403, "Scope denied")
        try:
            return await answer(
                query=body.query,
                evidence=body.evidence,
                key=mvp.provider_key.get_secret_value() if mvp.provider_key else None,
                model=mvp.model,
                base_url=mvp.provider_url,
                mock=mvp.sdlc_provider == "mock",
            )
        except AiFailure as error:
            raise HTTPException(503 if error.retryable else 422, error.code) from None

    @app.post(
        "/internal/v1/ai/steps",
        status_code=202,
        dependencies=[Depends(authorize)],
        tags=["SDLC AI"],
        responses={401: {"description": "Service authentication required"}},
    )
    async def submit(body: StepRequest, background: BackgroundTasks) -> dict[str, str]:
        assert runner
        if body.projectId not in mvp.allowed_projects.split(","):
            raise HTTPException(403, "Scope denied")
        task = await runner.client.context(body.projectId, body.attemptId)
        if not task.execution_allowed:
            raise HTTPException(409, "Attempt is not executable")
        background.add_task(execute, body)
        return {"attemptId": body.attemptId, "status": "ACCEPTED"}

    @app.get(
        "/internal/v1/ai/steps/{attempt_id}",
        dependencies=[Depends(authorize)],
        tags=["SDLC AI"],
        responses={401: {"description": "Service authentication required"}},
    )
    async def status(attempt_id: str, projectId: str) -> dict[str, object]:
        assert runner
        if projectId not in mvp.allowed_projects.split(","):
            raise HTTPException(403, "Scope denied")
        await runner.client.context(projectId, attempt_id)
        saved = await runner.store.get(attempt_id)
        if not saved or saved["project_id"] != projectId:
            raise HTTPException(404, "Step unavailable")
        return {
            "attemptId": attempt_id,
            "state": saved["state"],
            "errorCode": saved["error_code"],
            "manifest": saved["manifest"],
            "submitted": bool(saved["submitted_at"]),
        }

    @app.post(
        "/internal/v1/ai/steps/{attempt_id}/cancel",
        status_code=202,
        dependencies=[Depends(authorize)],
        tags=["SDLC AI"],
        responses={401: {"description": "Service authentication required"}},
    )
    async def cancel(attempt_id: str, body: StepRequest) -> dict[str, bool]:
        assert runner
        if body.attemptId != attempt_id or body.projectId not in mvp.allowed_projects.split(","):
            raise HTTPException(403, "Scope denied")
        task = await runner.client.context(body.projectId, attempt_id)
        if not await runner.store.cancel(attempt_id):
            raise HTTPException(409, "Step already completed or absent")
        await runner.client.failed(task, "CANCELLED")
        return {"cancelRequested": True}
