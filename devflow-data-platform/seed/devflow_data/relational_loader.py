import os
import uuid
from datetime import UTC, datetime
from typing import Any

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from devflow_data.validators import canonical, digest, environment, root, validate_manifest


def expanded(
    rows: dict[str, list[dict[str, Any]]],
) -> list[tuple[str, tuple[str, ...], dict[str, Any]]]:
    result: list[tuple[str, tuple[str, ...], dict[str, Any]]] = []
    for kind, table, keys in [
        ("projects", "business.projects", ("id",)),
        ("users", "business.users", ("id",)),
        ("memberships", "business.memberships", ("projectId", "userId")),
        ("workflow_templates", "business.workflow_template_versions", ("id",)),
        ("tickets", "business.tickets", ("id",)),
    ]:
        result.extend((table, keys, row) for row in rows.get(kind, []))
    for row in rows.get("articles", []):
        checksum = digest(row["content"].encode())
        source = {
            key: row[key]
            for key in ["tenant_id", "project_id", "source_version", "status", "classification"]
        }
        source.update(id=row["source_id"], checksum=checksum)
        document = {
            key: row[key]
            for key in [
                "id",
                "tenant_id",
                "project_id",
                "source_id",
                "source_version",
                "classification",
                "source_uri",
            ]
        }
        document.update(content_sha256=checksum, visibility_scope={"projects": [row["project_id"]]})
        chunk = dict(
            id=row["id"] + ":0",
            document_id=row["id"],
            chunk_number=0,
            chunk_text=row["content"],
            citation_locator="section:1",
            chunk_sha256=checksum,
        )
        result.extend(
            [
                ("knowledge.sources", ("id",), source),
                ("knowledge.documents", ("id",), document),
                ("knowledge.chunks", ("id",), chunk),
            ]
        )
    return result


def operate(command: str, target: str, name: str) -> dict[str, Any]:
    environment(target, reset=command == "reset")  # Validate before reading any DB credential.
    manifest, rows = validate_manifest(name)
    if target not in manifest["access"]["allowed_environments"]:
        raise ValueError("Manifest does not permit this environment")
    if name != "synthetic-baseline-v1":
        raise ValueError(
            "Only the relational baseline has an apply/reset loader; graph/evaluation assets validate independently"
        )
    records = expanded(rows)
    manifest_hash = digest((root() / "datasets/manifests" / (name + ".yaml")).read_bytes())
    run_id = uuid.uuid4()
    counts = {"inserted": 0, "updated": 0, "skipped": 0, "deleted": 0}
    with psycopg.connect(os.environ["DATA_DATABASE_URL"], row_factory=dict_row) as connection:
        # Serialize seed operations without taking a broad table lock.
        connection.execute("SELECT pg_advisory_xact_lock(2026112401)")
        # dict row factory intentionally differs; use a dedicated cursor for this query.
        with connection.cursor(row_factory=psycopg.rows.tuple_row) as cursor:
            result = cursor.execute(
                "SELECT release FROM db_migration.schema_releases ORDER BY applied_at DESC, release DESC LIMIT 1"
            ).fetchall()
            if result != [(manifest["required_data_release"],)]:
                raise ValueError("Required data release is not installed")
        prior = connection.execute(
            "SELECT manifest_sha256 FROM db_migration.dataset_runs WHERE dataset_id=%s AND dataset_version=%s",
            (name, manifest["version"]),
        ).fetchall()
        if any(row["manifest_sha256"] != manifest_hash for row in prior):
            raise ValueError("Dataset version was reused with different content")
        if command in {"apply", "reset"}:
            connection.execute(
                "INSERT INTO db_migration.dataset_runs(seed_run_id,dataset_id,dataset_version,manifest_sha256,environment,actor,outcome) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                (
                    run_id,
                    name,
                    manifest["version"],
                    manifest_hash,
                    target,
                    os.getenv("DATA_ACTOR", "local-operator"),
                    "RESET" if command == "reset" else "APPLIED",
                ),
            )
        for table, keys, record in reversed(records) if command == "reset" else records:
            record_key = canonical([record[key] for key in keys])
            fingerprint = digest(canonical(record).encode())
            # Released fixture bytes and ledger hashes stay immutable. Translate
            # their historical role into the current persistence model.
            if table == "business.memberships":
                record = {
                    **record,
                    "role": {
                        "REVIEWER": "APPROVER",
                        "TECH_LEAD": "APPROVER",
                        "ADMIN": "ADMIN",
                        "SUPPORT_ENGINEER": "SUPPORT_ENGINEER",
                    }.get(record["role"], "REQUESTER"),
                }
            where = sql.SQL(" AND ").join(
                sql.SQL("{}=%s").format(sql.Identifier(key)) for key in keys
            )
            values = tuple(record[key] for key in keys)
            identity = (name, manifest["version"], table, record_key)
            ledger = connection.execute(
                "SELECT record_sha256, owned FROM db_migration.dataset_records WHERE dataset_id=%s AND dataset_version=%s AND table_name=%s AND record_key=%s",
                identity,
            ).fetchone()
            if ledger and ledger["record_sha256"] != fingerprint:
                raise ValueError("Recorded dataset fingerprint mismatch")
            existing = connection.execute(
                sql.SQL("SELECT {} FROM {} WHERE {}").format(
                    sql.SQL(",").join(sql.Identifier(key) for key in record),
                    sql.Identifier(*table.split(".")),
                    where,
                ),
                values,
            ).fetchone()
            if command == "verify":
                matches = bool(existing) and canonical(existing) == canonical(record)
                if table == "business.memberships" and existing:
                    # Permissions are mutable backend policy, not immutable fixture content.
                    # In particular, do not demand that an upgrade restore an old broad role.
                    matches = existing["role"] in {
                        "REQUESTER",
                        "SUPPORT_ENGINEER",
                        "APPROVER",
                        "ADMIN",
                    } and canonical(
                        {k: v for k, v in existing.items() if k != "role"}
                    ) == canonical({k: v for k, v in record.items() if k != "role"})
                if not ledger or not matches:
                    raise ValueError("Seed record missing from ledger or target")
                counts["skipped"] += 1
                continue
            if command == "reset":
                if not ledger:
                    raise ValueError("Refusing to delete a record without dataset ownership")
                if not ledger["owned"]:
                    counts["skipped"] += 1
                    continue
                if existing and canonical(existing) != canonical(record):
                    raise ValueError("Refusing to reset a record changed since seeding")
                connection.execute(
                    sql.SQL("DELETE FROM {} WHERE {}").format(
                        sql.Identifier(*table.split(".")), where
                    ),
                    values,
                )
                connection.execute(
                    "DELETE FROM db_migration.dataset_records WHERE dataset_id=%s AND dataset_version=%s AND table_name=%s AND record_key=%s",
                    identity,
                )
                counts["deleted"] += 1
                continue
            if existing:
                # Mutable ticket lifecycle data can change after the initial seed. Preserve it.
                if not ledger and canonical(existing) != canonical(record):
                    raise ValueError("Unexpected preexisting record; refusing overwrite")
                counts["skipped"] += 1
            else:
                columns = list(record)
                parameters = [
                    Jsonb(record[key]) if isinstance(record[key], (dict, list)) else record[key]
                    for key in columns
                ]
                connection.execute(
                    sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
                        sql.Identifier(*table.split(".")),
                        sql.SQL(",").join(map(sql.Identifier, columns)),
                        sql.SQL(",").join(sql.Placeholder() for _ in columns),
                    ),
                    parameters,
                )
                counts["inserted"] += 1
            connection.execute(
                "INSERT INTO db_migration.dataset_records(dataset_id,dataset_version,table_name,record_key,record_sha256,owned,seed_run_id) VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                (*identity, fingerprint, not bool(existing), run_id),
            )
    return {
        "dataset_id": name,
        "dataset_version": manifest["version"],
        "seed_run_id": str(run_id),
        "manifest_sha256": manifest_hash,
        "environment": target,
        "actor": os.getenv("DATA_ACTOR", "local-operator"),
        "outcome": command.upper(),
        "timestamp": datetime.now(UTC).isoformat(),
        "target_schemas": ["business", "knowledge"],
        **counts,
    }
