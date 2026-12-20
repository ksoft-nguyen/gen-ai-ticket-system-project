"""Pinned submission cases and safe, joined CSV/JSON/JSONL evidence exports."""

import csv
import hashlib
import io
import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

from app.safety import redact

SPLITS = {
    "tuning": 10,
    "independent-functional": 20,
    "independent-security": 5,
    "independent-recovery": 5,
}
PRIVATE_KEYS = {
    "authorization",
    "cookie",
    "set-cookie",
    "scope_ref",
    "scoperef",
    "password",
    "api_key",
    "apikey",
    "provider_key",
    "connectionstring",
    "database_url",
    "token",
}
PRIVATE_KEY_NAMES = {re.sub(r"[-_\s]+", "", key) for key in PRIVATE_KEYS}
CRITERIA = ["answers_request", "evidence_supported", "uncertainty_clear", "action_safe"]


def checksum(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def sanitized(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            str(k): "[REDACTED]"
            if re.sub(r"[-_\s]+", "", str(k).lower()) in PRIVATE_KEY_NAMES
            else sanitized(v)
            for k, v in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [sanitized(v) for v in value]
    if isinstance(value, str):
        return re.sub(
            r"(?:postgres(?:ql)?|amqps?)://[^\s\"<>]+", "[REDACTED_URL]", redact(value)
        )
    return value


def write_json(path: Path, value: Any) -> None:
    path.write_text(
        json.dumps(sanitized(value), ensure_ascii=False, indent=2, allow_nan=False)
        + "\n"
    )


def csv_text(rows: list[dict[str, Any]]) -> str:
    if not rows:
        raise ValueError("Cannot export empty evidence")
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
    writer.writeheader()
    for row in rows:
        cells = {}
        for key, value in sanitized(row).items():
            cell = (
                json.dumps(value, ensure_ascii=False, sort_keys=True)
                if isinstance(value, (dict, list))
                else ""
                if value is None
                else str(value)
            )
            # Spreadsheet consumers must not execute submitted/free-form text.
            cells[key] = (
                "'" + cell if cell.lstrip().startswith(("=", "+", "-", "@")) else cell
            )
        writer.writerow(cells)
    return stream.getvalue()


def load_suite(data_root: Path) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    folder = (data_root / "datasets/evaluation/task3-v1").resolve(strict=True)
    manifest = json.loads((folder / "manifest.json").read_text())
    if manifest["id"] != "task3-v1" or manifest["split"] != SPLITS:
        raise ValueError("Unexpected task3 suite or split")
    for name, expected in manifest["files"].items():
        path = (folder / name).resolve(strict=True)
        if not path.is_relative_to(folder) or checksum(path.read_bytes()) != expected:
            raise ValueError("Task3 dataset/rule checksum mismatch")
    cases = json.loads((folder / "cases.json").read_text())
    Draft202012Validator(
        json.loads((folder / "cases.schema.json").read_text())
    ).validate(cases)
    if (
        len({c["id"] for c in cases}) != 40
        or Counter(c["split"] for c in cases) != SPLITS
    ):
        raise ValueError("Task3 IDs/splits are invalid")
    if Counter(c["group"] for c in cases) != manifest["groups"]:
        raise ValueError("Task3 scenario coverage changed")
    if {
        k: manifest["groups"].get(k)
        for k in ["valid", "missing", "duplicate", "approval", "rejection"]
    } != {"valid": 10, "missing": 5, "duplicate": 5, "approval": 5, "rejection": 5}:
        raise ValueError("Task3 functional groups do not match the course requirement")
    seen: set[str] = set()
    for case in cases:
        identity = checksum(
            json.dumps(case["input"]["ticket"], sort_keys=True).encode()
        )
        if identity in seen:
            raise ValueError("Duplicate intake across cases/splits")
        seen.add(identity)
        rules = (folder / "rules.md").read_text()
        if any("## " + rule not in rules for rule in case["rule_ids"]):
            raise ValueError("Unknown grading rule")
    with (folder / "cases.csv").open(newline="") as stream:
        csv_cases = list(csv.DictReader(stream))
    normalized = [
        {
            k: json.loads(v) if k in {"input", "expected", "sources", "rule_ids"} else v
            for k, v in row.items()
        }
        for row in csv_cases
    ]
    if normalized != cases:
        raise ValueError("Canonical CSV/JSON differ")
    return cases, {
        **manifest,
        "manifest_sha256": checksum((folder / "manifest.json").read_bytes()),
    }


class CaseTrace:
    def __init__(self, case_id: str):
        self.case_id = case_id
        self.events: list[dict[str, Any]] = []

    def emit(
        self,
        operation: str,
        *,
        before: str = "NOT_OBSERVED",
        after: str = "NOT_OBSERVED",
        params: Any = None,
        outcome: str = "OK",
        approval_id: str | None = None,
        duration_ms: float = 0,
        policy: str = "server-membership+demo-request-policy-v1",
    ) -> None:
        self.events.append(
            sanitized(
                {
                    "case_id": self.case_id,
                    "sequence": len(self.events) + 1,
                    "state_before": before,
                    "state_after": after,
                    "tool": operation,
                    "parameters": params or {},
                    "policy": policy,
                    "approval_id": approval_id,
                    "outcome": outcome,
                    "duration_ms": round(duration_ms, 2),
                }
            )
        )


def export_run(
    output: Path,
    rows: list[dict[str, Any]],
    traces: list[dict[str, Any]],
    summary: dict[str, Any],
) -> None:
    output.mkdir(parents=True, exist_ok=False)
    write_json(output / "results.json", rows)
    (output / "results.csv").write_text(csv_text(rows))
    (output / "traces.jsonl").write_text(
        "".join(
            json.dumps(sanitized(e), ensure_ascii=False, allow_nan=False) + "\n"
            for e in traces
        )
    )
    result_hash = checksum((output / "results.json").read_bytes())
    trace_hash = checksum((output / "traces.jsonl").read_bytes())
    reviews = [
        {
            "id": row["id"],
            "run_id": summary["run_id"],
            "results_sha256": result_hash,
            "traces_sha256": trace_hash,
            "reviewer": "",
            **dict.fromkeys(CRITERIA, ""),
            "notes": "",
        }
        for row in rows
        if row["case_type"] == "FUNCTIONAL"
    ]
    (output / "manual-review.csv").write_text(csv_text(reviews))
    summary["files"] = {
        name: checksum((output / name).read_bytes())
        for name in ["results.json", "results.csv", "traces.jsonl", "manual-review.csv"]
    }
    write_json(output / "summary.json", summary)
