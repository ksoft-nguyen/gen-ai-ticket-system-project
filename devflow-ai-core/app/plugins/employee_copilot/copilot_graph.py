"""One bounded per-turn graph. All evidence is authorized again by the business service."""

import json
import re
from datetime import datetime
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from app.llm import CompletionRequest, CompletionService, ModelBudgetExceeded
from app.prompts import get_prompt
from app.safety import InputGuard, OutputGuard, SafetyViolation, safe_markdown
from app.schemas.copilot_schemas import CopilotRequest, Proposal
from app.shared import ActorScope

PROMPT_VERSION = "employee-copilot-v2"

_STOP_WORDS = frozenset(
    "a an and are as at be before can could do does for from how i in is it me my of on or "
    "our should that the their them there these they this to was we were what when which who "
    "why will with would you your after next please tell more about some check".split()
)
_FIELD_PREFIX = r"^(?:service|environment|impact|expected|actual|first observed)\s*:"


def terms(text: str) -> set[str]:
    words = set(re.findall(r"[^\W_]+", text.casefold())) - _STOP_WORDS
    result = set()
    for word in words:
        if word.endswith("ies"):
            word = word[:-3] + "y"
        elif len(word) > 4 and word.endswith("s") and not word.endswith("ss"):
            word = word[:-1]
        result.add({"connectivity": "connect", "networking": "network"}.get(word, word))
    if re.search(r"time\s*out|timeout", text, re.I):
        result.update({"connect", "dns", "network"})
    return result


def follow_up(text: str) -> bool:
    return not terms(text) or bool(
        re.search(r"^(?:and\b|what about\b|how about\b|tell me more\b)", text, re.I)
        and len(terms(text)) <= 2
    )


def conversation_topic(history: list[str]) -> str:
    return next(
        (
            text
            for text in reversed(history)
            if not follow_up(text) and not re.search(_FIELD_PREFIX, text, re.I)
        ),
        history[-1] if history else "",
    )


def passages(excerpt: str) -> list[str]:
    return [
        part.strip()
        for part in re.split(r"\n\s*\n", excerpt)
        if part.strip() and not part.lstrip().startswith(("#", ">", "```", "- ["))
    ]


def relevant_excerpt(excerpt: str, query: str, limit: int = 1200) -> str:
    parts = passages(excerpt)
    if not parts:
        return excerpt[:limit]
    wanted = terms(query)
    best = max(parts, key=lambda part: len(terms(part) & wanted))
    # Keep a contiguous source window so exact-quote citations remain verifiable by NestJS.
    start = excerpt.find(best)
    if len(excerpt) - excerpt.find(parts[0]) <= limit:
        start = excerpt.find(parts[0])
    return excerpt[start : start + limit]


class State(TypedDict, total=False):
    request: CopilotRequest
    evidence: list[dict[str, object]]
    intent: str
    output: Proposal
    usage: dict[str, object]


def intent(text: str, history: str = "") -> str:
    value = text.lower()
    draft = r"\b(create|prepare|draft|raise|open|submit)\b.*\b(ticket|request)\b"
    if re.search(
        r"\b(?:do not|don't|never)\s+(?:create|prepare|draft|raise|open|submit)\b",
        value,
    ):
        return "knowledge"
    if re.search(draft, value) and not re.search(r"^how\b", value):
        return "draft_request"
    if re.search(r"\b(status|track|progress)\b", value):
        return "ticket_status"
    if re.search(r"\b(access|permission|policy|equipment|device)\b", value):
        return "policy"
    if re.search(draft, history, re.I) and re.search(_FIELD_PREFIX, value):
        return "draft_request"
    if history and follow_up(text):
        return intent(history)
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
        previous_users = [m.text for m in request.history if m.role == "user"]
        topic = conversation_topic(previous_users)
        query = request.user_text
        if follow_up(query) and topic:
            query = topic + " " + query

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
                try:
                    excerpt = InputGuard().check(str(source.get("excerpt", "")), 20000)
                    title = InputGuard().check(
                        str(source.get("title") or "Approved source"), 2000
                    )
                except SafetyViolation:
                    continue
                permitted.append(
                    {
                        "id": str(source["id"]),
                        "title": title[:200],
                        "excerpt": relevant_excerpt(excerpt, query),
                    }
                )
            route = intent(request.user_text, topic)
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
                permitted.sort(
                    key=lambda source: str(source["id"]).startswith("ticket:")
                )
            return {"evidence": permitted, "intent": route}

        async def reason(state: State) -> State:
            if state.get("output") is not None:
                return {}
            history = []
            for message in request.history[-4:]:
                try:
                    history.append(
                        {
                            "role": message.role,
                            "text": InputGuard().check(message.text[:500], 4000),
                        }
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
                    if len(data["evidence"]) > 2:
                        data["evidence"].pop()
                    elif len(data["history"]) > 2:
                        data["history"].pop(0)
                    elif len(data["evidence"]) > 1:
                        data["evidence"].pop()
                    elif (
                        data["evidence"]
                        and len(str(data["evidence"][0]["excerpt"])) > 200
                    ):
                        data["evidence"][0]["excerpt"] = str(
                            data["evidence"][0]["excerpt"]
                        )[:200]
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
            if state.get("intent") == "draft_request":
                if (
                    proposal.answer_kind != "draft"
                    or proposal.proposed_ticket_draft is None
                ):
                    raise ValueError("invalid_ticket_draft")
                source_text = "\n".join(
                    [m.text for m in request.history if m.role == "user"]
                    + [request.user_text]
                )
                source_terms = set(re.findall(r"[a-z0-9]+", source_text.casefold()))
                stop_terms = {
                    "a",
                    "an",
                    "and",
                    "after",
                    "before",
                    "for",
                    "from",
                    "in",
                    "is",
                    "of",
                    "the",
                    "to",
                    "with",
                }
                draft = proposal.proposed_ticket_draft
                for field in ("service", "environment", "impact", "expected", "actual"):
                    value = getattr(draft, field)
                    reported = re.findall(
                        r"(?:^|[;\n])\s*" + field + r"\s*:\s*([^;\n]+)",
                        source_text,
                        re.I,
                    )
                    if reported:
                        setattr(draft, field, reported[-1].strip())
                    elif value:
                        terms = set(re.findall(r"[a-z0-9]+", value.casefold()))
                        if (
                            terms - stop_terms
                            and not (terms - stop_terms) <= source_terms
                        ):
                            setattr(draft, field, None)
                timestamp = re.search(
                    r"(?:^|[;\n])\s*first observed(?: at)?\s*:\s*"
                    r"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?"
                    r"(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)",
                    source_text,
                    re.I,
                )
                if timestamp:
                    try:
                        draft.first_observed_at = datetime.fromisoformat(
                            timestamp.group(1).replace("Z", "+00:00")
                        )
                    except ValueError:
                        draft.first_observed_at = None
                else:
                    draft.first_observed_at = None
                # Draft facts come from requester text, not retrieved knowledge.
                # Do not persist citations the model attached to this non-answer.
                proposal.citations = []
            permitted = {
                str(e["id"]): str(e["excerpt"]) for e in state.get("evidence", [])
            }
            if any(
                c.evidence_id not in permitted
                or c.quote not in permitted[c.evidence_id]
                for c in proposal.citations
            ):
                raise ValueError("unverified_citation")
            if (
                proposal.answer_kind in {"evidence_guidance", "policy"}
                and not proposal.citations
            ):
                raise ValueError("missing_grounding")
            if (
                proposal.proposed_ticket_draft is not None
                and state.get("intent") != "draft_request"
            ):
                raise ValueError("unsolicited_ticket_draft")
            OutputGuard(max_bytes=40000).check(proposal.model_dump(mode="json"))
            return {}

        builder = StateGraph(State)
        builder.add_node("request_guard", screen)
        builder.add_node("bounded_reasoning", reason)
        builder.add_node("grounding_guard", validate)
        builder.add_edge(START, "request_guard")
        builder.add_edge("request_guard", "bounded_reasoning")
        builder.add_edge("bounded_reasoning", "grounding_guard")
        builder.add_edge("grounding_guard", END)
        final = await builder.compile().ainvoke(
            {"request": request}, {"recursion_limit": 8}
        )
        proposal = final["output"].model_dump(mode="json")
        return {
            "contract_version": "employee-copilot.v1",
            "run_id": request.run_id,
            **proposal,
            "execution_mode": "SIMULATED" if self.mock else "LIVE",
            "model_usage": final.get("usage", {}),
        }


class CopilotMockModel:
    """Extractive source preview for local use; it does not simulate open-ended inference."""

    async def complete(self, request: CompletionRequest):  # type: ignore[no-untyped-def]
        from app.llm import CompletionResult

        data = json.loads(request.messages[-1].content)
        text = data["user_text"]
        users = [m["text"] for m in data["history"] if m["role"] == "user"]
        context = conversation_topic(users) + " " + text if follow_up(text) else text
        if data["intent"] == "draft_request" and intent(text) != "draft_request":
            context = "\n".join([*users, text])
        wanted = terms(context)
        sources = [e for e in data["evidence"] if not e["id"].startswith("ticket:")]
        source = max(
            sources,
            key=lambda e: (
                3 * len(terms(e["title"]) & wanted) + len(terms(e["excerpt"]) & wanted)
            ),
            default=None,
        )
        if source and not (terms(source["title"] + " " + source["excerpt"]) & wanted):
            source = None
        citations: list[dict[str, str]] = []
        draft = None
        missing = []
        if data["intent"] == "draft_request":
            # Only user-reported values can become fields. Assistant suggestions are not facts.
            def reported(label: str) -> str | None:
                found = re.findall(
                    r"(?:^|[;\n])\s*" + label + r"\s*:\s*([^;\n]+)", context, re.I
                )
                return found[-1].strip() if found else None

            observed = reported("first observed(?: at)?")
            if observed:
                try:
                    observed = datetime.fromisoformat(
                        observed.replace("Z", "+00:00")
                    ).isoformat()
                except ValueError:
                    observed = None
            original = next(
                (m for m in reversed(users) if intent(m) == "draft_request"), text
            )
            if intent(text) == "draft_request":
                original = text
            environment = reported("environment") or next(
                (
                    env
                    for env in ["UAT", "DEV", "Production", "CI", "QA", "Staging"]
                    if re.search(r"\b" + env + r"\b", context, re.I)
                ),
                None,
            )
            service = reported("service")
            if not service:
                found = re.search(r"\b[\w-]+[ -]api\b", context, re.I)
                service = found.group(0).replace(" ", "-").lower() if found else None
            draft = {
                "type": "APPLICATION_ACCESS"
                if re.search(r"access|permission|github", context, re.I)
                else "DEVICE_PROVISIONING"
                if re.search(r"device|laptop|equipment|macbook", context, re.I)
                else "SOFTWARE_SUPPORT",
                "title": original[:160],
                "description": context.strip()[:4000]
                if len(context.strip()) >= 18
                else "Engineering assistance requested: " + context,
                "service": service,
                "environment": environment,
                "impact": reported("impact"),
                "expected": reported("expected"),
                "actual": reported("actual"),
                "first_observed_at": observed,
            }
            missing = [
                label
                for field, label in [
                    ("service", "affected service"),
                    ("environment", "environment"),
                    ("impact", "business impact"),
                    ("first_observed_at", "first observed time"),
                ]
                if not draft[field]
            ]
            message = (
                "## Ticket draft prepared\nNo ticket has been created. Review and edit the "
                "fields in the standard request form, then explicitly select **Create Ticket**."
            )
            if missing:
                message += "\n\nPlease confirm: " + ", ".join(missing) + "."
            kind = "draft"
        elif source:
            selected = passages(source["excerpt"])[:4] or [source["excerpt"]]
            documentation = bool(
                re.search(
                    r"\b(?:document|documentation|recordkeeping)\b|\bhow.*\brecord\b",
                    context,
                    re.I,
                )
            )
            heading = (
                "Access policy"
                if data["intent"] == "policy"
                else "Workflow documentation"
                if documentation
                else "Suggested investigation"
            )
            message = (
                "## " + heading + "\n\n**" + safe_markdown(source["title"]) + "**\n\n"
            )
            for number, passage in enumerate(selected, 1):
                quote = passage[:700]
                message += str(number) + ". " + safe_markdown(quote) + "\n\n"
                citations.append({"evidence_id": source["id"], "quote": quote})
            if data["intent"] != "policy" and not documentation:
                message += (
                    "**Needs confirmation:** these source excerpts describe guidance and "
                    "observations; they do not establish the cause of your current incident."
                )
            kind = "policy" if data["intent"] == "policy" else "evidence_guidance"
        else:
            message = (
                "## Needs confirmation\nNo approved project evidence matches this question. "
                "Share the affected service and the specific policy or symptom you want to check."
            )
            kind = "clarification"
        value = Proposal.model_validate(
            dict(
                answer_markdown=message,
                answer_kind=kind,
                citations=citations,
                unverified_hypotheses=[],
                suggested_actions=[],
                missing_fields=missing,
                proposed_ticket_draft=draft,
            )
        )
        return CompletionResult(
            text=value.model_dump_json(),
            provider_model="mock-deterministic-v1",
            estimated_cost_usd=0.0,
        )
