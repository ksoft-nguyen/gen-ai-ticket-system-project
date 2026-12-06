import hashlib
import json
import re
from pathlib import Path

import yaml

from devflow_data.validators import root


def validate_changelog(base: Path | None = None) -> int:
    directory = base or root()
    known = json.loads((directory / "releases/changelog-integrity.json").read_text())
    for name, expected in known.items():
        if hashlib.sha256((directory / name).read_bytes()).hexdigest() != expected:
            raise ValueError("Historical changelog checksum mismatch: " + name)
    changelogs = directory / "liquibase/postgres/changelog"
    master_text = (changelogs / "db.changelog-master.yaml").read_text()
    legacy_prefix = master_text.split("  - include:\n      file: changes/0012_v12_model.sql")[0]
    expected_prefix = (directory / "releases/v12-parent-master.sha256").read_text().strip()
    if hashlib.sha256(legacy_prefix.encode()).hexdigest() != expected_prefix:
        raise ValueError("Released master prefix must remain unchanged; append new includes only")
    master = yaml.safe_load(master_text)
    ids: set[tuple[str, str]] = set()
    for item in master["databaseChangeLog"]:
        include = item["include"]
        path = changelogs / include["file"]
        if not path.resolve().is_relative_to(changelogs.resolve()):
            raise ValueError("Changelog include escapes release")
        content = path.read_text()
        if not content.startswith("--liquibase formatted sql\n"):
            raise ValueError("Missing formatted SQL header")
        matches = re.findall(r"--changeset\s+(\S+):(\S+)", content)
        if len(matches) != 1 or matches[0] in ids:
            raise ValueError("Duplicate or missing changeset identity")
        ids.add(matches[0])
        if re.search(
            r"\b(?:DROP\s+(?:TABLE|SCHEMA|COLUMN)|TRUNCATE|runAlways|runOnChange)\b", content, re.I
        ):
            raise ValueError("Destructive or mutable baseline changeset requires separate review")
    return len(ids)
