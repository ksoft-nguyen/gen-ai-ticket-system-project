import json
import re

from app.safety import InputGuard, OutputGuard, SafetyViolation, redact
from app.schemas.workflow_schemas import AiFailure, Analysis, Task


def redact_tree(value: object) -> object:
    if isinstance(value, str):
        return redact(value)
    if isinstance(value, dict):
        return {k: redact_tree(v) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_tree(v) for v in value]
    return value


def _screen(task: Task) -> Task:
    serialized = json.dumps(task.ticket, ensure_ascii=False)
    InputGuard().check(serialized, 65536)
    # Scope refs and IDs never pass through model-controlled parsing.
    data = task.model_dump()
    data["ticket"] = redact_tree(task.ticket)
    data["similar_tickets"] = redact_tree(task.similar_tickets)
    data["previous_analysis"] = redact_tree(task.previous_analysis)
    data["reviewer_feedback"] = {
        "reason_codes": task.reviewer_feedback.reason_codes,
        "required_changes": [
            InputGuard().check(change, 4000) for change in task.reviewer_feedback.required_changes
        ],
    }
    data["feedback"] = InputGuard().check(task.feedback, 4000) if task.feedback else ""
    data["evidence"] = [
        dict(
            e.model_dump(),
            title=InputGuard().check(e.title, 2000),
            excerpt=InputGuard().check(e.excerpt, 20000),
        )
        for e in task.evidence
    ]
    return Task.model_validate(data)


def validate(report: Analysis, task: Task) -> None:
    try:
        OutputGuard(100000).check(report.model_dump())
    except SafetyViolation:
        raise AiFailure("CONTENT_POLICY_BLOCKED") from None
    if "plan" not in task.capabilities:
        report.steps = []
    if "hypothesize" not in task.capabilities:
        report.hypotheses = []
    if "plan" in task.capabilities and not report.steps:
        raise AiFailure("LLM_OUTPUT_INVALID")
    corpus = (
        json.dumps(task.ticket)
        + " "
        + json.dumps(task.similar_tickets)
        + " "
        + "".join(e.excerpt + " " + e.evidence_id for e in task.evidence)
    )
    encoded = report.model_dump_json()
    identifiers = re.findall(r'https?://[^\s"<>]+|\b[A-Z][A-Z0-9]+-\d+\b', encoded)
    if any(value not in corpus for value in identifiers):
        raise AiFailure("LLM_OUTPUT_INVALID")
    evidence = {e.evidence_id: e for e in task.evidence}
    # Exact quoted observations are verifiable; paraphrases alone do not establish support.
    for observation in report.observations:
        source = evidence.get(observation.evidence_id)
        if not source or observation.quote.casefold() not in source.excerpt.casefold():
            raise AiFailure("LLM_OUTPUT_INVALID")
    references = [ref for h in report.hypotheses for ref in h.evidence_ids]
    references += [ref for step in report.steps for ref in step.evidence_ids]
    if any(ref not in evidence for ref in references):
        raise AiFailure("LLM_OUTPUT_INVALID")
    source_text = "\n".join(
        e.excerpt for e in task.evidence if e.kind in {"ticket", "attachment"}
    ).casefold()
    entity_values = list(report.classification.entities.model_dump(exclude_none=True).values())
    entity_values += report.summary.affected_components
    if report.summary.environment:
        entity_values.append(report.summary.environment)
    if any(value.casefold() not in source_text for value in entity_values):
        raise AiFailure("LLM_OUTPUT_INVALID")
    if report.classification.category != task.ticket.get("type"):
        # A suggestion may challenge category, but cannot silently overwrite the trusted intake.
        report.open_questions.append(
            "The suggested category differs from intake; confirm with support."
        )
    if not report.observations:
        raise AiFailure("LLM_OUTPUT_INVALID")
    for step in report.steps:
        if (
            re.search(
                r"(?:^|[.;:]\s+)(?:delete|grant|allocate|deploy|restart|rollback|revoke|write|merge)\b|\bkubectl\s+(?:delete|apply|scale|set)\b|\bhelm\s+(?:upgrade|rollback|uninstall)\b",
                step.description,
                re.I,
            )
            and step.risk_level == "READ_ONLY"
        ):
            raise AiFailure("TOOL_NOT_ALLOWED")
    if any(
        re.search(r"root cause (?:is )?confirmed|verified root cause", o.claim, re.I)
        for o in report.observations
    ):
        raise AiFailure("LLM_OUTPUT_INVALID")
    if task.feedback and not report.change_summary:
        raise AiFailure("LLM_OUTPUT_INVALID")
    if task.previous_analysis and report.model_dump(exclude={"change_summary"}) == {
        k: v for k, v in task.previous_analysis.items() if k != "change_summary"
    }:
        raise AiFailure("LLM_OUTPUT_INVALID")


def screen(task: Task) -> Task:
    try:
        return _screen(task)
    except SafetyViolation:
        raise AiFailure("CONTENT_POLICY_BLOCKED") from None
