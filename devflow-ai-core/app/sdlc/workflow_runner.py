import asyncio
import json
import time
from collections.abc import Awaitable, Callable
from datetime import datetime

from app.schemas.workflow_schemas import AiFailure, Analysis, StepResult, Task
from app.sdlc.workflow_artifacts import render
from app.sdlc.workflow_contracts import (
    ArtifactStore,
    ExecutionGraph,
    Gateway,
    Retriever,
    RunRepository,
    State,
    ToolClient,
)
from app.sdlc.workflow_validation import (
    repair_exact_observation_quotes,
    sanitize_report,
    screen,
    validate,
)


class SdlcRunner:
    def __init__(
        self,
        *,
        store: RunRepository,
        gateway: Gateway,
        artifacts: ArtifactStore,
        client: ToolClient,
        retriever: Retriever | None = None,
        graph: ExecutionGraph,
        close_callbacks: tuple[Callable[[], Awaitable[None]], ...] = (),
    ):
        self.graph = graph
        self.close_callbacks = close_callbacks
        self.store, self.gateway, self.artifacts, self.client, self.retriever = (
            store,
            gateway,
            artifacts,
            client,
            retriever,
        )

    async def aclose(self) -> None:
        callbacks, self.close_callbacks = self.close_callbacks, ()
        for close in reversed(callbacks):
            await close()

    async def execute(self, project: str, attempt: str) -> dict[str, object]:
        task = await self.client.context(project, attempt)
        prior = await self.store.get(attempt)
        if not task.execution_allowed and not (prior and prior.get("result")):
            raise AiFailure("REVIEW_VERSION_CONFLICT")
        claim = await self.store.claim(
            attempt, task.tenant_id, project, task.input_hash
        )
        saved = await self.store.get(attempt)
        if claim is None:
            if not saved or not saved["result"]:
                raise AiFailure("ATTEMPT_BUSY", retryable=True)
            await self.client.submit(task, saved["result"])
            await self.store.submitted(attempt)
            return dict(saved["result"])
        started = time.monotonic()

        async def check() -> None:
            if await self.store.is_cancelled(attempt):
                raise AiFailure("CANCELLED")

        async def prepare(state: State) -> dict[str, object]:
            await check()
            clean = screen(state["task"])
            if saved and (saved.get("checkpoint") or {}).get("context"):
                # Reuse the exact screened retrieval inputs after a crash; the current
                # Node context is still used to reauthorize publication below.
                restored = Task.model_validate(
                    {
                        **saved["checkpoint"]["context"],
                        "scope_ref": clean.scope_ref,
                    }
                )
                if restored.input_hash != clean.input_hash:
                    raise AiFailure("ATTEMPT_SCOPE_CONFLICT")
                return {"task": restored, "mode": saved["checkpoint"]["retrieval_mode"]}
            for name in [
                "get_ticket_context",
                "get_policy",
                "get_asset_or_access_status",
                "search_similar_tickets",
            ]:
                await self.client.tool(name, clean, str(clean.ticket.get("title", "")))
            mode = "authorized-pinned-context"
            if self.retriever and "retrieve" in clean.capabilities:
                hits, mode = await self.retriever.retrieve(
                    clean,
                    str(clean.ticket.get("title", ""))
                    + " "
                    + str(clean.ticket.get("description", "")),
                )
                clean = clean.model_copy(
                    update={
                        "evidence": [e for e in clean.evidence if e.kind != "knowledge"]
                        + hits
                    }
                )
            if "retrieve" not in clean.capabilities:
                clean = clean.model_copy(
                    update={
                        "evidence": [e for e in clean.evidence if e.kind != "knowledge"]
                    }
                )
            clean = clean.model_copy(
                update={
                    "similar_tickets": await self.retriever.related(clean)
                    if self.retriever
                    else clean.similar_tickets[:5]
                }
            )
            if "similar" not in clean.capabilities:
                clean = clean.model_copy(update={"similar_tickets": []})
            return {"task": clean, "mode": mode}

        async def generate(state: State) -> dict[str, object]:
            await check()
            if saved and saved["checkpoint"]:
                report = Analysis.model_validate(saved["checkpoint"]["report"])
                validate(report, state["task"])
                return {
                    "report": report,
                    "usage": {**saved["checkpoint"]["usage"], "resumed": True},
                }
            repair = ""
            for retry in range(3):
                try:
                    report, usage = await self.gateway.generate(
                        state["task"], repair=repair
                    )
                    report = sanitize_report(report)
                    await self.store.invocation(attempt, usage)
                    try:
                        validate(report, state["task"])
                    except AiFailure as error:
                        if (
                            error.code != "LLM_OUTPUT_INVALID"
                            or not error.detail.startswith("For each observation,")
                            or not repair_exact_observation_quotes(
                                report, state["task"]
                            )
                        ):
                            raise
                        validate(report, state["task"])
                    await self.store.save_checkpoint(
                        attempt,
                        claim,
                        report,
                        usage,
                        state["task"],
                        state["mode"],
                    )
                    return {"report": report, "usage": usage}
                except AiFailure as error:
                    if error.code != "LLM_OUTPUT_INVALID" or retry == 2:
                        raise
                    repair = (
                        "The previous response failed evidence/schema validation. Return a"
                        " complete replacement report, not a patch. Preserve every schema"
                        " field. Use exact supplied evidence IDs and contiguous verbatim"
                        " quotes. Copy entity values exactly from ticket/attachment text"
                        " or use null. Do not add ticket IDs, versions, URLs, causes, or"
                        " facts unless they occur in supplied evidence. Keep all checks"
                        " read-only and explicitly mark uncertainty. Validation issue: "
                        + (
                            error.detail
                            or "The response did not satisfy the report contract."
                        )
                    )
            raise AiFailure("LLM_OUTPUT_INVALID")

        async def publish(state: State) -> dict[str, object]:
            await check()
            report = state["report"]
            if report is None:
                raise AiFailure("LLM_OUTPUT_INVALID")
            # Reauthorize fresh evidence immediately before publishing; scope text is not authority.
            fresh = await self.client.context(project, attempt)
            allowed = {(e.evidence_id, e.content_hash) for e in fresh.evidence}
            candidate_ids = {c["ticket_id"] for c in fresh.similar_tickets}
            if any(
                (e.evidence_id, e.content_hash) not in allowed
                for e in state["task"].evidence
            ) or any(
                c["ticket_id"] not in candidate_ids
                for c in state["task"].similar_tickets
            ):
                raise AiFailure("SOURCE_REVOKED")
            documents = render(state["task"], report)
            manifest = await self.artifacts.publish(state["task"], documents)
            return {"documents": documents, "manifest": manifest}

        try:
            deadline = min(
                300,
                max(
                    0,
                    datetime.fromisoformat(
                        task.deadline_at.replace("Z", "+00:00")
                    ).timestamp()
                    - time.time(),
                ),
            )
            async with asyncio.timeout(deadline):
                state = await self.graph.execute(
                    {
                        "task": task,
                        "report": None,
                        "usage": {},
                        "mode": "none",
                        "documents": {},
                        "manifest": {},
                    },
                    [
                        ("screen-and-retrieve", prepare),
                        ("analyze-and-validate", generate),
                        ("render-and-persist", publish),
                    ],
                )
                report = state["report"]
                if report is None:
                    raise AiFailure("LLM_OUTPUT_INVALID")
                result: dict[str, object] = {
                    "contractVersion": "step-result.v2",
                    "operation": task.operation,
                    "inputHash": task.input_hash,
                    "executionMode": "SIMULATED"
                    if state["usage"].get("provider") == "mock"
                    else "LIVE",
                    "documents": {
                        "input": state["documents"]["Input.md"],
                        "output": state["documents"]["Output.md"],
                        "review": state["documents"]["Review-Package.md"],
                    },
                    "citations": [
                        {"chunkId": e.evidence_id}
                        for e in state["task"].evidence
                        if e.kind == "knowledge"
                    ],
                    "analysis": {
                        "contractVersion": "sdlc-analysis.v1",
                        "report": report.model_dump(),
                        "relatedTickets": state["task"].similar_tickets,
                        "manifest": state["manifest"],
                        "provenance": {
                            "promptVersion": "sdlc-evidence-v1",
                            "retrievalMode": state["mode"],
                            "datasetVersion": "mvp-ai-v1",
                        },
                        "usage": {
                            **state["usage"],
                            "durationMs": round((time.monotonic() - started) * 1000),
                        },
                        "businessDecision": None,
                    },
                }
                result = StepResult.model_validate(result).model_dump()
                await self.store.finish(attempt, claim, result, state["manifest"])
                await self.client.submit(task, result)
                await self.store.submitted(attempt)
                print(
                    json.dumps(
                        {
                            "service": "ai-worker",
                            "span": "ai.step.completed",
                            "correlation_id": task.correlation_id,
                            "step_attempt_id": attempt,
                            "duration_ms": round((time.monotonic() - started) * 1000),
                        }
                    ),
                    flush=True,
                )
                return result
        except TimeoutError:
            await self.store.fail(attempt, claim, "DEADLINE_EXCEEDED")
            await self.client.failed(task, "DEADLINE_EXCEEDED")
            raise AiFailure("DEADLINE_EXCEEDED") from None
        except AiFailure as error:
            await self.store.fail(attempt, claim, error.code)
            if not error.retryable:
                await self.client.failed(task, error.code)
            raise
        except Exception:
            # Preserve the checkpoint and release the lease for bounded broker redelivery.
            await self.store.fail(attempt, claim, "DEPENDENCY_FAILURE")
            raise AiFailure("DEPENDENCY_FAILURE", retryable=True) from None
