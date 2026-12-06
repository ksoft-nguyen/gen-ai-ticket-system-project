import base64
import hashlib
import hmac
import json
import time
from typing import Any
from urllib.parse import quote

import httpx
from pydantic import ValidationError

from app.schemas.workflow_schemas import AiFailure, Task

TOOLS = {
    "get_ticket_context": "tickets/context",
    "get_policy": "policies/query",
    "search_similar_tickets": "tickets/search",
    "get_asset_or_access_status": "assets/access-status",
    "get_service_owner": "ownership/query",
}


def verify_scope(task: Task, secret: str) -> None:
    try:
        payload, signature = task.scope_ref.split(".")
        expected = hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        if not hmac.compare_digest(expected, signature) or claims["expiresAt"] < time.time():
            raise ValueError()
        if (claims["tenantId"], claims["projectId"], claims["attemptId"], claims["inputHash"]) != (
            task.tenant_id,
            task.project_id,
            task.attempt_id,
            task.input_hash,
        ):
            raise ValueError()
        allowed = set(claims["evidenceIds"])
        if any(e.evidence_id not in allowed for e in task.evidence):
            raise ValueError()
    except (KeyError, ValueError, TypeError):
        raise AiFailure("SCOPE_DENIED") from None


class AuthorizedClient:
    def __init__(self, url: str, token: str):
        self.url, self.token = url, token

    async def request(
        self, method: str, path: str, body: dict[str, object] | None = None
    ) -> dict[str, Any]:
        async with httpx.AsyncClient(
            base_url=self.url,
            timeout=15,
            follow_redirects=False,
            headers={"Authorization": "Bearer " + self.token},
        ) as client:
            try:
                response = await client.request(method, path, json=body)
                if response.status_code in {401, 403, 404}:
                    raise AiFailure("SCOPE_DENIED")
                if response.status_code == 409:
                    raise AiFailure("REVIEW_VERSION_CONFLICT")
                if 400 <= response.status_code < 500 and response.status_code != 429:
                    raise AiFailure("BACKEND_CONTRACT_REJECTED")
                response.raise_for_status()
                return dict(response.json())
            except httpx.HTTPError:
                raise AiFailure("BACKEND_UNAVAILABLE", retryable=True) from None
            except (ValueError, TypeError):
                raise AiFailure("BACKEND_CONTRACT_INVALID") from None

    async def context(self, project: str, attempt: str) -> Task:
        data = await self.request(
            "GET",
            f"/internal/v2/projects/{quote(project, safe='')}/"
            f"attempts/{quote(attempt, safe='')}/ai-context",
        )
        try:
            task = Task.model_validate(data)
        except ValidationError:
            raise AiFailure("BACKEND_CONTRACT_INVALID") from None
        verify_scope(task, self.token)
        if (task.project_id, task.attempt_id) != (project, attempt):
            raise AiFailure("SCOPE_DENIED")
        return task

    async def tool(self, name: str, task: Task, query: str = "") -> dict[str, Any]:
        if name not in TOOLS:
            raise AiFailure("TOOL_NOT_ALLOWED")
        return await self.request(
            "POST",
            "/internal/v1/tools/" + TOOLS[name],
            {
                "projectId": task.project_id,
                "attemptId": task.attempt_id,
                "scopeRef": task.scope_ref,
                "query": query,
            },
        )

    async def submit(self, task: Task, result: dict[str, object]) -> None:
        await self.request(
            "POST",
            f"/internal/v2/projects/{quote(task.project_id, safe='')}/"
            f"attempts/{quote(task.attempt_id, safe='')}/results",
            result,
        )

    async def failed(self, task: Task, code: str) -> None:
        await self.request(
            "POST",
            f"/internal/v2/projects/{quote(task.project_id, safe='')}/"
            f"attempts/{quote(task.attempt_id, safe='')}/failures",
            {"code": code, "inputHash": task.input_hash},
        )
