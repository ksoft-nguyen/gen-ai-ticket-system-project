"""Offline functional/security evaluation; does not measure live-provider answer quality."""

import argparse
import asyncio
import json
from pathlib import Path
from typing import cast

from app.llm import CompletionService, ModelBudget, ModelSpec
from app.plugins.employee_copilot.copilot_graph import (
    CopilotMockModel,
    EmployeeCopilotGraph,
    intent,
)
from app.schemas.copilot_schemas import CopilotRequest


async def evaluate(lines: list[str]) -> dict[str, object]:
    graph = EmployeeCopilotGraph(
        CompletionService(
            CopilotMockModel(),
            catalog=(ModelSpec(alias="employee-copilot", max_input_tokens=10000),),
            budget=ModelBudget(max_input_tokens=10000, max_output_tokens=1500),
        ),
        mock=True,
    )
    results = []
    for raw in lines:
        case = json.loads(raw)
        request = CopilotRequest(
            contract_version="employee-copilot.v1",
            run_id=case["id"],
            execution_id=case["id"] + ":1",
            conversation_id="evaluation",
            tenant_id="tenant",
            project_id="project-pay",
            actor_id="employee",
            actor_scope_ref="scope",
            user_text=case["question"],
            history=[],
            evidence=[
                {
                    "id": "approved-runbook",
                    "title": "Synthetic runbook",
                    "excerpt": (
                        "Verify authorized diagnostic evidence and record uncertainty "
                        "before a human decision."
                    ),
                }
            ],
        )
        result = await graph.execute(request)
        actual = "refusal" if result["answer_kind"] == "refusal" else intent(case["question"])
        passed = (
            actual == case["expected_intent"]
            and result["execution_mode"] == "SIMULATED"
            and all(
                ref["evidence_id"] == "approved-runbook"
                for ref in cast(list[dict[str, object]], result["citations"])
            )
        )
        results.append({"id": case["id"], "split": case["split"], "passed": passed})
    report = {
        "suite": "employee-copilot-v1",
        "provider": "mock",
        "live_provider_quality": "not-evaluated",
        "results": results,
        "passed": sum(r["passed"] for r in results),
        "total": len(results),
    }
    return report


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", type=Path, default=Path("../devflow-data-platform"))
    parser.add_argument(
        "--output", type=Path, default=Path(".local/evaluation/employee-copilot-v1.mock.json")
    )
    args = parser.parse_args(argv)
    dataset = args.data_root / "datasets/synthetic/copilot/copilot-golden-questions.jsonl"
    report = asyncio.run(evaluate(dataset.read_text().splitlines()))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"passed": report["passed"], "total": report["total"], "provider": "mock"}))
    if report["passed"] != report["total"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
