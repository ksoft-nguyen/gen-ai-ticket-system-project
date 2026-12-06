"""Read a deliberately selected local Data Platform release without copying it into AI Git."""

import hashlib
import json
import re
from pathlib import Path, PurePosixPath
from typing import cast

from app.evaluation.evaluation_contracts import DatasetPin, PinnedDataset


def load_pinned_jsonl(root: Path, pin: DatasetPin) -> PinnedDataset:
    if not re.fullmatch(r"[a-f0-9]{64}", pin.sha256) or not 1 <= pin.expected_rows <= 10_000:
        raise ValueError("dataset_pin_invalid")
    if not pin.data_release or not pin.dataset_id:
        raise ValueError("dataset_release_required")
    relative = PurePosixPath(pin.relative_path)
    if relative.is_absolute() or ".." in relative.parts or "\\" in pin.relative_path:
        raise ValueError("dataset_path_unsafe")
    verified_root = root.resolve(strict=True)
    path = (verified_root / relative).resolve(strict=True)
    if not path.is_relative_to(verified_root) or not path.is_file():
        raise ValueError("dataset_path_outside_root")
    if path.stat().st_size > 8 * 1024 * 1024:
        raise ValueError("dataset_size_limit_exceeded")
    content = path.read_bytes()
    if hashlib.sha256(content).hexdigest() != pin.sha256:
        raise ValueError("dataset_checksum_mismatch")
    records = []
    identifiers = set()
    for line in content.decode("utf-8").splitlines():
        record = json.loads(line)
        if not isinstance(record, dict) or not isinstance(record.get("id"), str):
            raise ValueError("dataset_record_invalid")
        if record["id"] in identifiers:
            raise ValueError("dataset_duplicate_id")
        identifiers.add(record["id"])
        records.append(cast(dict[str, object], record))
        if len(records) > pin.expected_rows:
            raise ValueError("dataset_count_mismatch")
    if len(records) != pin.expected_rows:
        raise ValueError("dataset_count_mismatch")
    return PinnedDataset(pin, tuple(records))
