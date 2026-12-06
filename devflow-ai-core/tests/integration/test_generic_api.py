"""Credential-free HTTP boundary tests of the composed B0 generic core."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event

import pytest
from fastapi.testclient import TestClient

from app.config.settings import Settings
from app.dependencies import build_container
from app.llm import CompletionRequest, CompletionResult, GatewayError, MockChatModel
from app.main import create_app
from app.observability import InMemoryTraceSink
from app.retrieval import BM25Retriever, InMemoryKnowledgeIndex, SearchDocument, SourcePolicy
from app.schemas.agent_schemas import GenericRunResponse
from app.shared import EvidenceReference

TOKEN = "synthetic-service-token-for-http-tests"
HEADERS = {"Authorization": f"Bearer {TOKEN}"}
SCOPE = "synthetic-scope"
API = "/internal/v1"


def settings(root: Path, **changes: object) -> Settings:
    values: dict[str, object] = {
        "internal_service_token": TOKEN,
        "artifact_root": root,
        "config_dir": Path(__file__).resolve().parents[2] / "app" / "config",
    }
    values.update(changes)
    return Settings(**values)  # type: ignore[arg-type]


def request_body(**changes: object) -> dict[str, object]:
    body: dict[str, object] = {
        "schema_version": "devflow.ai.generic-analysis-input.v1",
        "run_id": "run-api-001",
        "workflow_instance_id": "workflow-api-001",
        "step_id": "analysis-api-001",
        "attempt_number": 1,
        "correlation_id": "correlation-api-001",
        "scope_ref": SCOPE,
        "request_text": "Summarize the approved synthetic analysis and human review policy.",
    }
    body.update(changes)
    return body


def test_health_is_live_without_database_or_broker(tmp_path: Path) -> None:
    cfg = settings(tmp_path)
    assert cfg.ai_database_url is None and cfg.rabbitmq_url is None
    with TestClient(create_app(cfg)) as client:
        for path in ("/health/live", "/health/ready", f"{API}/health/live", f"{API}/health/ready"):
            assert client.get(path).status_code == 200


def test_non_ascii_authentication_and_scope_fail_with_sanitized_client_errors(
    tmp_path: Path,
) -> None:
    with TestClient(create_app(settings(tmp_path))) as client:
        authentication = client.get(
            f"{API}/capabilities", headers={b"authorization": b"Bearer \xff"}
        )
        assert authentication.status_code == 401
        scope = client.get(
            f"{API}/ai/runs/missing", headers=HEADERS, params={"scope_ref": "\u00e9"}
        )
        assert scope.status_code == 403
        assert authentication.json() == {"detail": "Service authentication required"}
        assert scope.json() == {"detail": "Scope unavailable"}


def test_w3c_trace_context_propagates_and_zero_trace_id_is_rejected(tmp_path: Path) -> None:
    cfg = settings(tmp_path)
    trace = InMemoryTraceSink()
    container = build_container(cfg, trace=trace)
    trace_id = "1234567890abcdef1234567890abcdef"
    traceparent = f"00-{trace_id}-1234567890abcdef-01"
    with TestClient(create_app(cfg, container)) as client:
        response = client.post(
            f"{API}/ai/runs", headers={**HEADERS, "traceparent": traceparent}, json=request_body()
        )
        assert response.status_code == 200
        result = GenericRunResponse.model_validate(response.json())
        assert result.status == "REVIEW_REQUIRED" and result.trace_id == trace_id
        assert trace.events
        assert all(event.trace_id == trace_id for event in trace.events)
        assert any(event.event == "artifacts.published" for event in trace.events)
        invalid = client.post(
            f"{API}/ai/runs",
            headers={**HEADERS, "traceparent": f"00-{'0' * 32}-1234567890abcdef-01"},
            json=request_body(run_id="run-invalid-trace", step_id="invalid-trace-step"),
        )
        assert invalid.status_code == 422
        assert invalid.json() == {"detail": "Invalid trace context"}
        assert all(event.run_id != "run-invalid-trace" for event in trace.events)


@pytest.mark.parametrize("authorization", [None, "Bearer wrong-token"])
def test_all_internal_capabilities_runs_artifacts_and_retrieval_require_authentication(
    tmp_path: Path, authorization: str | None
) -> None:
    headers = {} if authorization is None else {"Authorization": authorization}
    with TestClient(create_app(settings(tmp_path))) as client:
        requests = (
            client.get(f"{API}/capabilities", headers=headers),
            client.post(f"{API}/ai/runs", headers=headers, json=request_body()),
            client.get(f"{API}/ai/runs/missing", headers=headers, params={"scope_ref": SCOPE}),
            client.get(
                f"{API}/ai/runs/missing/artifacts", headers=headers, params={"scope_ref": SCOPE}
            ),
            client.post(
                f"{API}/retrieval/query",
                headers=headers,
                json={"query": "review", "scope_ref": SCOPE},
            ),
            client.post(
                f"{API}/ai/runs/missing/cancel", headers=headers, params={"scope_ref": SCOPE}
            ),
        )
        assert [response.status_code for response in requests] == [401] * len(requests)


def test_generic_run_has_strict_response_review_bundle_and_idempotent_replay(
    tmp_path: Path,
) -> None:
    with TestClient(create_app(settings(tmp_path))) as client:
        capabilities = client.get(f"{API}/capabilities", headers=HEADERS)
        assert capabilities.status_code == 200
        assert "generic_analysis" in capabilities.text and TOKEN not in capabilities.text
        first = client.post(f"{API}/ai/runs", headers=HEADERS, json=request_body())
        assert first.status_code == 200, first.text
        parsed = GenericRunResponse.model_validate(first.json())
        assert parsed.status == "REVIEW_REQUIRED"
        assert parsed.output is not None and parsed.output.requires_human_review
        assert parsed.manifest is not None
        assert set(parsed.manifest.artifacts) == {
            "Input.md",
            "Output.md",
            "Review-Package.md",
            "result.json",
            "evidence-manifest.json",
        }
        assert all(len(ref.sha256) == 64 for ref in parsed.manifest.artifacts.values())
        assert len(parsed.trace_id) == 32
        assert TOKEN not in first.text
        replay = client.post(f"{API}/ai/runs", headers=HEADERS, json=request_body())
        assert replay.status_code == 200 and replay.json() == first.json()
        read = client.get(
            f"{API}/ai/runs/{parsed.run_id}", headers=HEADERS, params={"scope_ref": SCOPE}
        )
        assert read.status_code == 200 and read.json() == first.json()
        artifacts = client.get(
            f"{API}/ai/runs/{parsed.run_id}/artifacts", headers=HEADERS, params={"scope_ref": SCOPE}
        )
        assert artifacts.status_code == 200
        assert set(artifacts.json()["artifacts"]) == set(parsed.manifest.artifacts)
        conflict = client.post(
            f"{API}/ai/runs",
            headers=HEADERS,
            json=request_body(request_text="Changed review request"),
        )
        assert conflict.status_code == 409
        assert (
            client.get(
                f"{API}/ai/runs/{parsed.run_id}", headers=HEADERS, params={"scope_ref": SCOPE}
            ).json()
            == first.json()
        )


def test_request_scope_and_unknown_fields_cannot_grant_authority_or_echo_secrets(
    tmp_path: Path,
) -> None:
    secret = "API_SECRET_SHOULD_NEVER_APPEAR_IN_ERRORS"
    with TestClient(create_app(settings(tmp_path))) as client:
        forbidden = client.post(
            f"{API}/ai/runs",
            headers=HEADERS,
            json=request_body(scope_ref="unowned-scope", request_text=secret),
        )
        assert forbidden.status_code == 403 and secret not in forbidden.text
        for change in (
            {"tenant_id": secret},
            {"capabilities": [secret]},
            {"attempt_number": "1"},
            {"plugin_id": "unknown-plugin", "request_text": secret},
        ):
            invalid = client.post(f"{API}/ai/runs", headers=HEADERS, json=request_body(**change))
            assert invalid.status_code == 422 and secret not in invalid.text
        for suffix in ("", "/artifacts"):
            denied = client.get(
                f"{API}/ai/runs/run-api-001{suffix}",
                headers=HEADERS,
                params={"scope_ref": "unowned-scope"},
            )
            assert denied.status_code == 403


def test_retrieval_enforces_server_scope_and_returns_source_metadata(tmp_path: Path) -> None:
    with TestClient(create_app(settings(tmp_path))) as client:
        result = client.post(
            f"{API}/retrieval/query",
            headers=HEADERS,
            json={"query": "human review", "scope_ref": SCOPE},
        )
        assert result.status_code == 200 and "demo-policy" in result.text
        denied = client.post(
            f"{API}/retrieval/query",
            headers=HEADERS,
            json={"query": "human review", "scope_ref": "unowned-scope"},
        )
        assert denied.status_code == 403
        invalid = client.post(
            f"{API}/retrieval/query",
            headers=HEADERS,
            json={"query": "review", "scope_ref": SCOPE, "max_results": 21},
        )
        assert invalid.status_code == 422


def test_byte_budget_rejects_oversized_body_before_execution(tmp_path: Path) -> None:
    with TestClient(create_app(settings(tmp_path, max_input_bytes=1_024))) as client:
        response = client.post(
            f"{API}/ai/runs", headers=HEADERS, json=request_body(request_text="review " * 1_000)
        )
        assert response.status_code == 413
        assert not list(tmp_path.glob("*/artifact-manifest.json"))


class InvalidOutputProvider:
    async def complete(self, request: CompletionRequest) -> CompletionResult:
        return CompletionResult(
            '{"secret":"provider-payload-must-stay-private"}', "mock-deterministic-v1"
        )


class UnavailableProvider:
    async def complete(self, request: CompletionRequest) -> CompletionResult:
        raise GatewayError("credential=provider-exception-must-stay-private")


@pytest.mark.parametrize("provider", [InvalidOutputProvider(), UnavailableProvider()])
def test_model_failures_return_typed_run_outcome_without_raw_provider_content(
    tmp_path: Path, provider: InvalidOutputProvider | UnavailableProvider
) -> None:
    cfg = settings(tmp_path)
    container = build_container(cfg, provider=provider)
    with TestClient(create_app(cfg, container)) as client:
        response = client.post(f"{API}/ai/runs", headers=HEADERS, json=request_body())
        assert response.status_code == 200
        outcome = GenericRunResponse.model_validate(response.json())
        assert outcome.status == "FAILED" and outcome.reason_code
        if isinstance(provider, InvalidOutputProvider):
            assert outcome.reason_code == "INVALID_STRUCTURED_OUTPUT"
        assert outcome.output is None and outcome.manifest is None
        assert "must-stay-private" not in response.text


def test_source_revocation_blocks_existing_run_and_artifact_reads(tmp_path: Path) -> None:
    cfg = settings(tmp_path)
    reference = EvidenceReference("demo-policy", "v1", "synthetic://demo-policy#review", SCOPE)
    policy = SourcePolicy("demo-policy", cfg.local_tenant_id, cfg.local_project_id, "v1")
    index = InMemoryKnowledgeIndex(
        (policy,),
        (
            SearchDocument(
                "policy",
                cfg.local_tenant_id,
                cfg.local_project_id,
                "Synthetic human review policy",
                reference,
            ),
        ),
    )
    container = build_container(cfg, retriever=BM25Retriever(index))
    with TestClient(create_app(cfg, container)) as client:
        response = client.post(f"{API}/ai/runs", headers=HEADERS, json=request_body())
        assert response.status_code == 200 and response.json()["status"] == "REVIEW_REQUIRED"
        index.set_policy(
            SourcePolicy(
                "demo-policy", cfg.local_tenant_id, cfg.local_project_id, "v1", revoked=True
            )
        )
        for suffix in ("", "/artifacts"):
            read = client.get(
                f"{API}/ai/runs/run-api-001{suffix}", headers=HEADERS, params={"scope_ref": SCOPE}
            )
            assert read.status_code == 403


def test_authorized_cancellation_stops_active_run_without_publishing_artifacts(
    tmp_path: Path,
) -> None:
    started = Event()
    release = Event()

    class PausingProvider:
        async def complete(self, request: CompletionRequest) -> CompletionResult:
            started.set()
            await asyncio.to_thread(release.wait)
            return await MockChatModel().complete(request)

    cfg = settings(tmp_path)
    container = build_container(cfg, provider=PausingProvider())
    with (
        TestClient(create_app(cfg, container)) as client,
        ThreadPoolExecutor(max_workers=1) as executor,
    ):
        request = executor.submit(
            client.post, f"{API}/ai/runs", headers=HEADERS, json=request_body()
        )
        try:
            assert started.wait(timeout=3), "The mock provider did not start"
            cancellation = client.post(
                f"{API}/ai/runs/run-api-001/cancel", headers=HEADERS, params={"scope_ref": SCOPE}
            )
            assert cancellation.status_code == 200
            assert cancellation.json()["status"] == "CANCELLATION_REQUESTED"
        finally:
            release.set()
        response = request.result(timeout=5)
    assert response.status_code == 200
    outcome = GenericRunResponse.model_validate(response.json())
    assert outcome.status == "CANCELLED" and outcome.manifest is None
    assert not list(tmp_path.glob("*/artifact-manifest.json"))
