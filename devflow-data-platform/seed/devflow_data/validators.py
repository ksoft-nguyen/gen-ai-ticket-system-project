import csv
import hashlib
import json
import os
from pathlib import Path
from typing import Any

import jsonschema
import yaml


def root() -> Path:
    return Path(os.environ.get("DEVFLOW_DATA_ROOT", Path(__file__).resolve().parents[2])).resolve()


def canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def environment(value: str, *, reset: bool = False) -> None:
    allowed = {"local", "ci"} if reset else {"local", "ci", "demo"}
    if value not in allowed:
        raise ValueError("Synthetic operations are forbidden in this environment")


def validate_manifest(
    name: str, data_root: Path | None = None
) -> tuple[dict[str, Any], dict[str, list[dict[str, Any]]]]:
    base = data_root or root()
    if not name or any(char not in "abcdefghijklmnopqrstuvwxyz0123456789-" for char in name):
        raise ValueError("Invalid manifest identifier")
    path = base / "datasets/manifests" / (name + ".yaml")
    manifest = yaml.safe_load(path.read_text())
    jsonschema.validate(
        manifest, json.loads((base / "schemas/datasets/manifest.schema.json").read_text())
    )
    if manifest["id"] != name:
        raise ValueError("Manifest identifier mismatch")
    result: dict[str, list[dict[str, Any]]] = {}
    for item in manifest["files"]:
        asset = (base / item["path"]).resolve()
        if not asset.is_relative_to((base / "datasets").resolve()):
            raise ValueError("Dataset path escapes its repository")
        content = asset.read_bytes()
        if digest(content) != item["sha256"]:
            raise ValueError("Dataset checksum mismatch: " + item["path"])
        if item["format"] == "jsonl":
            rows = [json.loads(line) for line in content.decode().splitlines() if line.strip()]
        elif item["format"] == "csv":
            rows = list(csv.DictReader(content.decode().splitlines()))
        else:
            parsed = json.loads(content)
            rows = parsed if isinstance(parsed, list) else [parsed]
        if len(rows) != item["expected_rows"]:
            raise ValueError("Dataset row-count mismatch")
        schema = json.loads(
            (base / "schemas/datasets/records" / (item["kind"] + ".schema.json")).read_text()
        )
        seen: set[str] = set()
        for row in rows:
            jsonschema.validate(row, schema)
            key = str(row.get("id", canonical(row)))
            if key in seen:
                raise ValueError("Duplicate dataset identity")
            seen.add(key)
        if item["kind"] in result:
            raise ValueError("Duplicate dataset file kind")
        result[item["kind"]] = rows
    if "projects" in result:
        projects = {row["id"]: row for row in result["projects"]}
        users = {row["id"] for row in result["users"]}
        memberships = {(m["projectId"], m["userId"]) for m in result["memberships"]}
        for membership in result["memberships"]:
            if membership["projectId"] not in projects or membership["userId"] not in users:
                raise ValueError("Membership foreign key mismatch")
        for ticket in result["tickets"]:
            project = projects.get(ticket["projectId"])
            if (
                not project
                or project["tenantId"] != ticket["tenantId"]
                or (ticket["projectId"], ticket["requesterId"]) not in memberships
            ):
                raise ValueError("Ticket tenant/project/requester mismatch")
        for article in result["articles"]:
            project = projects.get(article["project_id"])
            if not project or project["tenantId"] != article["tenant_id"]:
                raise ValueError("Knowledge source scope mismatch")
    if "graph_nodes" in result:
        nodes = {row["id"]: row for row in result["graph_nodes"]}
        for edge in result["graph_relationships"]:
            source, target = nodes.get(edge["source"]), nodes.get(edge["target"])
            if (
                not source
                or not target
                or (source["tenant_id"], source["project_id"])
                != (target["tenant_id"], target["project_id"])
            ):
                raise ValueError("Graph endpoint or scope mismatch")
            if edge["type"] == "MAY_BE_CAUSED_BY" and edge["verification_status"] != "PROPOSED":
                raise ValueError("AI-inferred relationship cannot be marked verified")
    return manifest, result
