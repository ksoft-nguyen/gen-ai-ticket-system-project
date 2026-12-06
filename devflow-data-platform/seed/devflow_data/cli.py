import argparse
import json
import os
import sys

import jsonschema
import psycopg

from devflow_data.bootstrap import bootstrap
from devflow_data.catalog import assert_inventory, connection_url, inventory, require_release
from devflow_data.copilot import apply_copilot
from devflow_data.relational_loader import operate
from devflow_data.validators import validate_manifest
from devflow_data.workspace import apply_workspace, verify_workspace


def main() -> None:
    parser = argparse.ArgumentParser(prog="devflow-data")
    commands = parser.add_subparsers(dest="group", required=True)
    seed = commands.add_parser("seed")
    seed.add_argument("operation", choices=["validate", "apply", "verify", "reset"])
    seed.add_argument("--manifest", required=True)
    seed.add_argument("--environment", default="local")
    admin = commands.add_parser("bootstrap")
    admin.add_argument("--environment", required=True)
    admin.add_argument("--adopt-legacy", action="store_true")
    workspace = commands.add_parser("workspace")
    workspace.add_argument("--environment", required=True)
    workspace.add_argument("--verify", action="store_true")
    copilot = commands.add_parser("copilot")
    copilot.add_argument("--environment", required=True)
    schema = commands.add_parser("schema")
    schema.add_argument(
        "operation", choices=["inventory", "assert-legacy", "verify", "release", "mode"]
    )
    args = parser.parse_args()
    try:
        if args.group == "copilot":
            if args.environment not in {"local", "ci", "demo"}:
                raise ValueError("Synthetic Copilot fixtures are restricted to local/ci/demo")
            with psycopg.connect(
                os.environ.get("DATA_DATABASE_URL") or connection_url()
            ) as connection:
                result = apply_copilot(connection, args.environment)
        elif args.group == "workspace":
            if args.environment not in {"local", "ci", "demo"}:
                raise ValueError("Synthetic workspace fixtures are restricted to local/ci/demo")
            with psycopg.connect(
                os.environ.get("DATA_DATABASE_URL") or connection_url()
            ) as connection:
                result = (
                    verify_workspace(connection)
                    if args.verify
                    else apply_workspace(connection, args.environment)
                )
        elif args.group == "seed":
            if args.operation == "validate":
                manifest, rows = validate_manifest(args.manifest)
                result = {
                    "status": "valid",
                    "dataset_id": manifest["id"],
                    "records": {key: len(value) for key, value in rows.items()},
                }
            else:
                result = operate(args.operation, args.environment, args.manifest)
        elif args.group == "bootstrap":
            bootstrap(args.environment, args.adopt_legacy)
            result = {"status": "bootstrapped", "environment": args.environment}
        elif args.operation in {"verify", "assert-legacy"}:
            assert_inventory(args.operation == "assert-legacy")
            result = {"status": "schema-matches", "baseline": args.operation == "assert-legacy"}
        else:
            with psycopg.connect(connection_url()) as connection:
                if args.operation == "inventory":
                    result = inventory(connection)
                elif args.operation == "release":
                    require_release(connection)
                    result = {"data_release": "data-v0.1.0", "compatible": True}
                else:
                    row = connection.execute(
                        "SELECT to_regclass('db_migration.databasechangelog'), to_regclass('business.tickets')"
                    ).fetchone()
                    result = {
                        "mode": "managed"
                        if row and row[0]
                        else "legacy"
                        if row and row[1]
                        else "empty"
                    }
        print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    except (ValueError, FileNotFoundError) as exc:
        print(json.dumps({"status": "rejected", "reason": str(exc)}), file=sys.stderr)
        raise SystemExit(1) from None
    except jsonschema.ValidationError:
        print(
            json.dumps({"status": "rejected", "reason": "Dataset schema validation failed"}),
            file=sys.stderr,
        )
        raise SystemExit(1) from None
    except psycopg.Error as exc:
        print(json.dumps({"status": "database-error", "sqlstate": exc.sqlstate}), file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
