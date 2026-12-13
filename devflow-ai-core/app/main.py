import json
import re
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import asdict
from typing import Annotated, Any
from uuid import uuid4

from fastapi import Body, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.utils import generate_unique_id

from app.agents import AgentRunContext, AnalysisRequest
from app.agents.analysis_runner import IdempotencyConflict, RunStopped
from app.api.request_limits import BodyLimitMiddleware
from app.config.settings import Settings
from app.dependencies import Container, build_container, load_settings
from app.graph_knowledge.neo4j_graph_store import Neo4jGraphStore
from app.legacy.triage_run_repository import RunRepository
from app.retrieval import RetrievalQuery
from app.schemas.agent_schemas import (
    ArtifactManifest,
    GenericAnalysisInput,
    GenericRunResponse,
    GraphNeighborsInput,
    RetrievalInput,
)
from app.schemas.http_schemas import (
    ApiError,
    CancellationResponse,
    CapabilitiesResponse,
    EmptyArtifactsResponse,
    GraphNeighborsResponse,
    IncidentRunResponse,
    LivenessResponse,
    ReadinessResponse,
    RetrievalResponse,
)
from app.shared import ActorScope

AUTH_RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": ApiError, "description": "Internal service bearer token required"},
    403: {"model": ApiError, "description": "Scope or source access denied"},
    503: {
        "model": ApiError,
        "description": "Service configuration or persistence unavailable",
    },
}


def create_app(settings: Settings | None = None, container: Container | None = None) -> FastAPI:
    cfg = settings or load_settings()
    dependencies = container or build_container(cfg)
    runs = RunRepository(cfg.ai_database_url) if cfg.ai_database_url else None
    graph_store = (
        Neo4jGraphStore(
            cfg.neo4j_uri,
            cfg.neo4j_user,
            cfg.neo4j_password.get_secret_value(),
            cfg.neo4j_database,
        )
        if cfg.neo4j_uri and cfg.neo4j_password
        else None
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        try:
            if graph_store:
                await graph_store.ready()
                project_map = dict(
                    item.split(":", 1) for item in cfg.graph_project_map.split(",") if ":" in item
                )
                await graph_store.load_fixtures(cfg.graph_fixture_directory, project_map)
            yield
        finally:
            if graph_store:
                await graph_store.close()
            for close in reversed(application.state.close_callbacks):
                await close()

    app = FastAPI(
        title="DevFlow AI Core",
        version="0.2.0",
        description=(
            "Internal AI execution, scoped retrieval and immutable review artifacts. "
            "Authorize with the internal service bearer token. The local generic scope is "
            "synthetic-scope. Successful analysis returns a proposal requiring human review. "
            "Generic runs use bounded process memory; the incident bridge uses persistence."
        ),
        lifespan=lifespan,
        docs_url="/docs",
        openapi_url="/openapi.json",
        generate_unique_id_function=lambda route: generate_unique_id(route).replace("_", "-"),
        openapi_tags=[
            {"name": "Health", "description": "Public liveness and readiness checks"},
            {
                "name": "Capabilities",
                "description": "Available mock execution capabilities",
            },
            {
                "name": "Runs",
                "description": "Generic analysis, artifacts and cancellation",
            },
            {"name": "Retrieval", "description": "Authorized evidence retrieval"},
            {"name": "Incidents", "description": "Persisted incident triage status"},
        ],
        swagger_ui_parameters={
            "filter": True,
            "displayRequestDuration": True,
            "persistAuthorization": False,
            "validatorUrl": None,
        },
        responses={422: {"model": ApiError, "description": "Invalid request contract"}},
    )
    app.add_middleware(BodyLimitMiddleware, limit=cfg.max_input_bytes + 8192)
    app.state.container = dependencies
    app.state.graph_store = graph_store
    app.state.close_callbacks = []
    inflight = 0

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_: Request, __: RequestValidationError) -> JSONResponse:
        # Pydantic's default detail contains input values, which may include secrets.
        return JSONResponse({"detail": "Invalid request contract"}, status_code=422)

    bearer = HTTPBearer(
        scheme_name="internalBearer",
        description=(
            "DEVFLOW_AI_INTERNAL_API_TOKEN or INTERNAL_SERVICE_TOKEN; enter the token only."
        ),
        auto_error=False,
    )

    def authenticated(
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    ) -> ActorScope:
        token = cfg.internal_service_token
        if token is None:
            raise HTTPException(503, "Service authentication is not configured")
        if credentials is None or not secrets.compare_digest(
            credentials.credentials.encode(), token.encode()
        ):
            raise HTTPException(
                401,
                "Service authentication required",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return dependencies.scope

    AuthScope = Annotated[ActorScope, Depends(authenticated)]

    def assert_scope(reference: str, scope: ActorScope) -> None:
        if not secrets.compare_digest(reference.encode(), scope.scope_id.encode()):
            raise HTTPException(403, "Scope unavailable")

    @app.get(
        "/health/live",
        tags=["Health"],
        response_model=LivenessResponse,
        summary="Check API liveness",
    )
    @app.get(
        "/internal/v1/health/live",
        tags=["Health"],
        response_model=LivenessResponse,
        summary="Check API liveness through the internal route",
    )
    def live() -> dict[str, str]:
        return {"status": "ok", "mode": "mock"}

    @app.get(
        "/health/ready",
        tags=["Health"],
        response_model=ReadinessResponse,
        summary="Check API and optional incident persistence readiness",
        responses={503: {"model": ApiError, "description": "AI persistence unavailable"}},
    )
    @app.get(
        "/internal/v1/health/ready",
        tags=["Health"],
        response_model=ReadinessResponse,
        summary="Check readiness through the internal route",
        responses={503: {"model": ApiError, "description": "AI persistence unavailable"}},
    )
    async def ready() -> dict[str, str]:
        try:
            if runs:
                await runs.ready()
            if getattr(app.state, "sdlc_runner", None):
                await app.state.sdlc_runner.store.ready()
            if graph_store:
                await graph_store.ready()
        except Exception as exc:
            raise HTTPException(503, "AI persistence unavailable") from exc
        return {"status": "ready"}

    @app.get(
        "/internal/v1/capabilities",
        tags=["Capabilities"],
        summary="List available execution capabilities",
        response_model=CapabilitiesResponse,
        responses=AUTH_RESPONSES,
    )
    def capabilities(scope: AuthScope) -> dict[str, object]:
        return {
            "schema_version": "devflow.ai.capabilities.v1",
            "mode": "mock",
            "plugins": [
                {"id": name, "version": version} for name, version in dependencies.plugins.catalog()
            ],
            "tool_capabilities": sorted(scope.capabilities),
            "model_alias": dependencies.runner.policy.model_alias,
            "data_release": "data-v0.1.0",
            "generic_transport_enabled": False,
            "generic_persistence": "bounded-process-memory",
        }

    @app.post(
        "/internal/v1/ai/runs",
        response_model=GenericRunResponse,
        tags=["Runs"],
        summary="Execute a generic analysis proposal",
        description=(
            "Reuse identical IDs to replay a run, or supply new run and step IDs for a new attempt."
        ),
        responses={
            **AUTH_RESPONSES,
            408: {
                "model": ApiError,
                "description": "Execution admission deadline exceeded",
            },
            409: {
                "model": ApiError,
                "description": "Run or attempt has a different request",
            },
            413: {"model": ApiError, "description": "Request size limit exceeded"},
            429: {"model": ApiError, "description": "Local execution capacity reached"},
        },
    )
    async def analyze(
        body: Annotated[
            GenericAnalysisInput,
            Body(
                openapi_examples={
                    "synthetic": {
                        "summary": "Local synthetic analysis",
                        "value": {
                            "schema_version": "devflow.ai.generic-analysis-input.v1",
                            "run_id": "swagger-run-001",
                            "workflow_instance_id": "swagger-workflow-001",
                            "step_id": "swagger-analysis-001",
                            "attempt_number": 1,
                            "correlation_id": "swagger-correlation-001",
                            "scope_ref": "synthetic-scope",
                            "request_text": "Summarize synthetic analysis and human review policy.",
                        },
                    },
                }
            ),
        ],
        scope: AuthScope,
        traceparent: str = Header(default="", description="Optional W3C traceparent (version 00)"),
    ) -> GenericRunResponse:
        nonlocal inflight
        assert_scope(body.scope_ref, scope)
        if len(body.request_text.encode()) > cfg.max_input_bytes:
            raise HTTPException(413, "Request size limit exceeded")
        if inflight >= 8:
            raise HTTPException(429, "Local execution capacity reached")
        if traceparent and not re.fullmatch(
            r"00-(?!0{32}-)[a-f0-9]{32}-(?!0{16}-)[a-f0-9]{16}-[0-9a-f]{2}", traceparent
        ):
            raise HTTPException(422, "Invalid trace context")
        trace_id = traceparent.split("-")[1] if traceparent else uuid4().hex
        try:
            plugin = dependencies.plugins.require(body.plugin_id, body.plugin_version)
        except ValueError:
            raise HTTPException(422, "Plugin unavailable") from None
        request = AnalysisRequest(**body.model_dump(exclude={"schema_version", "scope_ref"}))
        inflight += 1
        try:
            outcome = await dependencies.runner.run(
                AgentRunContext(request, scope, trace_id), plugin
            )
        except IdempotencyConflict:
            raise HTTPException(409, "Run or attempt already has a different request") from None
        except PermissionError:
            raise HTTPException(403, "Source unavailable") from None
        except RunStopped as exc:
            if exc.code == "ADMISSION_DEADLINE_EXCEEDED":
                raise HTTPException(408, "Request deadline exceeded before execution") from None
            raise HTTPException(429, "Local execution capacity reached") from None
        finally:
            inflight -= 1
        return GenericRunResponse.model_validate_json(json.dumps(asdict(outcome)))

    @app.get(
        "/internal/v1/ai/runs/{run_id}",
        response_model=GenericRunResponse,
        tags=["Runs"],
        summary="Get a generic run in the authorized scope",
        responses={
            **AUTH_RESPONSES,
            404: {"model": ApiError, "description": "Run not found"},
        },
    )
    async def generic_run(
        run_id: str,
        scope: AuthScope,
        scope_ref: str = Query(
            default="",
            description="Authorized scope reference (local: synthetic-scope)",
        ),
    ) -> GenericRunResponse:
        assert_scope(scope_ref, scope)
        try:
            outcome = await dependencies.runner.get(run_id, scope)
        except PermissionError:
            raise HTTPException(403, "Source unavailable") from None
        except (ValueError, OSError):
            raise HTTPException(503, "Artifact integrity unavailable") from None
        if outcome is None:
            raise HTTPException(404, "Run not found")
        return GenericRunResponse.model_validate_json(json.dumps(asdict(outcome)))

    @app.get(
        "/internal/v1/ai/runs/{run_id}/artifacts",
        tags=["Runs"],
        summary="Get the immutable artifact manifest for a run",
        response_model=ArtifactManifest | EmptyArtifactsResponse,
        responses={
            **AUTH_RESPONSES,
            404: {"model": ApiError, "description": "Run not found"},
        },
    )
    async def artifacts(
        run_id: str,
        scope: AuthScope,
        scope_ref: str = Query(
            default="",
            description="Authorized scope reference (local: synthetic-scope)",
        ),
    ) -> dict[str, object]:
        result = await generic_run(run_id, scope, scope_ref)
        return (
            result.manifest.model_dump() if result.manifest else {"run_id": run_id, "artifacts": {}}
        )

    @app.post(
        "/internal/v1/ai/runs/{run_id}/cancel",
        tags=["Runs"],
        summary="Request cancellation of an active run",
        response_model=CancellationResponse,
        responses={
            **AUTH_RESPONSES,
            404: {"model": ApiError, "description": "Active run not found"},
        },
    )
    async def cancel(
        run_id: str,
        scope: AuthScope,
        scope_ref: str = Query(
            default="",
            description="Authorized scope reference (local: synthetic-scope)",
        ),
    ) -> dict[str, str]:
        assert_scope(scope_ref, scope)
        if not dependencies.runner.cancel(run_id, scope):
            raise HTTPException(404, "Active run not found")
        return {"status": "CANCELLATION_REQUESTED"}

    @app.post(
        "/internal/v1/retrieval/query",
        tags=["Retrieval"],
        summary="Retrieve evidence allowed by the authenticated scope",
        response_model=RetrievalResponse,
        responses=AUTH_RESPONSES,
    )
    async def retrieve(body: RetrievalInput, scope: AuthScope) -> dict[str, object]:
        assert_scope(body.scope_ref, scope)
        try:
            hits = await dependencies.runner.retriever.retrieve(
                RetrievalQuery(body.query, scope.scope_id, body.max_results), scope
            )
        except (PermissionError, ValueError):
            raise HTTPException(403, "Source unavailable") from None
        return {"hits": [asdict(hit) for hit in hits]}

    @app.post(
        "/internal/v1/graph/neighbors",
        tags=["Retrieval"],
        summary="Traverse approved engineering relationships in Neo4j",
        response_model=GraphNeighborsResponse,
        responses=AUTH_RESPONSES,
    )
    async def graph_neighbors(body: GraphNeighborsInput, scope: AuthScope) -> dict[str, object]:
        assert_scope(body.scope_ref, scope)
        if graph_store is None:
            raise HTTPException(503, "Graph retrieval is not configured")
        try:
            paths = await graph_store.neighbors(tuple(body.entity_ids), scope, body.depth)
        except ValueError:
            raise HTTPException(422, "Invalid graph traversal") from None
        except Exception:
            raise HTTPException(503, "Graph retrieval unavailable") from None
        return {"paths": paths}

    @app.get(
        "/internal/v1/runs/{attempt_id}",
        tags=["Incidents"],
        summary="Get persisted incident triage status",
        description="Requires incident persistence. Business API owns document authorization.",
        response_model=IncidentRunResponse,
        responses={
            **AUTH_RESPONSES,
            404: {"model": ApiError, "description": "Run not found"},
        },
    )
    async def run(attempt_id: str, scope: AuthScope) -> dict[str, str]:
        if runs is None:
            raise HTTPException(503, "Legacy persistence is not configured")
        result = await runs.get(attempt_id)
        if result is None:
            raise HTTPException(404, "Run not found")
        # Status only. Business API owns resource authorization for document access.
        return {"attempt_id": result.step_attempt_id, "status": "OUTPUT_READY"}

    from app.api.workflow_routes import install_sdlc_routes

    install_sdlc_routes(app, cfg)
    from app.api.copilot_routes import install_copilot_routes

    install_copilot_routes(app, cfg)

    return app
