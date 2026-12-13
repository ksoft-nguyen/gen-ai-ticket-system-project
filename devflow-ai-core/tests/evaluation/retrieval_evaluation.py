"""Evaluate tiny synthetic retrieval fixtures or verify a pinned external dataset."""

import argparse
import asyncio
import json
from dataclasses import asdict
from pathlib import Path

from app.evaluation import (
    DatasetPin,
    EvaluationCase,
    EvaluationSuite,
    PrecisionAtK,
    QueryHitRateAtK,
    RecallAtK,
    load_pinned_jsonl,
)
from app.retrieval import RetrievalQuery, demo_retriever
from app.shared import ActorScope


async def evaluate_demo() -> dict[str, object]:
    scope = ActorScope(
        "tenant-demo",
        "project-demo",
        "local-actor",
        "synthetic-scope",
        frozenset({"knowledge.read"}),
        frozenset({"demo-policy"}),
    )
    retriever = demo_retriever(scope)
    cases = []
    for number, query in enumerate(("human review", "authorized evidence", "bounded analysis")):
        hits = await retriever.retrieve(RetrievalQuery(query, scope.scope_id), scope)
        await retriever.validate_references(tuple(hit.evidence for hit in hits), scope)
        cases.append(
            EvaluationCase(
                f"tiny-demo-{number}",
                frozenset({"demo-policy"}),
                tuple(hit.source_id for hit in hits),
                citations_valid=True,
            )
        )
    report = EvaluationSuite(
        "b0-tiny-bm25-fixtures-v1",
        (RecallAtK(3), RecallAtK(5), QueryHitRateAtK(5), PrecisionAtK(5)),
    ).run(tuple(cases))
    return {**asdict(report), "strategy": "okapi-bm25", "canonical_golden_evaluated": False}


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset-root", type=Path)
    parser.add_argument("--dataset-path")
    parser.add_argument("--sha256")
    parser.add_argument("--expected-rows", type=int)
    parser.add_argument("--dataset-id")
    parser.add_argument("--data-release")
    arguments = parser.parse_args(argv)
    provided = [
        arguments.dataset_root,
        arguments.dataset_path,
        arguments.sha256,
        arguments.expected_rows,
        arguments.dataset_id,
        arguments.data_release,
    ]
    if any(item is not None for item in provided):
        if any(item is None for item in provided):
            parser.error(
                "external dataset verification requires all six --dataset/--data/--sha options"
            )
        pin = DatasetPin(
            arguments.dataset_id,
            arguments.data_release,
            arguments.dataset_path,
            arguments.sha256,
            arguments.expected_rows,
        )
        dataset = load_pinned_jsonl(arguments.dataset_root, pin)
        print(
            json.dumps(
                {
                    "status": "verified_not_evaluated",
                    "dataset_id": pin.dataset_id,
                    "data_release": pin.data_release,
                    "sha256": pin.sha256,
                    "record_count": len(dataset.records),
                },
                sort_keys=True,
            )
        )
        return
    print(json.dumps(asyncio.run(evaluate_demo()), sort_keys=True))


if __name__ == "__main__":
    main()
