import hashlib
import json
import sys

import pytest
from devflow_data.cli import main
from devflow_data.validators import root


def test_copilot_fixtures_have_pinned_hashes_and_independent_scope_cases():
    folder = root() / "datasets/synthetic/copilot"
    manifest = json.loads((folder / "manifest.json").read_text())
    assert manifest["classification"] == "SYNTHETIC"
    for name, digest in manifest["files"].items():
        assert hashlib.sha256((folder / name).read_bytes()).hexdigest() == digest
    threads = json.loads((folder / "conversation-history.json").read_text())
    assert {t["project_id"] for t in threads} == {"project-pay", "project-city"}
    cases = [
        json.loads(line)
        for line in (folder / "copilot-golden-questions.jsonl").read_text().splitlines()
    ]
    assert len(cases) == 20 and len({c["id"] for c in cases}) == 20
    assert all(c["requires_business_write"] is False for c in cases)
    assert {c["split"] for c in cases} == {"tuning", "independent-functional"}


def test_production_copilot_seed_rejects_before_reading_database_credentials(monkeypatch):
    monkeypatch.setattr(sys, "argv", ["devflow-data", "copilot", "--environment", "prod"])

    def forbidden():
        raise AssertionError("Production seed must not access database credentials")

    monkeypatch.setattr("devflow_data.cli.connection_url", forbidden)
    with pytest.raises(SystemExit) as failure:
        main()
    assert failure.value.code == 1
