import hashlib
import json
import sys
from contextlib import nullcontext

import pytest
from devflow_data.cli import main
from devflow_data.validators import root


def test_wireframe_fixture_is_pinned_and_complete():
    folder = root() / "datasets/synthetic/v12-wireframe"
    fixture = (folder / "workspace.json").read_bytes()
    manifest = json.loads((folder / "manifest.json").read_text())
    assert hashlib.sha256(fixture).hexdigest() == manifest["sha256"]
    data = json.loads(fixture)
    assert len(data["tickets"]) == 25
    assert len(data["templates"]) == 8
    assert {t["project"] for t in data["tickets"]} == {"PAY", "CITY"}


def test_production_workspace_import_does_not_read_database_credentials(monkeypatch):
    monkeypatch.setattr(sys, "argv", ["devflow-data", "workspace", "--environment", "prod"])

    def forbidden():
        raise AssertionError("Credential access must follow environment validation")

    monkeypatch.setattr("devflow_data.cli.connection_url", forbidden)
    with pytest.raises(SystemExit) as failure:
        main()
    assert failure.value.code == 1


def test_full_engineering_articles_are_pinned_and_cover_every_document():
    folder = root() / "datasets/synthetic/v12-wireframe"
    manifest = json.loads((folder / "manifest.json").read_text())
    content = (folder / "articles.json").read_bytes()
    articles = json.loads(content)
    source = json.loads((folder / "workspace.json").read_text())
    assert hashlib.sha256(content).hexdigest() == manifest["articles_sha256"]
    assert set(articles) == {k["id"] for k in source["knowledge"]}
    assert all("SYNTHETIC" in text and len(text) > 850 for text in articles.values())


def test_workspace_prefers_the_restricted_seed_connection(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["devflow-data", "workspace", "--environment", "ci"])
    monkeypatch.setenv("DATA_DATABASE_URL", "postgresql://seed-role/local-test")
    monkeypatch.setenv("MIGRATION_DATABASE_URL", "postgresql://migration-role/local-test")
    calls = []

    def connect(url):
        calls.append(url)
        return nullcontext(object())

    monkeypatch.setattr("devflow_data.cli.psycopg.connect", connect)
    monkeypatch.setattr("devflow_data.cli.apply_workspace", lambda *_: {"status": "applied"})
    main()
    assert calls == ["postgresql://seed-role/local-test"]
    assert json.loads(capsys.readouterr().out)["status"] == "applied"


def test_mvp_dataset_pins_and_evaluation_split():
    folder = root() / "datasets/synthetic/v12-wireframe"
    manifest = json.loads((folder / "manifest.json").read_text())
    additions = (folder / "mvp-additions.json").read_bytes()
    assert hashlib.sha256(additions).hexdigest() == manifest["additional_tickets_sha256"]
    tickets = json.loads((folder / "workspace.json").read_text())["tickets"] + json.loads(additions)
    assert len(tickets) == 60 and len({t["id"] for t in tickets}) == 60
    golden = root() / "datasets/golden/mvp-ai-v1"
    manifest = json.loads((golden / "manifest.json").read_text())
    for name, digest in manifest["files"].items():
        assert hashlib.sha256((golden / name).read_bytes()).hexdigest() == digest
    cases = [json.loads(line) for line in (golden / "cases.jsonl").read_text().splitlines()]
    assert len({c["id"] for c in cases}) == 40
    assert sum(c["split"] == "tuning" for c in cases) == 10
    assert sum(c["split"] == "independent-functional" for c in cases) == 20
    assert {c["ticket_id"] for c in cases if c["split"] == "tuning"}.isdisjoint(
        {c["ticket_id"] for c in cases if c["split"] == "independent-functional"}
    )
    assert len(json.loads((golden / "relations.json").read_text())) >= 10
    assert len(json.loads((golden / "retrieval-queries.json").read_text())) >= 20
