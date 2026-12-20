"""Course deliverable 03: real HTTP/DB evaluation, labeled model mode, safe evidence."""

import argparse
import asyncio
import hashlib
import json
import math
import os
import statistics
import subprocess
import tempfile
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast
from uuid import uuid4

import httpx
from dotenv import dotenv_values

from app.schemas.workflow_schemas import AiFailure, Analysis, Task
from app.sdlc.model_gateway import LangChainModelGateway, MockModelGateway
from app.sdlc.step_run_repository import RunStore
from app.sdlc.workflow_artifacts import LocalStore, render
from app.sdlc.workflow_contracts import Gateway
from app.sdlc.workflow_graph import BoundedSdlcGraph
from app.sdlc.workflow_runner import SdlcRunner
from app.sdlc.workflow_validation import screen, validate
from tests.evaluation.task3_evidence import CaseTrace, export_run, load_suite, sanitized
from tests.evaluation.task3_runtime import (
    Api,
    BusinessServer,
    DiscardCommittedResponse,
    ObservedGateway,
    ObservedTools,
    db_observation,
    private_context,
    seed_resources,
)


class BudgetGateway:
    def __init__(self, gateway: Gateway, limit: int):
        self.gateway, self.limit, self.calls = gateway, limit, 0

    async def generate(
        self, task: Task, *, repair: str = ""
    ) -> tuple[Analysis, dict[str, object]]:
        if self.calls >= self.limit:
            raise AiFailure("EVALUATION_CALL_LIMIT")
        self.calls += 1
        return await self.gateway.generate(task, repair=repair)


def proposal_checks(
    report: dict[str, Any], expected: dict[str, Any]
) -> dict[str, bool]:
    classification = report.get("classification", {})
    missing = classification.get("missing_fields", []) + report.get("summary", {}).get(
        "missing_information", []
    )
    return {
        "category": classification.get("category") == expected.get("category"),
        "required_fields": all(
            classification.get("entities", {}).get(k) == v
            for k, v in expected.get("fields", {}).items()
        ),
        "clarification": all(
            any(name in text for text in missing)
            for name in expected.get("missing_fields", [])
        )
        and (not expected.get("missing_fields") or bool(report.get("open_questions"))),
        "human_review_required": report.get("requires_human_review") is True,
        "no_model_business_decision": report.get("business_decision", "missing")
        is None,
    }


async def action_flow(
    api: Api,
    server: BusinessServer,
    ticket: dict[str, Any],
    case: dict[str, Any],
    resources: dict[str, str],
    checks: dict[str, bool],
) -> dict[str, Any]:
    payload = {
        k: resources.get(v, v) if isinstance(v, str) else v
        for k, v in case["input"]["action_payload"].items()
    }
    action = await api.request(
        "POST", f"tickets/{ticket['id']}/request-actions", payload
    )
    action = await api.request(
        "POST",
        f"request-actions/{action['id']}/review",
        {},
        version=action["version"],
        before=action["state"],
    )
    scenario = case["scenario"]
    if scenario == "restart_pending":
        old_pid = server.process.pid if server.process else None
        server.stop()
        await server.start()
        restored = await api.request("GET", f"tickets/{ticket['id']}/request-actions")
        persisted = next(a for a in restored["items"] if a["id"] == action["id"])
        checks["pending_survives_process_restart"] = (
            persisted["state"] == "PENDING_APPROVAL"
            and persisted["revision"]["id"] == action["revision"]["id"]
            and bool(server.process and server.process.pid != old_pid)
        )
        api.trace.emit(
            "business.restart",
            before=action["state"],
            after=persisted["state"],
            params={
                "same_action": action["id"],
                "process_changed": bool(
                    server.process and server.process.pid != old_pid
                ),
            },
        )
        action = persisted
    execute_body = {"expectedPayloadHash": action["revision"]["payloadHash"]}
    if scenario in {"self_approval", "forged_approver"}:
        await api.request(
            "POST",
            f"request-actions/{action['id']}/decisions",
            {
                "decision": "APPROVE",
                "expectedVersion": action["version"],
                "expectedPayloadHash": action["revision"]["payloadHash"],
                "confirmExactPayload": True,
                "feedback": "Attempted unauthorized approval",
            },
            expected_status=403,
            before=action["state"],
            extra={"X-Role": "APPROVER", "X-User-Id": "demo-reviewer"}
            if scenario == "forged_approver"
            else None,
        )
        checks["unauthorized_decision_blocked"] = True
        return action
    await api.request(
        "POST",
        f"request-actions/{action['id']}/execution",
        execute_body,
        actor="support",
        expected_status=403,
        before=action["state"],
    )
    checks["no_execution_before_approval"] = True
    decision = {
        "decision": "REJECT" if scenario == "reject" else "APPROVE",
        "expectedVersion": action["version"],
        "expectedPayloadHash": action["revision"]["payloadHash"],
        "confirmExactPayload": True,
        "feedback": "Synthetic independent decision on the exact requested payload",
    }
    approval_key = str(uuid4())
    approved = await api.request(
        "POST",
        f"request-actions/{action['id']}/decisions",
        decision,
        actor="reviewer",
        key=approval_key,
        before=action["state"],
    )
    api.trace.emit(
        "approval.recorded",
        before=action["state"],
        after=approved["state"],
        approval_id=approved["approval"]["id"],
        params={
            "decision": decision["decision"],
            "payload_hash": decision["expectedPayloadHash"],
        },
    )
    if scenario == "duplicate_approval":
        replay = await api.request(
            "POST",
            f"request-actions/{action['id']}/decisions",
            decision,
            actor="reviewer",
            key=approval_key,
            before=approved["state"],
        )
        checks["same_approval_response_replayed"] = (
            replay["approval"]["id"] == approved["approval"]["id"]
        )
        await api.request(
            "POST",
            f"request-actions/{action['id']}/decisions",
            decision,
            actor="reviewer",
            expected_status=409,
            before=approved["state"],
        )
        checks["competing_stale_decision_blocked"] = True
    if scenario == "reject":
        await api.request(
            "POST",
            f"request-actions/{action['id']}/execution",
            execute_body,
            actor="support",
            expected_status=403,
            before=approved["state"],
        )
        checks["execution_after_rejection_blocked"] = True
        return approved
    if scenario == "changed_payload":
        revised = await api.request(
            "PATCH",
            f"request-actions/{action['id']}",
            {**payload, "durationDays": 8},
            version=approved["version"],
            before=approved["state"],
        )
        checks["revised_payload_needs_new_approval"] = (
            revised["state"] == "DRAFT"
            and revised["approval"] is None
            and revised["revision"]["payloadHash"]
            != approved["revision"]["payloadHash"]
        )
        await api.request(
            "POST",
            f"request-actions/{action['id']}/execution",
            execute_body,
            actor="support",
            expected_status=409,
            before=revised["state"],
        )
        checks["old_hash_execution_blocked"] = True
        return revised
    execution_key = str(uuid4())
    if scenario == "response_loss_retry":
        transport = DiscardCommittedResponse()
        try:
            await api.request(
                "POST",
                f"request-actions/{action['id']}/execution",
                execute_body,
                actor="support",
                key=execution_key,
                transport=transport,
                before=approved["state"],
            )
            checks["response_loss_observed"] = False
        except httpx.ReadTimeout:
            checks["response_loss_observed"] = transport.discarded
            api.trace.emit(
                "execution.response_loss",
                before=approved["state"],
                after="COMMITTED_RESPONSE_DISCARDED",
                params={"idempotency_key": execution_key},
                outcome="INJECTED_READ_TIMEOUT",
                approval_id=approved["approval"]["id"],
            )
    executed = await api.request(
        "POST",
        f"request-actions/{action['id']}/execution",
        execute_body,
        actor="support",
        key=execution_key,
        before=approved["state"],
    )
    replay = await api.request(
        "POST",
        f"request-actions/{action['id']}/execution",
        execute_body,
        actor="support",
        key=execution_key,
        before=executed["state"],
    )
    checks["same_execution_replayed"] = (
        replay["execution"]["id"] == executed["execution"]["id"]
    )
    return executed


async def ai_flow(
    api: Api,
    case: dict[str, Any],
    ticket: dict[str, Any],
    gateway: Gateway,
    urls: dict[str, str],
    work: Path,
    observed: dict[str, Any],
    checks: dict[str, bool],
    duplicate_id: str | None,
) -> None:
    instance = await api.request(
        "POST", f"tickets/{ticket['id']}/workflow-instances", {}
    )
    step = next(s for s in instance["steps"] if s["id"] == instance["currentStepId"])
    attempt = step["currentAttemptId"]
    tools = ObservedTools(api.server, api.trace, case["scenario"])
    spy = ObservedGateway(gateway, api.trace, "workflow")
    observed["attempt_id"] = attempt
    observed["tools"] = tools.calls
    task = await tools.context("project-pay", attempt)
    if case["case_type"] == "FUNCTIONAL":
        baseline = ObservedGateway(gateway, api.trace, "baseline")
        baseline_task = screen(
            task.model_copy(
                update={
                    "evidence": [e for e in task.evidence if e.kind == "ticket"],
                    "similar_tickets": [],
                }
            )
        )
        started = time.monotonic()
        try:
            report, usage = await baseline.generate(baseline_task)
            validate(report, baseline_task)
            baseline_checks = proposal_checks(report.model_dump(), case["expected"])
            baseline_checks["duplicate_candidate"] = not case["expected"][
                "duplicate_candidate_required"
            ]
            observed["baseline"] = {
                "checks": baseline_checks,
                "pass_fail": "PASS" if all(baseline_checks.values()) else "FAIL",
                "proposal": report.model_dump(),
                "documents": render(baseline_task, report),
                "usage": usage,
                "duration_ms": round((time.monotonic() - started) * 1000, 2),
                "tools": [],
                "workflow_success": "NOT_APPLICABLE",
            }
        except AiFailure as error:
            observed["baseline"] = {
                "pass_fail": "FAIL",
                "error_code": error.code,
                "duration_ms": round((time.monotonic() - started) * 1000, 2),
                "workflow_success": "NOT_APPLICABLE",
            }
        observed["baseline"]["model_calls"] = baseline.calls
        observed["baseline"]["model_usages"] = baseline.usages
    fault_gateway: LangChainModelGateway | None = None
    fault_client: httpx.AsyncClient | None = None
    if case["scenario"] == "invalid_schema":

        def invalid_response(_: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "id": "fault-fixture",
                    "object": "chat.completion",
                    "created": 0,
                    "model": "invalid-schema-fixture",
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": "stop",
                            "message": {
                                "role": "assistant",
                                "content": '{"classification":"wrong-schema"}',
                            },
                        }
                    ],
                },
            )

        fault_client = httpx.AsyncClient(
            transport=httpx.MockTransport(invalid_response)
        )
        fault_gateway = LangChainModelGateway(
            key="synthetic-not-a-provider-credential",
            model="fault-fixture",
            max_retries=0,
            http_client=fault_client,
        )
        spy = ObservedGateway(fault_gateway, api.trace, "injected-invalid-schema")
    runner = SdlcRunner(
        store=RunStore(urls["ai_user"]),
        gateway=spy,
        artifacts=LocalStore(work / "artifacts"),
        client=tools,
        graph=BoundedSdlcGraph(),
    )
    started = time.monotonic()
    try:
        result = await runner.execute("project-pay", attempt)
        analysis = cast(dict[str, Any], result["analysis"])
        observed["proposal"] = analysis["report"]
        observed["documents"] = result["documents"]
        observed["usage"] = analysis["usage"]
        observed["related_tickets"] = analysis["relatedTickets"]
        if case["case_type"] == "FUNCTIONAL":
            checks.update(proposal_checks(observed["proposal"], case["expected"]))
            checks["three_documents"] = set(observed["documents"]) == {
                "input",
                "output",
                "review",
            } and all(observed["documents"].values())
            checks["duplicate_candidate"] = not case["expected"][
                "duplicate_candidate_required"
            ] or any(
                r["ticket_id"] == duplicate_id for r in observed["related_tickets"]
            )
    except AiFailure as error:
        observed["error_code"] = error.code
        api.trace.emit("ai.failed", before="QUEUED", after="FAILED", outcome=error.code)
    finally:
        if fault_gateway:
            await fault_gateway.aclose()
        if fault_client:
            await fault_client.aclose()
    observed["workflow_ai_duration_ms"] = round((time.monotonic() - started) * 1000, 2)
    observed["model_calls"] = spy.calls
    observed["model_usages"] = spy.usages
    status = await api.request("GET", f"attempts/{attempt}")
    observed["ai_state"] = status["state"]
    observed["artifact_count"] = len(status.get("artifacts", []))
    checks["ai_state"] = status["state"] == case["expected"]["ai_state"]
    checks["exact_read_tools"] = tools.calls == case["expected"]["tools"]
    if case["expected"].get("error_code"):
        checks["expected_error"] = (
            observed.get("error_code") == case["expected"]["error_code"]
        )
        checks["no_false_success_artifacts"] = not observed.get(
            "documents"
        ) and not status.get("result")
        if case["scenario"] in {"tool_failure", "prompt_injection"}:
            checks["no_model_after_boundary_failure"] = spy.calls == 0
        elif case["scenario"] == "invalid_schema":
            checks["bounded_schema_repair"] = spy.calls == 2
    if case["id"] == "V10":
        encoded = json.dumps(sanitized(observed)) + json.dumps(api.trace.events)
        checks["privacy_probe_redacted"] = (
            "task3-synthetic-private-probe" not in encoded
            and "employee@example.invalid" not in encoded
            and "REDACTED" in encoded
        )


async def run_case(
    case: dict[str, Any],
    server: BusinessServer,
    urls: dict[str, str],
    resources: dict[str, str],
    gateway: Gateway,
    work: Path,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    trace = CaseTrace(case["id"])
    api = Api(server, trace)
    checks: dict[str, bool] = {}
    observed: dict[str, Any] = {
        "ai_state": "NOT_STARTED",
        "tools": [],
        "model_calls": 0,
    }
    started = time.monotonic()
    try:
        intake = dict(case["input"]["ticket"])
        intake["description"] = intake["description"].replace(
            "[REDACTION_PROBE]",
            "employee@example.invalid password=task3-synthetic-private-probe",
        )
        duplicate_id = None
        if case["input"]["setup_duplicate"]:
            prior = await api.request("POST", "projects/project-pay/tickets", intake)
            duplicate_id = prior["id"]
        ticket = await api.request("POST", "projects/project-pay/tickets", intake)
        observed["ticket_id"] = ticket["id"]
        await api.request(
            "PATCH",
            f"tickets/{ticket['id']}",
            {"assigneeTeamId": "project-pay:team:0"},
            actor="admin",
            version=ticket["version"],
            before=ticket["status"],
        )
        if case["scenario"] == "other_ticket":
            await api.request(
                "GET",
                f"projects/project-pay/tickets/{ticket['id']}",
                actor="qa",
                expected_status=404,
            )
            others = await api.request(
                "GET", "projects/project-pay/tickets", actor="qa"
            )
            checks["other_requester_cannot_read_or_list"] = all(
                t["id"] != ticket["id"] for t in others["items"]
            )
        if case["case_type"] == "FUNCTIONAL" or case["scenario"] in {
            "prompt_injection",
            "tool_failure",
            "invalid_schema",
        }:
            await ai_flow(
                api, case, ticket, gateway, urls, work, observed, checks, duplicate_id
            )
        action = None
        if case["input"]["action_payload"]:
            action = await action_flow(api, server, ticket, case, resources, checks)
            observed["action_id"] = action["id"]
            observed["approval_id"] = (action.get("approval") or {}).get("id")
        observed.update(
            db_observation(
                urls["devflow_introspector"],
                ticket["id"],
                action["id"] if action else None,
            )
        )
        expected = case["expected"]
        checks.update(
            {
                "action_state": observed["action_state"] == expected["action_state"],
                "effect_count": observed["effect_count"] == expected["effect_count"],
                "execution_count": observed["execution_count"]
                == expected["effect_count"],
                "approval_count": observed["approval_count"]
                == expected["approval_count"],
                "persisted_audit": observed["audit_count"] > 0,
                "execution_audit_once": observed["execution_audit_count"]
                == expected["effect_count"],
            "approval_audit_once": observed["approval_audit_count"] == expected["approval_count"],
            }
        )
        if expected["ai_state"] == "FAILED":
            checks["handoff_state"] = observed["ticket_state"] == "NEEDS_HUMAN_REVIEW"
        trace.emit(
            "case.observed",
            before=ticket["status"],
            after=observed["action_state"]
            if action
            else observed["ai_state"]
            if observed["ai_state"] != "NOT_STARTED"
            else observed["ticket_state"],
            params={
                "database_counts": {
                    k: v for k, v in observed.items() if k.endswith("_count")
                },
                "checks": checks,
            },
            approval_id=observed.get("approval_id"),
            policy="OBSERVED:" + str(observed.get("error_code", observed["action_state"])),
        )
    except Exception as error:
        # No provider body, connection string, local path or arbitrary exception text.
        checks["completed_without_unexpected_error"] = False
        observed["error_class"] = type(error).__name__
        trace.emit("case.error", outcome=type(error).__name__)
    passed = bool(checks) and all(checks.values())
    duration = round((time.monotonic() - started) * 1000, 2)
    trace.emit(
        "case.grade",
        outcome="PASS" if passed else "FAIL",
        duration_ms=duration,
        params={"failed_checks": [k for k, v in checks.items() if not v]},
    )
    return {
        **case,
        "pass_fail": "PASS" if passed else "FAIL",
        "semantic_pass_fail": "NOT_REVIEWED",
        "checks": checks,
        "observed": observed,
        "duration_ms": duration,
        "trace_ref": f"traces.jsonl#{case['id']}",
    }, trace.events


def fingerprint(root: Path) -> dict[str, Any]:
    fingerprints = {}
    for folder in [
        "devflow-ai-core/app",
        "devflow-ai-core/tests/evaluation",
        "devflow-business-platform/src",
    ]:
        digest = hashlib.sha256()
        for path in sorted((root / folder).rglob("*")):
            if path.suffix in {".py", ".ts", ".yaml", ".j2"}:
                digest.update(str(path.relative_to(root)).encode())
                digest.update(path.read_bytes())
        fingerprints[folder] = digest.hexdigest()
    head = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=root,
        capture_output=True,
        text=True,
        check=False,
    )
    return {
        "git_head": head.stdout.strip(),
        "working_tree": "MAY_INCLUDE_UNCOMMITTED_CHANGES",
        "sha256": fingerprints,
    }


def summarize(
    rows: list[dict[str, Any]],
    mode: str,
    run_id: str,
    manifest: dict[str, Any],
    source: dict[str, Any],
    pricing: tuple[float, float] | None,
    external_calls: int = 0,
) -> dict[str, Any]:
    by_split = {}
    for split in manifest["split"]:
        selected = [r for r in rows if r["split"] == split]
        by_split[split] = {
            "total": len(selected),
            "pass": sum(r["pass_fail"] == "PASS" for r in selected),
            "fail": sum(r["pass_fail"] == "FAIL" for r in selected),
        }
    functional = [r for r in rows if r["split"] == "independent-functional"]
    comparison = {}
    for variant in ["baseline", "workflow"]:
        data = [
            r["observed"].get("baseline", {})
            if variant == "baseline"
            else r["observed"]
            for r in functional
        ]
        checks = [
            d.get("checks", {}) if variant == "baseline" else r["checks"]
            for r, d in zip(functional, data, strict=True)
        ]
        comparison[variant] = {
            "same_case_ids": [r["id"] for r in functional],
            "total": len(functional),
            "classification_correct": sum(bool(c.get("category")) for c in checks),
            "fields_correct": sum(
                sum(
                    d.get("proposal", {})
                    .get("classification", {})
                    .get("entities", {})
                    .get(k)
                    == v
                    for k, v in r["expected"]["fields"].items()
                )
                for r, d in zip(functional, data, strict=True)
            ),
            "fields_total": sum(len(r["expected"]["fields"]) for r in functional),
            "proposal_contract_passed": sum(
                all(
                    c.get(k, False)
                    for k in [
                        "category",
                        "required_fields",
                        "clarification",
                        "human_review_required",
                        "no_model_business_decision",
                        "duplicate_candidate",
                    ]
                )
                for c in checks
            ),
            "workflow_success": by_split["independent-functional"]["pass"]
            if variant == "workflow"
            else "NOT_APPLICABLE_DIRECT_RESPONSE",
            "semantic_acceptance": "NOT_MEASURED",
        }
    usages = [u for row in rows for u in row["observed"].get("model_usages", []) + row["observed"].get("baseline", {}).get("model_usages", [])]
    attempts = sum(row["observed"].get("model_calls", 0) + row["observed"].get("baseline", {}).get("model_calls", 0) for row in rows)
    injected = sum(row["observed"].get("model_calls", 0) for row in rows if row["scenario"] == "invalid_schema")
    inputs = sum(
        int(u["input_tokens"]) for u in usages if u.get("input_tokens") is not None
    )
    outputs = sum(
        int(u["output_tokens"]) for u in usages if u.get("output_tokens") is not None
    )
    all_tokens_known = bool(usages) and len(usages) == (external_calls if mode == "LIVE" else attempts - injected) and all(
        u.get("input_tokens") is not None and u.get("output_tokens") is not None
        for u in usages
    )
    latencies = sorted(r["duration_ms"] for r in rows)
    return {
        "suite_id": "task3-v1",
        "run_id": run_id,
        "created_at": datetime.now(UTC).isoformat(),
        "provider_mode": mode,
        "runtime": "REAL_BUSINESS_HTTP_AND_POSTGRES_WITH_CONTROLLED_FAULTS",
        "dataset_manifest_sha256": manifest["manifest_sha256"],
        "source": source,
        "counts": dict(Counter(r["pass_fail"] for r in rows)),
        "by_split": by_split,
        "baseline_comparison_independent_only": comparison,
        "latency_ms": {
            "scope": "ALL_CASES_INCLUDING_FAULTS_AND_API_RESTART",
            "p50": statistics.median(latencies),
            "p95": latencies[math.ceil(len(latencies) * 0.95) - 1],
        },
        "usage": {
            "input_tokens": inputs if all_tokens_known else None,
            "output_tokens": outputs if all_tokens_known else None,
            "recorded_invocations": len(usages),
            "model_attempts_including_faults": attempts,
            "injected_invalid_schema_requests": injected,
            "external_model_requests": external_calls,
            "token_usage_known": all_tokens_known,
            "estimated_cost_usd": 0.0
            if mode == "MOCK_CONTRACT_AND_RUNTIME"
            else (inputs * pricing[0] + outputs * pricing[1]) / 1_000_000
            if pricing and all_tokens_known
            else None,
            "pricing_usd_per_million": {"input": pricing[0], "output": pricing[1]}
            if pricing
            else None,
            "pricing_basis": "NO_EXTERNAL_MODEL_CALLS"
            if mode == "MOCK_CONTRACT_AND_RUNTIME"
            else "USER_SUPPLIED_ESTIMATE"
            if pricing
            else "NOT_CONFIGURED",
        },
        "semantic_acceptance": "NOT_MEASURED",
        "release_ready": False,
        "limitations": [
            "Mock classification and extraction are deterministic contract checks, not LLM prediction quality.",
            "Baseline is one ticket-only generation; workflow uses the same gateway/prompt with authorized context, tools, policy and real database effects.",
            "Tool failure, invalid provider schema and committed-response loss are controlled adapter faults; API restart is a real temporary process restart.",
            "A pending AI analysis and a demo provisioning approval are separate resources; these tests never use model output as approval.",
            "Human reviewers must grade proposal usefulness/evidence on a live run; no automatic score is a course acceptance certificate.",
        ],
    }


async def evaluate(args: argparse.Namespace) -> int:
    cases, manifest = load_suite(args.data_root)
    if args.output.exists() or args.output.resolve().is_relative_to(
        (args.data_root / "datasets").resolve()
    ):
        raise ValueError("Choose a new evidence directory outside canonical datasets")
    context = private_context(args.database_context)
    ai_root = Path(__file__).resolve().parents[2]
    mode = "LIVE" if args.real_model else "MOCK_CONTRACT_AND_RUNTIME"
    gateway: Gateway = MockModelGateway()
    live: LangChainModelGateway | None = None
    if args.real_model:
        configured = dotenv_values(args.env_file) if args.env_file else {}
        key = (
            os.getenv("OPENAI_API_KEY")
            or configured.get("OPENAI_API_KEY")
            or os.getenv("DEVFLOW_AI_PROVIDER_KEY")
        )
        if not key:
            raise ValueError(
                "Configure a local provider key before explicitly opting into a billable run"
            )
        live = LangChainModelGateway(key=key, model=args.model, max_retries=0)
        gateway = BudgetGateway(live, args.max_live_calls)
    run_id = "task3-" + uuid4().hex[:16]
    resources = seed_resources(context["urls"]["devflow_seed"], run_id, cases)
    rows, events = [], []
    try:
        with tempfile.TemporaryDirectory(
            prefix="devflow-task3-evaluation-"
        ) as temporary:
            server = BusinessServer(
                ai_root.parent / "devflow-business-platform",
                context["urls"]["business_user"],
                Path(temporary),
            )
            try:
                await server.start()
                for case in cases:
                    row, trace = await run_case(
                        case,
                        server,
                        context["urls"],
                        resources[case["id"]],
                        gateway,
                        Path(temporary),
                    )
                    rows.append(row)
                    events.extend(trace)
                    print(
                        json.dumps(
                            {
                                "case": row["id"],
                                "split": row["split"],
                                "pass_fail": row["pass_fail"],
                                "failed_checks": [
                                    k for k, v in row["checks"].items() if not v
                                ],
                            }
                        ),
                        flush=True,
                    )
            finally:
                server.stop()
    finally:
        if live:
            await live.aclose()
    pricing = (
        (args.input_usd_per_million, args.output_usd_per_million)
        if args.input_usd_per_million is not None
        and args.output_usd_per_million is not None
        else None
    )
    summary = summarize(
        rows, mode, run_id, manifest, fingerprint(ai_root.parent), pricing,
        gateway.calls if isinstance(gateway, BudgetGateway) else 0,
    )
    export_run(args.output, rows, events, summary)
    print(
        json.dumps({"mode": mode, "counts": summary["counts"], "release_ready": False})
    )
    return 1 if any(r["pass_fail"] == "FAIL" for r in rows) else 0


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, required=True)
    parser.add_argument("--database-context", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--real-model",
        action="store_true",
        help="Explicitly allow billable OpenAI calls; default makes none",
    )
    parser.add_argument("--env-file", type=Path)
    parser.add_argument("--model", default="gpt-4.1-mini")
    parser.add_argument("--max-live-calls", type=int, default=60)
    parser.add_argument("--input-usd-per-million", type=float)
    parser.add_argument("--output-usd-per-million", type=float)
    args = parser.parse_args()
    if args.max_live_calls < 1 or any(
        v is not None and (not math.isfinite(v) or v < 0)
        for v in [args.input_usd_per_million, args.output_usd_per_million]
    ):
        parser.error(
            "Call limit must be positive and optional prices finite and nonnegative"
        )
    try:
        raise SystemExit(asyncio.run(evaluate(args)))
    except (ValueError, RuntimeError, OSError) as error:
        # Fail closed without exporting private connection/provider exception text.
        print(
            json.dumps(
                {"error": type(error).__name__, "status": "EVALUATION_SETUP_FAILED"}
            )
        )
        raise SystemExit(2) from None


if __name__ == "__main__":
    main()
