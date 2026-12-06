"""Reviewed workflow generation through the shared LangChain provider."""

import json
import time
from typing import Any

import httpx
from pydantic import ValidationError

from app.llm import CompletionRequest, LangChainChatModel, ProviderFailure
from app.prompts import get_prompt
from app.schemas.workflow_schemas import AiFailure, Analysis, Task

PROMPT_VERSION = "sdlc-evidence-v1"


class LangChainModelGateway:
    def __init__(
        self,
        *,
        key: str,
        model: str,
        base_url: str = "https://api.openai.com/v1",
        timeout: float = 45,
        max_tokens: int = 6000,
        max_retries: int = 2,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.max_tokens = max_tokens
        self.provider = LangChainChatModel(
            key=key,
            model=model,
            base_url=base_url,
            timeout=timeout,
            max_retries=max_retries,
            http_client=http_client,
        )

    async def generate(self, task: Task, *, repair: str = "") -> tuple[Analysis, dict[str, object]]:
        data = task.model_dump(exclude={"scope_ref", "tenant_id", "project_id", "correlation_id"})
        data["validation_feedback"] = repair
        prompt = get_prompt(PROMPT_VERSION)
        messages = prompt.render(data)
        schema = Analysis.model_json_schema()
        if (
            len(json.dumps({"messages": [m.content for m in messages], "schema": schema}).encode())
            > 150000
        ):
            raise AiFailure("INPUT_TOO_LARGE")
        started = time.monotonic()
        try:
            result = await self.provider.complete(
                CompletionRequest(
                    messages=messages,
                    model_alias="sdlc-analysis",
                    max_output_tokens=self.max_tokens,
                    response_schema=schema,
                )
            )
            report = Analysis.model_validate_json(result.text)
        except ProviderFailure as error:
            raise AiFailure(error.code, retryable=error.retryable) from None
        except ValidationError:
            raise AiFailure("LLM_OUTPUT_INVALID") from None
        return report, {
            "provider": "openai",
            "model": result.resolved_model or result.provider_model,
            "prompt_version": prompt.id,
            "input_tokens": result.input_tokens,
            "output_tokens": result.output_tokens,
            "duration_ms": round((time.monotonic() - started) * 1000),
            "estimated_cost_usd": None,
        }

    async def aclose(self) -> None:
        await self.provider.aclose()


class MockModelGateway:
    async def generate(self, task: Task, *, repair: str = "") -> tuple[Analysis, dict[str, object]]:
        ticket = task.ticket
        text = str(ticket.get("description", ""))
        fields = {
            name: str(ticket[name])
            for name in (
                "service",
                "environment",
                "component",
                "build_version",
                "target",
                "role",
                "scope",
                "duration",
                "model",
                "location",
            )
            if ticket.get(name)
        }
        missing = [name for name in ("service", "environment", "impact") if not ticket.get(name)]
        if ticket.get("type") == "APPLICATION_ACCESS":
            missing += [
                "Confirm target scope, role, justification and expiry with the access owner."
            ]
        if ticket.get("type") == "DEVICE_PROVISIONING":
            missing += [
                (
                    "Confirm model, location, loan dates and business justification wi"
                    "th the asset owner."
                )
            ]
        reference = next(e for e in task.evidence if e.kind == "ticket")
        feedback = task.feedback
        if task.reviewer_feedback.required_changes:
            feedback += " Required changes: " + "; ".join(task.reviewer_feedback.required_changes)
        report: dict[str, Any] = {
            "summary": {
                "one_line_summary": str(ticket.get("title", "Engineering request"))[:300],
                "problem_statement": text[:2000],
                "business_impact": ticket.get("impact"),
                "environment": fields.get("environment"),
                "affected_components": [fields["component"]] if fields.get("component") else [],
                "unverified_claims": [
                    "The root cause and any requested permission remain unverified."
                ],
                "missing_information": missing,
                "language": task.policy.get("locale", "en-US"),
            },
            "classification": {
                "category": ticket["type"],
                "subtype": "CI_CD_FAILURE"
                if any(
                    s in (text + str(ticket.get("title"))).lower()
                    for s in ("deploy", "jenkins", "helm", "pipeline")
                )
                else "ENGINEERING_REQUEST",
                "entities": {
                    name: fields.get(name)
                    for name in (
                        "service",
                        "environment",
                        "component",
                        "build_version",
                        "target",
                        "role",
                        "scope",
                        "duration",
                        "model",
                        "location",
                    )
                },
                "impact_factors": [str(ticket["impact"])] if ticket.get("impact") else [],
                "urgency_factors": [],
                "missing_fields": missing,
                "rationale": (
                    "Synthetic deterministic proposal based on the recorded intake; no"
                    "t a measured model prediction."
                ),
                "taxonomy_version": "engineering-support-v1",
            },
            "observations": [
                {
                    "claim": "The requester reports: " + text[:500],
                    "evidence_id": reference.evidence_id,
                    "quote": text[:500],
                }
            ],
            "hypotheses": [
                {
                    "statement": (
                        "A configuration or dependency issue may explain the observed symp"
                        "toms; this is unverified."
                    ),
                    "evidence_strength": "LOW",
                    "evidence_ids": [reference.evidence_id],
                    "counterevidence": ["The current evidence does not establish a cause."],
                    "verification_action": (
                        "Compare authorized diagnostic evidence with the last healthy conf"
                        "iguration."
                    ),
                    "verification_needed": True,
                }
            ]
            if ticket["type"] == "SOFTWARE_SUPPORT"
            else [],
            "contradictions": [],
            "gaps": missing,
            "objective": (
                "Investigate the request using authorized evidence before a human decision."
            ),
            "preconditions": [
                "Use only the authorized project and evidence scope.",
                "A separate reviewer must approve any proposed change.",
            ],
            "steps": [
                {
                    "description": (
                        "Compare the reported symptom against authorized logs and the last"
                        " known healthy state."
                    )
                    + (" Address reviewer request: " + feedback if feedback else ""),
                    "expected_result": (
                        "Document what the evidence establishes and what remains unknown."
                    ),
                    "risk_level": "READ_ONLY",
                    "evidence_ids": [reference.evidence_id],
                }
            ],
            "rollback_considerations": [
                "Any later change needs an independently approved rollback plan."
            ],
            "acceptance_criteria": [
                "Every observation has a source quote.",
                "Uncertainty and safe next checks are explicit.",
            ],
            "open_questions": missing + (["Reviewer asks: " + feedback] if feedback else []),
            "change_summary": ["Revised diagnostic work and questions to address: " + feedback]
            if feedback
            else [],
            "requires_human_review": True,
            "business_decision": None,
        }
        if "plan" not in task.capabilities:
            report["steps"] = []
        if "hypothesize" not in task.capabilities:
            report["hypotheses"] = []
        return Analysis.model_validate(report), {
            "provider": "mock",
            "model": "synthetic-sdlc-v1",
            "prompt_version": PROMPT_VERSION,
            "input_tokens": None,
            "output_tokens": None,
            "duration_ms": 0,
            "estimated_cost_usd": 0.0,
        }
