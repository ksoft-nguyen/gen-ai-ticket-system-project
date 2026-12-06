import asyncio
import hashlib
import json
import os
import tempfile
from pathlib import Path
from urllib.parse import quote

from app.safety import safe_markdown
from app.schemas.workflow_schemas import AiFailure, Analysis, Task


def sha256(content: str) -> str:
    return "sha256:" + hashlib.sha256(content.encode()).hexdigest()


def bullets(values: list[str]) -> str:
    return (
        "\n".join("- " + safe_markdown(v) for v in values)
        or "- None supplied; human verification remains required."
    )


def render(task: Task, report: Analysis) -> dict[str, str]:
    title = safe_markdown(str(task.ticket.get("title", "Engineering request")))
    metadata = (
        f"Attempt {task.attempt_number} · Template {safe_markdown(task.template_version_id)} · "
        f"Input hash {task.input_hash}"
    )
    inputs = f"""# Step Input — {title}

{metadata}

## 1. Executive context

{safe_markdown(report.summary.problem_statement)}

## 2. Original business request

{safe_markdown(str(task.ticket.get("description", "")))}

## 3. Known facts and current status

{bullets([o.claim + " [" + o.evidence_id + "]" for o in report.observations])}

## 4. Approved source scope

{bullets([e.title + " · " + e.source_version + " · " + e.evidence_id for e in task.evidence])}

## 5. Requested outcome

{safe_markdown(report.objective)}

## 6. Constraints and prohibited actions

No automatic approval, Jira write, access grant, device allocation or environment change.

{bullets(report.preconditions)}

## 7. Human acceptance criteria

{bullets(report.acceptance_criteria)}

## Reviewer feedback for this attempt

{safe_markdown(task.feedback) if task.feedback else "First attempt; no prior feedback."}
"""
    output = f"""# Step Output — {title}

{metadata}

## Executive summary

{safe_markdown(report.summary.one_line_summary)}

This is a proposal requiring independent human review.
It does not confirm a root cause or authorize a change.

## Observed findings

{bullets([o.claim + " [" + o.evidence_id + "] — quote: " + o.quote for o in report.observations])}

## Possible causes — not yet confirmed

"""
    for h in report.hypotheses:
        output += (
            f"### Hypothesis: {safe_markdown(h.statement)}\n\n"
            f"Evidence strength: {h.evidence_strength}. Verification required.\n\n"
            f"{bullets(h.evidence_ids)}\n\nCounterevidence / missing checks:\n"
            f"{bullets(h.counterevidence)}\n\n"
            f"Safe next check: {safe_markdown(h.verification_action)}\n\n"
        )
    if not report.hypotheses:
        output += (
            "No cause established. Complete the missing-information and policy review first.\n\n"
        )
    output += "## Recommended next actions\n\n"
    for i, step in enumerate(report.steps, 1):
        output += (
            f"{i}. **{step.risk_level}** — {safe_markdown(step.description)}\n\n"
            f"   Expected result: {safe_markdown(step.expected_result)}\n\n"
        )
    output += f"""## Risks and limitations

{bullets(report.gaps + report.contradictions + report.summary.unverified_claims)}

## Rollback considerations for a later approved change

{bullets(report.rollback_considerations)}

## Questions requiring human clarification

{bullets(report.open_questions + report.summary.missing_information)}

## References

"""
    for e in task.evidence:
        output += (
            f"- **{safe_markdown(e.evidence_id)}** · {safe_markdown(e.title)} · "
            f"source version {safe_markdown(e.source_version)} · "
            f"{safe_markdown(e.classification)}\n\n  {safe_markdown(e.excerpt[:1200])}\n\n"
        )
    changes = list(report.change_summary)
    if task.previous_analysis:
        for name in ["observations", "hypotheses", "steps", "open_questions"]:
            if task.previous_analysis.get(name) != report.model_dump()[name]:
                changes.append(
                    f"{name.replace('_', ' ').capitalize()} changed from the previous attempt. "
                    "Historical content remains immutable."
                )
    review = f"""# Review Package — {title}

## What the worker was asked to do

{safe_markdown(report.objective)}

## What the worker delivered

A structured summary, intake classification, evidence-backed observations,
unverified hypotheses and a proposed investigation plan.

## Quality and evidence checklist

- [ ] The output answers the original request.
- [ ] Evidence and source references support the observations.
- [ ] Uncertainty, risks and limitations are explicit.
- [ ] Proposed actions are safe and require the applicable approval.

## Differences from previous attempt

{bullets(changes) if changes else "Initial attempt; no previous revision."}

## Reviewer decision

Pending independent human decision in DevFlow. The AI cannot approve this package.

## Execution trace references

{metadata}

Correlation: {safe_markdown(task.correlation_id)}
"""
    return {"Input.md": inputs, "Output.md": output, "Review-Package.md": review}


def object_key(task: Task) -> str:
    return "/".join(
        quote(v, safe="")
        for v in [
            "projects",
            task.project_id,
            "tickets",
            str(task.ticket["id"]),
            "steps",
            task.step_id,
            "attempts",
            task.attempt_id,
        ]
    )


def manifest_for(task: Task, files: dict[str, str], prefix: str) -> dict[str, object]:
    return {
        "schemaVersion": "ai-artifacts.v1",
        "attemptId": task.attempt_id,
        "inputHash": task.input_hash,
        "files": {
            name: {
                "uri": prefix + "/" + name,
                "contentHash": sha256(content),
                "sizeBytes": len(content.encode()),
            }
            for name, content in files.items()
        },
    }


class LocalStore:
    def __init__(self, root: Path):
        self.root = root.resolve()

    async def publish(self, task: Task, files: dict[str, str]) -> dict[str, object]:
        return await asyncio.to_thread(self._publish, task, files)

    def _publish(self, task: Task, files: dict[str, str]) -> dict[str, object]:
        identity = hashlib.sha256(object_key(task).encode()).hexdigest()
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        target = self.root / identity
        manifest = manifest_for(task, files, "local://ai-artifacts/" + identity)
        all_files = {**files, "manifest.json": json.dumps(manifest, sort_keys=True)}
        temporary = Path(tempfile.mkdtemp(prefix=".publish-", dir=self.root))
        try:
            for name, content in all_files.items():
                with (temporary / name).open("x") as f:
                    f.write(content)
                    f.flush()
                    os.fsync(f.fileno())
            if target.exists():
                if any(
                    (target / name).read_text() != content for name, content in all_files.items()
                ):
                    raise AiFailure("ARTIFACT_IMMUTABILITY_CONFLICT")
            else:
                temporary.rename(target)
            return manifest
        except OSError:
            raise AiFailure("ARTIFACT_WRITE_FAILED", retryable=True) from None
        finally:
            if temporary.exists():
                for file in temporary.iterdir():
                    file.unlink()
                temporary.rmdir()


class S3Store:
    def __init__(self, client: object, bucket: str):
        self.client, self.bucket = client, bucket

    async def publish(self, task: Task, files: dict[str, str]) -> dict[str, object]:
        return await asyncio.to_thread(self._publish, task, files)

    def _publish(self, task: Task, files: dict[str, str]) -> dict[str, object]:
        from typing import Any, cast

        client = cast(Any, self.client)
        path = object_key(task)
        manifest = manifest_for(task, files, "s3://" + self.bucket + "/" + path)
        all_files = {**files, "manifest.json": json.dumps(manifest, sort_keys=True)}
        try:
            for name, content in all_files.items():
                key = path + "/" + name
                try:
                    client.put_object(
                        Bucket=self.bucket,
                        Key=key,
                        Body=content.encode(),
                        ContentType="application/json"
                        if name.endswith(".json")
                        else "text/markdown",
                        ServerSideEncryption="AES256",
                        IfNoneMatch="*",
                        Metadata={"sha256": sha256(content)[7:]},
                    )
                except client.exceptions.ClientError as error:
                    if error.response["ResponseMetadata"]["HTTPStatusCode"] not in {409, 412}:
                        raise
                    existing = client.get_object(Bucket=self.bucket, Key=key)["Body"].read()
                    if existing != content.encode():
                        raise AiFailure("ARTIFACT_IMMUTABILITY_CONFLICT") from None
            return manifest
        except AiFailure:
            raise
        except Exception:
            raise AiFailure("ARTIFACT_WRITE_FAILED", retryable=True) from None
