import hashlib
import html
import json

from app.schemas.legacy_triage_schemas import Documents, TicketContext, TriageResult


def text(value: str) -> str:
    # Sources cannot create HTML, headings, links or executable Markdown.
    escapes: dict[int, str | int | None] = {ord(c): "\\" + c for c in "\\`*_{}[]()#+-.!|>"}
    return html.escape(value).translate(str.maketrans(escapes))


def render(context: TicketContext, result: TriageResult) -> Documents:
    request = text(context.title) + "\n\n" + text(context.description)
    feedback = text(context.feedback) or "No prior review."
    return Documents(
        input=(
            "# Step Input — Engineering Incident Triage\n\n"
            f"## Request Summary\n{request}\n\n"
            f"## Project & Environment\nProject: {text(context.project_id)}; "
            "environment unconfirmed.\n\n"
            "## Scope of This AI Step\nSynthetic classification only. "
            "No tools or external changes.\n\n"
            "## Allowed Knowledge Sources\nSynthetic incident policy v1.\n\n"
            "## Relevant Requirements and Constraints\nHuman review required.\n\n"
            "## Expected Deliverable\nA triage proposal with uncertainty.\n\n"
            "## Acceptance Checklist\nUnderstand input; verify evidence; check completeness.\n\n"
            "## Source/Evidence References\nsynthetic:incident-policy@1\n\n"
            f"## Prior Reviewer Feedback\n{feedback}\n"
        ),
        output=(
            "# Step Output — Engineering Incident Triage\n\n"
            f"## Executive Summary (plain English)\n{text(result.summary)}\n\n"
            "## Observed Facts\nRequester reports deployment failure; independently unverified.\n\n"
            "## Findings and Confidence\nMock proposal; "
            "medium impact and urgency are test values.\n\n"
            "## Evidence and Citations\nsynthetic:incident-policy@1 (synthetic fixture).\n\n"
            "## Recommended Next Actions\nVerify environment and provide sanitized logs.\n\n"
            "## Uncertainties and Missing Information\n"
            "Environment and original log are missing.\n\n"
            "## Policy/Security Considerations\nNo external action is authorized.\n\n"
            "## Reviewer Questions\nIs the environment correct? Is evidence sufficient?\n"
        ),
        review=(
            f"# Review Package — Attempt {context.attempt_number}\n\n"
            f"## What Was Requested\n{text(context.title)}\n\n"
            "## What Was Delivered\nStructured mock triage "
            "plus three immutable Markdown documents.\n\n"
            "## Evidence Coverage\nSynthetic policy only; no production evidence retrieved.\n\n"
            "## Comparison Against Acceptance Criteria\n"
            "Schema-valid proposal; completeness needs review.\n\n"
            "## Risks and Outstanding Questions\nHypotheses require verification.\n\n"
            "## Decision Guidance\nApprove, request rework with feedback, or reject.\n\n"
            f"## Prior Review History (if any)\n{feedback}\n"
        ),
    )


def artifact_hash(documents: Documents) -> str:
    content = json.dumps(
        [documents.input, documents.output, documents.review],
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    return "sha256:" + hashlib.sha256(content).hexdigest()
