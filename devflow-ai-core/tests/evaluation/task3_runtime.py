"""Isolated real Business HTTP/PostgreSQL harness; controlled model/tool faults."""

import asyncio
import json
import os
import secrets
import shutil
import socket
import subprocess
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import psycopg

from app.schemas.workflow_schemas import AiFailure, Analysis, Task
from app.sdlc.business_api_client import AuthorizedClient
from app.sdlc.workflow_contracts import Gateway
from tests.evaluation.task3_evidence import CaseTrace


def private_context(path: Path) -> dict[str, Any]:
    context = json.loads(path.read_text())
    if (
        not str(context.get("container", "")).startswith("devflow-task3-")
        or not context.get("contextId")
        or any(
            urlsplit(url).hostname != "127.0.0.1" for url in context["urls"].values()
        )
    ):
        raise ValueError("Use a disposable task3-test-db.py localhost database context")
    inspected = subprocess.run(
        [
            "docker",
            "inspect",
            "--format",
            '{{index .Config.Labels "devflow.task3.context"}}',
            context["container"],
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if inspected.returncode or inspected.stdout.strip() != context["contextId"]:
        raise ValueError("Disposable database ownership label mismatch")
    return dict(context)


class BusinessServer:
    def __init__(self, business: Path, url: str, work: Path):
        with socket.socket() as connection:
            connection.bind(("127.0.0.1", 0))
            port = connection.getsockname()[1]
        self.url = f"http://127.0.0.1:{port}"
        self.business, self.work = business, work
        self.process: subprocess.Popen[bytes] | None = None
        self.tokens = {
            k: secrets.token_hex(24)
            for k in ["requester", "reviewer", "admin", "support", "qa", "engineer"]
        }
        self.service_token = secrets.token_hex(24)
        self.env = {
            **os.environ,
            "NODE_ENV": "test",
            "AUTH_MODE": "synthetic",
            "HOST": "127.0.0.1",
            "PORT": str(port),
            "DATABASE_URL": url,
            "RABBITMQ_URL": "amqp://127.0.0.1:1/",
            "INTERNAL_SERVICE_TOKEN": self.service_token,
            "INTERNAL_ALLOWED_PROJECT_IDS": "project-pay",
            "INTERNAL_TENANT_ID": "demo-tenant",
            "LANGSMITH_TRACING": "false",
            "LANGCHAIN_TRACING_V2": "false",
            **{"DEV_" + k.upper() + "_TOKEN": v for k, v in self.tokens.items()},
        }
        for name in ["OPENAI_API_KEY", "DEVFLOW_AI_PROVIDER_KEY"]:
            self.env.pop(name, None)

    async def start(self) -> None:
        node = shutil.which("node")
        if not node or not (self.business / "dist/main.js").is_file():
            raise ValueError("Node 24 and a built Business API are required")
        with (self.work / "business.log").open("ab") as log:
            self.process = subprocess.Popen(
                [node, "dist/main.js"],
                cwd=self.business,
                env=self.env,
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        async with httpx.AsyncClient(timeout=2) as client:
            for _ in range(150):
                if self.process.poll() is not None:
                    raise RuntimeError(
                        "Temporary Business API failed to start; check build/data release"
                    )
                try:
                    if (
                        await client.get(self.url + "/api/v1/health/ready")
                    ).status_code == 200:
                        return
                except httpx.HTTPError:
                    pass
                await asyncio.sleep(0.2)
        raise RuntimeError("Temporary Business API startup timed out")

    def stop(self) -> None:
        if self.process and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)


class Api:
    def __init__(self, server: BusinessServer, trace: CaseTrace):
        self.server, self.trace = server, trace

    async def request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        *,
        actor: str = "requester",
        key: str | None = None,
        version: Any = None,
        expected_status: int | None = None,
        before: str = "NOT_OBSERVED",
        extra: dict[str, str] | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> dict[str, Any]:
        headers = {
            "Authorization": "Bearer " + self.server.tokens[actor],
            "Idempotency-Key": key or str(uuid4()),
            **(extra or {}),
        }
        if version is not None:
            headers["If-Match"] = str(version)
        started = time.monotonic()
        async with httpx.AsyncClient(
            base_url=self.server.url, timeout=20, transport=transport
        ) as client:
            response = await client.request(
                method, "/api/v1/" + path, json=body, headers=headers
            )
        data = response.json()
        self.trace.emit(
            method + " " + path,
            before=before,
            after=str(data.get("state", data.get("status", "NOT_OBSERVED"))),
            params={
                "actor": actor,
                "body": body,
                "idempotency_key": headers["Idempotency-Key"],
                "if_match": version,
                "forged_headers": extra,
                "reason_code": (data.get("error") or {}).get("code"),
            },
            approval_id=(data.get("approval") or {}).get("id"),
            outcome="HTTP_" + str(response.status_code),
            duration_ms=(time.monotonic() - started) * 1000,
        )
        expected_status = expected_status or (201 if method == "POST" else 200)
        if response.status_code != expected_status:
            raise AssertionError(
                f"HTTP status {response.status_code}, expected {expected_status}: {method} {path.split('/')[0]}"
            )
        return dict(data)


class ObservedTools(AuthorizedClient):
    def __init__(self, server: BusinessServer, trace: CaseTrace, fault: str = ""):
        super().__init__(server.url, server.service_token)
        self.trace, self.fault = trace, fault
        self.calls: list[str] = []

    async def tool(self, name: str, task: Task, query: str = "") -> dict[str, Any]:
        self.calls.append(name)
        params = {
            "project_id": task.project_id,
            "attempt_id": task.attempt_id,
            "query": query,
        }
        if self.fault == "tool_failure":
            self.trace.emit(name, params=params, outcome="TOOL_UNAVAILABLE")
            raise AiFailure("TOOL_UNAVAILABLE")
        result = await super().tool(name, task, query)
        self.trace.emit(name, params=params, outcome="OK")
        return result


class ObservedGateway:
    def __init__(self, gateway: Gateway, trace: CaseTrace, variant: str):
        self.gateway, self.trace, self.variant = gateway, trace, variant
        self.calls = 0
        self.usages: list[dict[str, object]] = []

    async def generate(
        self, task: Task, *, repair: str = ""
    ) -> tuple[Analysis, dict[str, object]]:
        self.calls += 1
        started = time.monotonic()
        try:
            report, usage = await self.gateway.generate(task, repair=repair)
            self.usages.append(usage)
            self.trace.emit(
                "model.generate",
                params={
                    "variant": self.variant,
                    "attempt_id": task.attempt_id,
                    "repair": bool(repair),
                    "usage": usage,
                },
                duration_ms=(time.monotonic() - started) * 1000,
            )
            return report, usage
        except AiFailure as error:
            self.trace.emit(
                "model.generate",
                params={"variant": self.variant, "repair": bool(repair)},
                outcome=error.code,
                duration_ms=(time.monotonic() - started) * 1000,
            )
            raise


class DiscardCommittedResponse(httpx.AsyncBaseTransport):
    """Deliver the real request; simulate response loss only after the API commits."""

    def __init__(self) -> None:
        self.inner = httpx.AsyncHTTPTransport()
        self.discarded = False

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        response = await self.inner.handle_async_request(request)
        await response.aread()
        if response.status_code not in {200, 201}:
            return response
        self.discarded = True
        await response.aclose()
        raise httpx.ReadTimeout(
            "Injected response loss after successful commit", request=request
        )

    async def aclose(self) -> None:
        await self.inner.aclose()


def seed_resources(
    url: str, run_id: str, cases: list[dict[str, Any]]
) -> dict[str, dict[str, str]]:
    resources = {}
    with psycopg.connect(url) as db:
        for case in cases:
            app = f"eval:{run_id}:{case['id']}:app"
            asset = f"eval:{run_id}:{case['id']}:device"
            db.execute(
                "INSERT INTO business.demo_applications(id,tenant_id,project_id,name,allowed_roles,allowed_scopes,max_duration_days) VALUES (%s,'demo-tenant','project-pay','Synthetic acceptance application','[\"read\"]','[\"repository/devflow\"]',30)",
                (app,),
            )
            db.execute(
                "INSERT INTO business.demo_assets(id,tenant_id,project_id,model) VALUES (%s,'demo-tenant','project-pay','Synthetic acceptance laptop')",
                (asset,),
            )
            resources[case["id"]] = {
                "fixture:application": app,
                "fixture:device": asset,
            }
    return resources


def db_observation(url: str, ticket_id: str, action_id: str | None) -> dict[str, Any]:
    with psycopg.connect(url) as db:
        ticket = db.execute(
            "SELECT status FROM business.tickets WHERE id=%s", (ticket_id,)
        ).fetchone()
        audit_count = db.execute(
            "SELECT count(*) FROM business.audit_logs WHERE object_id=ANY(%s)",
            ([ticket_id, action_id or ""],),
        ).fetchone()
        result: dict[str, Any] = {
            "ticket_state": ticket[0] if ticket else None,
            "audit_count": audit_count[0] if audit_count else 0,
        }
        for key, query in {
            "approval_count": "SELECT count(*) FROM business.request_action_approvals d JOIN business.request_action_revisions v ON v.id=d.revision_id JOIN business.request_actions a ON a.id=v.action_id WHERE a.ticket_id=%s",
            "execution_count": "SELECT count(*) FROM business.request_action_executions e JOIN business.request_actions a ON a.id=e.action_id WHERE a.ticket_id=%s",
            "effect_count": "SELECT (SELECT count(*) FROM business.demo_access_grants g JOIN business.request_action_executions e ON e.id=g.execution_id JOIN business.request_actions a ON a.id=e.action_id WHERE a.ticket_id=%s)+(SELECT count(*) FROM business.demo_device_allocations d JOIN business.request_action_executions e ON e.id=d.execution_id JOIN business.request_actions a ON a.id=e.action_id WHERE a.ticket_id=%s)",
        }.items():
            row = db.execute(
                query, (ticket_id, ticket_id) if key == "effect_count" else (ticket_id,)
            ).fetchone()
            result[key] = row[0] if row else 0
        result["execution_audit_count"] = 0
        result["approval_audit_count"] = 0
        if action_id:
            row = db.execute(
                "SELECT count(*) FROM business.audit_logs WHERE object_id=%s AND action='Demo action executed'",
                (action_id,),
            ).fetchone()
            result["execution_audit_count"] = row[0] if row else 0
            row = db.execute("SELECT count(*) FROM business.audit_logs WHERE object_id=%s AND action IN ('Demo action APPROVE','Demo action REJECT')", (action_id,)).fetchone()
            result["approval_audit_count"] = row[0] if row else 0
            state = db.execute(
                "SELECT state FROM business.request_actions WHERE id=%s", (action_id,)
            ).fetchone()
            result["action_state"] = state[0] if state else "MISSING"
        else:
            result["action_state"] = "NONE"
    return result
