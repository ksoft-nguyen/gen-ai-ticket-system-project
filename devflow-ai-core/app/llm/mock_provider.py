"""Credential-free, synthetic-only deterministic provider."""

import json
from dataclasses import asdict

from app.llm.completion_contracts import CompletionRequest, CompletionResult, ToolCall


class MockChatModel:
    async def complete(self, request: CompletionRequest) -> CompletionResult:
        if "policy.read" in request.allowed_tools and not any(
            observation.startswith("tool:policy.read:") for observation in request.observations
        ):
            return CompletionResult(
                text="",
                provider_model="mock-deterministic-v1",
                estimated_cost_usd=0.0,
                tool_calls=(ToolCall("policy.read", {"source_id": "demo-policy"}),),
            )
        payload = {
            "summary": "Synthetic analysis prepared for human review.",
            "findings": ["The request was processed within the approved synthetic scope."],
            "evidence": [asdict(e) for e in request.evidence],
            "recommendations": ["Review the cited evidence before any business action."],
            "uncertainties": []
            if request.evidence
            else ["No permitted source evidence was supplied."],
            "requires_human_review": True,
        }
        return CompletionResult(
            text=json.dumps(payload, sort_keys=True),
            provider_model="mock-deterministic-v1",
            estimated_cost_usd=0.0,
        )
