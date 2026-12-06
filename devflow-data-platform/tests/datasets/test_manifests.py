import hashlib
import json
import shutil

import pytest
import yaml
from devflow_data.validators import environment, root, validate_manifest
from jsonschema import ValidationError


def test_counts_and_canonical_releases():
    _, rows = validate_manifest("synthetic-baseline-v1")
    assert len(rows["users"]) == 6
    assert len(rows["projects"]) == 2
    assert len(rows["tickets"]) == 60
    assert len(rows["articles"]) == 12
    assert len({row["type"] for row in rows["tickets"]}) == 3
    assert sum(row["status"] == "PUBLISHED" for row in rows["workflow_templates"]) == 3
    _, golden = validate_manifest("incident-golden-v1")
    assert len(golden["evaluation_cases"]) == 40
    validate_manifest("engineering-graph-v1")


@pytest.mark.parametrize("target", ["prod", "production", "uat", "unknown", "", "LOCAL"])
def test_prod_and_unknown_environment_denied_without_credentials(target):
    from devflow_data.relational_loader import operate

    with pytest.raises(ValueError, match="forbidden"):
        operate("apply", target, "synthetic-baseline-v1")


def test_reset_is_local_or_ci_only():
    with pytest.raises(ValueError):
        environment("demo", reset=True)


def clone(tmp_path):
    for path in ("datasets", "schemas"):
        shutil.copytree(root() / path, tmp_path / path)
    return tmp_path


def test_corrupt_asset_fails_before_database(tmp_path):
    base = clone(tmp_path)
    (base / "datasets/synthetic/tickets/tickets.jsonl").write_text("{}\n")
    with pytest.raises(ValueError, match="checksum"):
        validate_manifest("synthetic-baseline-v1", base)


@pytest.mark.parametrize("mutation", ["restricted", "pii", "placeholder", "path"])
def test_governance_and_path_guards(tmp_path, mutation):
    base = clone(tmp_path)
    path = base / "datasets/manifests/synthetic-baseline-v1.yaml"
    manifest = yaml.safe_load(path.read_text())
    if mutation == "restricted":
        manifest["classification"] = "restricted"
    if mutation == "pii":
        manifest["contains_personal_data"] = True
    if mutation == "placeholder":
        manifest["files"][0]["sha256"] = "REPLACE"
    if mutation == "path":
        manifest["files"][0]["path"] = "datasets/../../outside.jsonl"
    path.write_text(yaml.safe_dump(manifest))
    with pytest.raises((ValueError, ValidationError)):
        validate_manifest("synthetic-baseline-v1", base)


def test_duplicate_record_even_with_updated_checksum_rejected(tmp_path):
    base = clone(tmp_path)
    path = base / "datasets/manifests/synthetic-baseline-v1.yaml"
    manifest = yaml.safe_load(path.read_text())
    spec = next(item for item in manifest["files"] if item["kind"] == "users")
    asset = base / spec["path"]
    lines = asset.read_text().splitlines()
    lines[1] = lines[0]
    asset.write_text("\n".join(lines) + "\n")
    spec["sha256"] = hashlib.sha256(asset.read_bytes()).hexdigest()
    path.write_text(yaml.safe_dump(manifest))
    with pytest.raises(ValueError, match="Duplicate"):
        validate_manifest("synthetic-baseline-v1", base)


def test_unknown_privileged_record_field_rejected(tmp_path):
    base = clone(tmp_path)
    path = base / "datasets/manifests/synthetic-baseline-v1.yaml"
    manifest = yaml.safe_load(path.read_text())
    spec = manifest["files"][0]
    asset = base / spec["path"]
    rows = [json.loads(line) for line in asset.read_text().splitlines()]
    rows[0]["real_access_token"] = "forbidden"
    asset.write_text("".join(json.dumps(row) + "\n" for row in rows))
    spec["sha256"] = hashlib.sha256(asset.read_bytes()).hexdigest()
    path.write_text(yaml.safe_dump(manifest))
    with pytest.raises(ValidationError):
        validate_manifest("synthetic-baseline-v1", base)
