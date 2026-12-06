"""One bounded per-turn graph. All evidence is authorized again by the business service."""

import json
import re
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from app.llm import CompletionRequest, CompletionService, ModelBudgetExceeded
from app.prompts import get_prompt
from app.safety import InputGuard, OutputGuard, SafetyViolation, safe_markdown
from app.schemas.copilot_schemas import CopilotRequest, Proposal
from app.shared import ActorScope

PROMPT_VERSION = "employee-copilot-v1"


class State(TypedDict, total=False):
    request: CopilotRequest
    evidence: list[dict[str, object]]
    intent: str
    output: Proposal
    usage: dict[str, object]


def intent(text: str, history: str = "") -> str:
    value = text.lower()
    if re.search(r"\b(create|prepare|draft|raise|open|submit)\b.*\b(ticket|request)\b", value):
        return "draft_request"
    if re.search(r"\b(status|track|progress)\b", value):
        return "ticket_status"
    if re.search(r"\b(access|permission|policy|equipment|device)\b", value):
        return "policy"
    if "ticket draft" in history.lower():
        return "draft_request"
    return "knowledge"


def fallback(kind: str, message: str) -> Proposal:
    return Proposal.model_validate(
        dict(
            answer_markdown=message,
            answer_kind=kind,
            citations=[],
            unverified_hypotheses=[],
            suggested_actions=[],
            missing_fields=[],
            proposed_ticket_draft=None,
        )
    )


class EmployeeCopilotGraph:
    def __init__(self, gateway: CompletionService, *, mock: bool) -> None:
        self.gateway, self.mock = gateway, mock

    async def execute(self, request: CopilotRequest) -> dict[str, object]:
        async def screen(state: State) -> State:
            try:
                InputGuard().check(request.user_text, 16000)
            except SafetyViolation:
                return {
                    "output": fallback(
                        "refusal",
                        (
                            "I can help with authorized project information and ticket drafts. I "
                            "cannot bypass permissions, reveal secrets, or execute privileged "
                            "actions."
                        ),
                    )
                }
            permitted: list[dict[str, object]] = []
            for source in request.evidence:
                excerpt = str(source.get("excerpt", ""))[:1200]
                try:
                    excerpt = InputGuard().check(excerpt, 16000)
                except SafetyViolation:
                    continue
                permitted.append(
                    {
                        "id": str(source["id"]),
                        "title": str(source.get("title", ""))[:200],
                        "excerpt": excerpt,
                    }
                )
            route = intent(request.user_text, " ".join(m.text for m in request.history[-4:]))
            if not permitted and route != "draft_request":
                return {
                    "evidence": [],
                    "intent": route,
                    "output": fallback(
                        "clarification",
                        (
                            "## Needs confirmation\nI could not find enough "
                            "approved project evidence "
                            "to answer reliably. Which service and environment "
                            "are affected, when did"
                            " this start, and what sanitized error or ticket "
                            "reference can you share?"
                        ),
                    ),
                }
            if route != "ticket_status":
                permitted.sort(key=lambda source: str(source["id"]).startswith("ticket:"))
            return {"evidence": permitted, "intent": route}

        async def reason(state: State) -> State:
            if state.get("output") is not None:
                return {}
            history = []
            for message in request.history[-4:]:
                try:
                    history.append(
                        {"role": message.role, "text": InputGuard().check(message.text[:500], 4000)}
                    )
                except SafetyViolation:
                    continue
            data: dict[str, Any] = {
                "intent": state["intent"],
                "user_text": InputGuard().check(request.user_text, 16000),
                "history": history,
                "evidence": state["evidence"],
                "locale": request.locale,
            }
            # Bound context without inventing a token count; the shared gateway applies a
            # conservative admission budget.
            while len(json.dumps(data).encode()) > 6000 and data["history"]:
                data["history"].pop(0)
            spec = Proposal.model_json_schema()
            scope = ActorScope(
                tenant_id=request.tenant_id,
                project_id=request.project_id,
                actor_id=request.actor_id,
                scope_id=request.actor_scope_ref,
                capabilities=frozenset(),
                allowed_source_ids=frozenset(),
                data_classification="synthetic" if self.mock else "approved_internal",
            )
            while True:
                completion_request = CompletionRequest(
                    messages=get_prompt(PROMPT_VERSION).render(data),
                    model_alias="employee-copilot",
                    max_output_tokens=1500,
                    trace_id=request.run_id,
                    response_schema=spec,
                )
                try:
                    self.gateway.quote(completion_request, scope)
                    break
                except ModelBudgetExceeded:
                    if data["history"]:
                        data["history"].pop(0)
                    elif len(data["evidence"]) > 1:
                        data["evidence"].pop()
                    elif data["evidence"] and len(str(data["evidence"][0]["excerpt"])) > 200:
                        data["evidence"][0]["excerpt"] = str(data["evidence"][0]["excerpt"])[:200]
                    else:
                        raise
            completion = await self.gateway.complete(completion_request, scope)
            proposal = Proposal.model_validate_json(completion.text)
            return {
                "output": proposal,
                "evidence": data["evidence"],
                "usage": {
                    "prompt_version": PROMPT_VERSION,
                    "model": completion.provider_model,
                    "resolved_model": completion.resolved_model,
                    "input_tokens": completion.input_tokens,
                    "output_tokens": completion.output_tokens,
                    "estimated_cost_usd": completion.estimated_cost_usd,
                },
            }

        async def validate(state: State) -> State:
            proposal = state["output"]
            permitted = {str(e["id"]): str(e["excerpt"]) for e in state.get("evidence", [])}
            if any(
                c.evidence_id not in permitted or c.quote not in permitted[c.evidence_id]
                for c in proposal.citations
            ):
                raise ValueError("unverified_citation")
            if proposal.answer_kind in {"evidence_guidance", "policy"} and not proposal.citations:
                raise ValueError("missing_grounding")
            if (
                proposal.proposed_ticket_draft is not None
                and state.get("intent") != "draft_request"
            ):
                raise ValueError("unsolicited_ticket_draft")
            OutputGuard(max_bytes=40000).check(proposal.model_dump())
            return {}

        builder = StateGraph(State)
        builder.add_node("request_guard", screen)
        builder.add_node("bounded_reasoning", reason)
        builder.add_node("grounding_guard", validate)
        builder.add_edge(START, "request_guard")
        builder.add_edge("request_guard", "bounded_reasoning")
        builder.add_edge("bounded_reasoning", "grounding_guard")
        builder.add_edge("grounding_guard", END)
        final = await builder.compile().ainvoke({"request": request}, {"recursion_limit": 8})
        proposal = final["output"].model_dump()
        return {
            "contract_version": "employee-copilot.v1",
            "run_id": request.run_id,
            **proposal,
            "execution_mode": "SIMULATED" if self.mock else "LIVE",
            "model_usage": final.get("usage", {}),
        }


class CopilotMockModel:
    """Deterministic, explicitly simulated provider for CI and synthetic local datasets."""

    async def complete(self, request: CompletionRequest):  # type: ignore[no-untyped-def]
        from app.llm import CompletionResult

        data = json.loads(request.messages[-1].content)
        source = next(
            (evidence for evidence in data["evidence"] if not evidence["id"].startswith("ticket:")),
            data["evidence"][0] if data["evidence"] else None,
        )
        citations = (
            [{"evidence_id": source["id"], "quote": source["excerpt"][:300]}] if source else []
        )
        history = " ".join(m["text"] for m in data["history"] if m["role"] == "user")
        text = data["user_text"]
        draft = None
        if data["intent"] == "draft_request":
            context = history + " " + text
            draft = {
                "type": "APPLICATION_ACCESS"
                if re.search(r"access|permission|github", context, re.I)
                else "DEVICE_PROVISIONING"
                if re.search(r"device|laptop|equipment|macbook", context, re.I)
                else "SOFTWARE_SUPPORT",
                "title": text[:160],
                "description": context.strip()[:4000]
                if len(context.strip()) >= 18
                else "Engineering assistance requested: " + context,
                "service": "payment-api" if re.search(r"payment[- ]api", context, re.I) else None,
                "environment": next(
                    (
                        env
                        for env in ["UAT", "DEV", "Production", "CI"]
                        if re.search(r"\b" + env + r"\b", context, re.I)
                    ),
                    None,
                ),
                "impact": None,
                "expected": None,
                "actual": None,
                "first_observed_at": None,
            }
            message = (
                "## Ticket draft prepared\nNo ticket has been created. Review and edit the"
                " fields in the standard request form, then explicitly select **Create "
                "Ticket**.\n\nPlease confirm business impact, first observed time, and "
                "sanitized evidence."
            )
            kind = "draft"
        elif source:
            message = (
                "## Suggested investigation\nThe approved source reports:\n\n> "
                + safe_markdown(source["excerpt"][:500])
                + (
                    "\n\n### Safe next steps\n1. Confirm the affected service, environment, and "
                    "timestamp.\n2. Compare the reported symptoms with the cited runbook.\n3. "
                    "Ask the owning support team to verify the proposed next action.\n\n**Needs"
                    " confirmation:** this evidence does not establish a root cause. No "
                    "deployment, access grant, or Jira write was executed."
                )
            )
            kind = "evidence_guidance"
        else:
            message = (
                "## Needs confirmation\nNo approved policy source was found for this "
                "project. Contact the service owner or prepare a service request for "
                "review. Access and equipment require the standard approval workflow."
            )
            kind = "clarification"
        value = Proposal.model_validate(
            dict(
                answer_markdown=message,
                answer_kind=kind,
                citations=citations,
                unverified_hypotheses=[],
                suggested_actions=[],
                missing_fields=["business impact", "first observed time"] if draft else [],
                proposed_ticket_draft=draft,
            )
        )
        return CompletionResult(
            text=value.model_dump_json(),
            provider_model="mock-deterministic-v1",
            estimated_cost_usd=0.0,
        )
