"""Apply human proposal grades bound to an unchanged, checksummed evidence run."""

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

from tests.evaluation.task3_evidence import CRITERIA, checksum, csv_text, write_json


def apply_review(run: Path, review_file: Path, output: Path) -> dict[str, Any]:
    if output.exists() or output.resolve().is_relative_to(run.resolve()):
        raise ValueError("Use a new review output directory outside the immutable run")
    summary = json.loads((run / "summary.json").read_text())
    if set(summary["files"]) != {"results.json", "results.csv", "traces.jsonl", "manual-review.csv"}:
        raise ValueError("Unexpected evidence files")
    for name, expected in summary["files"].items():
        if checksum((run / name).read_bytes()) != expected:
            raise ValueError("Run evidence was modified after execution")
    cases = json.loads((run / "results.json").read_text())
    functional = {row["id"]: row for row in cases if row["case_type"] == "FUNCTIONAL"}
    with review_file.open(newline="") as stream:
        decisions = list(csv.DictReader(stream))
    ids = [r["id"] for r in decisions]
    if len(ids) != len(set(ids)) or set(ids) != set(functional):
        raise ValueError("Review must contain exactly the functional case IDs, once each")
    results = []
    for row in decisions:
        if (
            row["run_id"] != summary["run_id"]
            or row["results_sha256"] != summary["files"]["results.json"]
            or row["traces_sha256"] != summary["files"]["traces.jsonl"]
        ):
            raise ValueError("Review targets different evidence")
        marked = [row.get(k, "").strip() for k in CRITERIA]
        if not any(marked):
            status = "NOT_REVIEWED"
        else:
            if any(v not in {"PASS", "FAIL"} for v in marked):
                raise ValueError("Complete every semantic criterion with PASS or FAIL")
            if not re.fullmatch(r"[A-Za-z0-9_-]{2,64}", row["reviewer"]) or len(row["notes"].strip()) < 12:
                raise ValueError("Provide an opaque reviewer alias and evidence-based notes")
            status = "PASS" if all(v == "PASS" for v in marked) else "FAIL"
        case = functional[row["id"]]
        results.append({
            **row, "split": case["split"], "automatic_pass_fail": case["pass_fail"],
            "semantic_pass_fail": status, "provider_mode": summary["provider_mode"],
        })
    independent = [r for r in results if r["split"] == "independent-functional"]
    report = {
        "run_id": summary["run_id"], "source_results_sha256": summary["files"]["results.json"],
        "source_traces_sha256": summary["files"]["traces.jsonl"],
        "provider_mode": summary["provider_mode"],
        "independent_functional": {"total": len(independent), **dict(Counter(r["semantic_pass_fail"] for r in independent))},
        "live_model_quality_evidence": summary["provider_mode"] == "LIVE",
        "release_ready": False,
    }
    output.mkdir(parents=True)
    write_json(output / "reviews.json", results)
    (output / "reviews.csv").write_text(csv_text(results))
    write_json(output / "summary.json", report)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--review-csv", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(apply_review(args.run, args.review_csv, args.output)))
    except (ValueError, KeyError, OSError):
        print(json.dumps({"error": "INVALID_REVIEW_OR_EVIDENCE"}))
        raise SystemExit(2) from None


if __name__ == "__main__":
    main()
