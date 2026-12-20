"""Versioned synthetic request catalog and one-time demo permission upgrade."""

import hashlib
import json
import uuid
from typing import Any

import psycopg
from psycopg.types.json import Jsonb

from devflow_data.validators import root


def apply_request_fixtures(connection: psycopg.Connection[Any], environment: str) -> None:
    if environment not in {"local", "ci", "demo"}:
        raise ValueError("Demo request fixtures require local/ci/demo")
    folder = root() / "datasets/synthetic/service-requests-v1"
    manifest = json.loads((folder / "manifest.json").read_text())
    data = (folder / "catalog.json").read_bytes()
    if hashlib.sha256(data).hexdigest() != manifest["sha256"]:
        raise ValueError("Demo request fixture checksum mismatch")
    fixture = json.loads(data)
    prior = connection.execute(
        "SELECT manifest_sha256 FROM db_migration.dataset_runs WHERE dataset_id='service-requests-v1' AND dataset_version='1'",
    ).fetchall()
    if any(row[0] != manifest["sha256"] for row in prior):
        raise ValueError("Demo request fixture version was reused")
    for project in ["project-pay", "project-city"]:
        if not prior:
            for user, role in fixture["roles"].items():
                connection.execute(
                    'UPDATE business.memberships m SET role=%s,version=m.version+1 FROM business.users u WHERE m."projectId"=%s AND m."userId"=%s AND u.id=m."userId" AND u.tenant_id=\'demo-tenant\' AND u.classification=\'SYNTHETIC\'',
                    (role, project, user),
                )
        for app in fixture["applications"]:
            connection.execute(
                "INSERT INTO business.demo_applications(id,tenant_id,project_id,name,allowed_roles,allowed_scopes,max_duration_days) VALUES (%s,'demo-tenant',%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                (
                    project + ":" + app["id"],
                    project,
                    app["name"],
                    Jsonb(app["roles"]),
                    Jsonb(app["scopes"]),
                    app["maxDurationDays"],
                ),
            )
        for asset in fixture["assets"]:
            connection.execute(
                "INSERT INTO business.demo_assets(id,tenant_id,project_id,model) VALUES (%s,'demo-tenant',%s,%s) ON CONFLICT DO NOTHING",
                (project + ":" + asset["id"], project, asset["model"]),
            )
    if not prior:
        connection.execute(
            "INSERT INTO db_migration.dataset_runs(seed_run_id,dataset_id,dataset_version,manifest_sha256,environment,actor,outcome) VALUES (%s,'service-requests-v1','1',%s,%s,'workspace-cli','APPLIED')",
            (uuid.uuid4(), manifest["sha256"], environment),
        )
