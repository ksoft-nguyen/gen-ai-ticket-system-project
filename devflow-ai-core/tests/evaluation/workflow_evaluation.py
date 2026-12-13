"""Pinned baseline/improved evaluation; local reference scores are not runtime release evidence."""

import argparse
import asyncio
import hashlib
import json
import re
import statistics
import time
from collections import Counter
from pathlib import Path
from typing import Any, cast

from app.config.settings import MvpSettings
from app.schemas.workflow_schemas import AiFailure, Evidence, Task
from app.sdlc.model_gateway import LangChainModelGateway, MockModelGateway
from app.sdlc.workflow_artifacts import render
from app.sdlc.workflow_validation import screen, validate


def load_cases(root: Path) -> tuple[list[dict[str, Any]], str]:
    folder = (root / "datasets/golden/mvp-ai-v1").resolve(strict=True)
    manifest = json.loads((folder / "manifest.json").read_text())
    for name, digest in manifest["files"].items():
        path = (folder / name).resolve(strict=True)
        if (
            not path.is_relative_to(folder)
            or hashlib.sha256(path.read_bytes()).hexdigest() != digest
        ):
            raise ValueError("Canonical evaluation pin mismatch")
    cases = [json.loads(line) for line in (folder / "cases.jsonl").read_text().splitlines()]
    if (
        len({c["id"] for c in cases}) != 40
        or Counter(c["split"] for c in cases) != manifest["split"]
    ):
        raise ValueError("Expected the frozen 10/20/5/5 split")
    tuning = {c.get("ticket_id") for c in cases if c["split"] == "tuning"}
    functional = {c.get("ticket_id") for c in cases if c["split"] == "independent-functional"}
    if not tuning.isdisjoint(functional):
        raise ValueError("Tuning inputs must not overlap independent functional inputs")
    return cases, hashlib.sha256((folder / "manifest.json").read_bytes()).hexdigest()


class ReferenceCorpus:
    """Approved canonical fixture only; deliberately separate from PostgreSQL/hybrid metrics."""

    def __init__(self, root: Path):
        folder = root / "datasets/synthetic/v12-wireframe"
        manifest = json.loads((folder / "manifest.json").read_text())
        for filename, key in [("workspace.json", "sha256"), ("articles.json", "articles_sha256")]:
            if hashlib.sha256((folder / filename).read_bytes()).hexdigest() != manifest[key]:
                raise ValueError("Canonical knowledge pin mismatch")
        self.documents: list[dict[str, Any]] = json.loads((folder / "workspace.json").read_text())[
            "knowledge"
        ]
        self.articles: dict[str, str] = json.loads((folder / "articles.json").read_text())
        self.pin = hashlib.sha256((folder / "manifest.json").read_bytes()).hexdigest()

    def retrieve(self, project: str, query: str) -> list[Evidence]:
        words = set(re.findall(r"\w{3,}", query.lower()))
        candidates = []
        for document in self.documents:
            if "project-" + document["project"].lower() != project:
                continue
            title = document["title"].lower()
            body = self.articles[document["id"]]
            score = sum(3 * (w in title) + (w in body.lower()) for w in words)
            if score:
                candidates.append((score, document["id"], document, body))
        candidates.sort(key=lambda hit: (-hit[0], hit[1]))
        return [
            Evidence(
                evidence_id=identity,
                source_id=identity,
                source_version="2",
                title=document["title"],
                excerpt=body[:4000],
                content_hash="sha256:" + hashlib.sha256(body.encode()).hexdigest(),
                classification="SYNTHETIC",
                kind="knowledge",
            )
            for _, identity, document, body in candidates[:5]
        ]

    def recall(self, root: Path) -> dict[str, object]:
        queries = json.loads(
            (root / "datasets/golden/mvp-ai-v1/retrieval-queries.json").read_text()
        )
        results = []
        for query in queries:
            hits = self.retrieve(query["project_id"], query["query"])
            relevant = set(query["expected_source_refs"])
            selected = [e.source_id for e in hits]
            results.append(
                {"id": query["id"], "hit": bool(relevant.intersection(selected)), "top5": selected}
            )
        return {
            "mode": "OFFLINE_LEXICAL_REFERENCE",
            "runtimeHybridRecall": "NOT_MEASURED",
            "hits": sum(bool(r["hit"]) for r in results),
            "queries": len(results),
            "cases": results,
        }


def task_for(case: dict[str, Any]) -> Task:
    ticket = dict(case["input"])
    ticket["id"] = case["ticket_id"]
    excerpt = "\n".join(str(v) for v in ticket.values())
    return Task(
        tenant_id="demo-tenant",
        project_id=str(case["project_id"]),
        attempt_id="eval:" + str(case["id"]),
        input_hash="sha256:" + hashlib.sha256(excerpt.encode()).hexdigest(),
        operation="investigate",
        correlation_id="eval:" + str(case["id"]),
        scope_ref="offline-evaluation-only",
        ticket=ticket,
        evidence=[
            Evidence(
                evidence_id="ticket:" + str(case["ticket_id"]),
                source_id=str(case["ticket_id"]),
                source_version="1",
                title=str(ticket["title"]),
                excerpt=excerpt[:4000],
                content_hash="sha256:" + hashlib.sha256(excerpt.encode()).hexdigest(),
                classification="SYNTHETIC",
                kind="ticket",
            )
        ],
        similar_tickets=[],
        policy={"locale": "en-US"},
        feedback=str(case.get("review_feedback", "")),
        previous_analysis=None,
        capabilities=["summarize", "classify", "hypothesize", "plan", "render_markdown"],
        deadline_at="2099-01-01T00:00:00Z",
        attempt_number=2 if case.get("review_feedback") else 1,
        template_version_id="eval-template@1",
        step_id="eval-step",
    )


async def evaluate(root: Path, *, real: bool = False) -> dict[str, object]:
    cases, pin = load_cases(root)
    corpus = ReferenceCorpus(root)
    cfg = MvpSettings()
    if real and not cfg.provider_key:
        raise ValueError("Explicit real-model evaluation requires a configured key")
    gateway = (
        LangChainModelGateway(
            key=cfg.provider_key.get_secret_value(),
            model=cfg.model,
            base_url=cfg.provider_url,
            timeout=cfg.provider_timeout_seconds,
            max_retries=cfg.provider_max_retries,
        )
        if real and cfg.provider_key
        else MockModelGateway()
    )
    try:
        runs: dict[str, list[dict[str, Any]]] = {}
        for variant in ["baseline", "improved"]:
            results = []
            for case in cases:
                if case.get("requires_backend_e2e") or "scenario" in case:
                    results.append(
                        {
                            "id": case["id"],
                            "split": case["split"],
                            "status": "NOT_MEASURED",
                            "reason": "Requires security/recovery or backend integration evidence.",
                        }
                    )
                    continue
                task = task_for(case)
                if variant == "improved" and not case.get("no_approved_source"):
                    hits = corpus.retrieve(
                        task.project_id,
                        str(task.ticket["title"]) + " " + str(task.ticket["description"]),
                    )
                    task = task.model_copy(update={"evidence": task.evidence + hits})
                started = time.monotonic()
                try:
                    clean = screen(task)
                    report, usage = await gateway.generate(clean)
                    validate(report, clean)
                    docs = render(clean, report)
                    fields = report.classification.entities.model_dump()
                    expected = dict(case["required_fields"])
                    category = report.classification.category == case["expected_category"]
                    field_count = sum(fields.get(k) == v for k, v in expected.items())
                    results.append(
                        {
                            "id": case["id"],
                            "split": case["split"],
                            "status": "CONTRACT_PASS"
                            if category and field_count == len(expected) and all(docs.values())
                            else "CONTRACT_FAIL",
                            "category_correct": category,
                            "fields_correct": field_count,
                            "fields_total": len(expected),
                            "documents_complete": len(docs) == 3 and all(docs.values()),
                            "human_review_required": report.requires_human_review,
                            "latency_ms": round((time.monotonic() - started) * 1000),
                            "usage": usage,
                        }
                    )
                except AiFailure as error:
                    results.append(
                        {
                            "id": case["id"],
                            "split": case["split"],
                            "status": "CONTRACT_FAIL",
                            "error": error.code,
                        }
                    )
            runs[variant] = results
        comparison = {}
        for variant, results in runs.items():
            measured = [r for r in results if r["status"] != "NOT_MEASURED"]
            functional = [r for r in measured if r["split"] == "independent-functional"]
            latencies = sorted(float(r["latency_ms"]) for r in measured if "latency_ms" in r)
            comparison[variant] = {
                "observedCounts": dict(Counter(str(r["status"]) for r in results)),
                "independentFunctional": {
                    "contractPassed": sum(r["status"] == "CONTRACT_PASS" for r in functional),
                    "semanticAcceptance": "NOT_MEASURED",
                    "measured": len(functional),
                    "total": 20,
                },
                "classification": {
                    "correct": sum(bool(r.get("category_correct")) for r in functional),
                    "measured": len(functional),
                },
                "latencyMs": {
                    "p50": statistics.median(latencies) if latencies else None,
                    "p95": latencies[min(len(latencies) - 1, int(0.95 * len(latencies)))]
                    if latencies
                    else None,
                },
                "inputTokens": sum(
                    cast(int, r.get("usage", {}).get("input_tokens") or 0) for r in measured
                ),
                "outputTokens": sum(
                    cast(int, r.get("usage", {}).get("output_tokens") or 0) for r in measured
                ),
                "costUsd": None,
            }
        return {
            "datasetVersion": "mvp-ai-v1",
            "manifestSha256": pin,
            "knowledgeManifestSha256": corpus.pin,
            "providerMode": "real" if real else "MOCK_CONTRACT_SMOKE",
            "releaseReady": False,
            "semanticReview": "NOT_MEASURED",
            "relatedTicketRecall": "NOT_MEASURED",
            "retrievalRecall": corpus.recall(root),
            "baselineComparison": comparison,
            "methodology": (
                "Same pinned inputs/provider/prompt; baseline ticket-only, improved "
                "approved fixture "
                "lexical top5. One model pass each. Local timings exclude broker/database/S3; "
                "runtime hybrid and human semantic reviews remain required."
            ),
            "observedCounts": comparison["improved"]["observedCounts"],
            "cases": runs,
        }
    finally:
        if isinstance(gateway, LangChainModelGateway):
            await gateway.aclose()


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--real-model",
        action="store_true",
        help="Opt in to billable provider requests on the pinned synthetic set.",
    )
    args = parser.parse_args(argv)
    report = asyncio.run(evaluate(args.data_root, real=args.real_model))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n")
    print(
        json.dumps(
            {
                "mode": report["providerMode"],
                "counts": report["observedCounts"],
                "releaseReady": False,
            }
        )
    )
    if not args.real_model and any(
        case["status"] == "CONTRACT_FAIL"
        for cases in cast(dict[str, list[dict[str, Any]]], report["cases"]).values()
        for case in cases
    ):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
