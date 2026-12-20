"""Prepare or remove a labeled disposable database for task3 verification.

Run with ../devflow-ai-core/.venv/bin/python. This never uses the Compose database.
"""

import argparse
import json
import os
import secrets
import subprocess
import sys
import time
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "devflow-data-platform/seed"))
from devflow_data.bootstrap import ROLES, bootstrap  # noqa: E402
from devflow_data.catalog import assert_inventory  # noqa: E402
from devflow_data.workspace import apply_workspace  # noqa: E402


def run(*args: str) -> str:
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError("Disposable database command failed: " + args[0])
    return result.stdout.strip()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["prepare", "cleanup"])
    parser.add_argument(
        "--context",
        type=Path,
        default=ROOT / "devflow-infrastructure/.local/task3-test/database.json",
    )
    args = parser.parse_args()
    context = args.context.resolve()
    if args.action == "cleanup":
        data = json.loads(context.read_text())
        name = data["container"]
        if (
            not name.startswith("devflow-task3-")
            or run(
                "docker",
                "inspect",
                "--format",
                '{{index .Config.Labels "devflow.task3.context"}}',
                name,
            )
            != data["contextId"]
        ):
            parser.error("Refusing to remove a container not owned by this test context")
        run("docker", "rm", "-fv", name)
        context.unlink()
        print(json.dumps({"status": "removed", "container": name}))
        return
    if context.exists():
        parser.error("Test context already exists; clean it up before preparing another")
    context.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    context.parent.chmod(0o700)
    identity = secrets.token_hex(8)
    name = "devflow-task3-" + identity
    passwords = {key: secrets.token_hex(24) for key in ["ADMIN_PASSWORD", *ROLES.values()]}
    pg_env = context.parent / "postgres.env"
    lb_env = context.parent / "liquibase.env"
    try:
        pg_env.write_text(
            "POSTGRES_USER=devflow_admin\nPOSTGRES_DB=devflow\nPOSTGRES_PASSWORD="
            + passwords["ADMIN_PASSWORD"]
            + "\n"
        )
        pg_env.chmod(0o600)
        run(
            "docker",
            "run",
            "-d",
            "--rm",
            "--name",
            name,
            "--memory",
            "1g",
            "--label",
            "devflow.task3.context=" + identity,
            "--env-file",
            str(pg_env),
            "-p",
            "127.0.0.1::5432",
            "pgvector/pgvector:0.8.7-pg17-bookworm",
        )
        port = run("docker", "port", name, "5432/tcp").rsplit(":", 1)[1]
        urls = {
            role: f"postgresql://{role}:{passwords[key]}@127.0.0.1:{port}/devflow"
            for role, key in {"devflow_admin": "ADMIN_PASSWORD", **ROLES}.items()
        }
        for attempt in range(100):
            try:
                with psycopg.connect(urls["devflow_admin"]):
                    break
            except psycopg.OperationalError:
                if attempt == 99:
                    raise RuntimeError("Disposable PostgreSQL startup timed out") from None
                time.sleep(0.2)
        os.environ.update(passwords)
        os.environ["BOOTSTRAP_DATABASE_URL"] = urls["devflow_admin"]
        os.environ["MIGRATION_DATABASE_URL"] = urls["devflow_migrator"]
        bootstrap("ci", False)
        lb_env.write_text(
            "\n".join(
                [
                    "LIQUIBASE_COMMAND_URL=jdbc:postgresql://127.0.0.1:5432/devflow",
                    "LIQUIBASE_COMMAND_USERNAME=devflow_migrator",
                    "LIQUIBASE_COMMAND_PASSWORD=" + passwords["LIQUIBASE_MIGRATION_PASSWORD"],
                    "LIQUIBASE_COMMAND_CHANGELOG_FILE=db.changelog-master.yaml",
                    "LIQUIBASE_COMMAND_DEFAULT_SCHEMA_NAME=db_migration",
                    "LIQUIBASE_LIQUIBASE_SCHEMA_NAME=db_migration",
                    "LIQUIBASE_LOG_LEVEL=warning",
                ]
            )
            + "\n"
        )
        lb_env.chmod(0o600)
        image = "devflow/liquibase-postgres:task3-test"
        run(
            "docker",
            "build",
            "-f",
            str(ROOT / "devflow-data-platform/liquibase/docker/Dockerfile.postgres"),
            "-t",
            image,
            str(ROOT / "devflow-data-platform"),
        )
        for command in ["validate", "update", "update"]:
            run(
                "docker",
                "run",
                "--rm",
                "--network",
                "container:" + name,
                "--env-file",
                str(lb_env),
                image,
                command,
            )
        assert_inventory()
        with psycopg.connect(urls["devflow_seed"]) as db:
            apply_workspace(db, "ci")
        context.write_text(
            json.dumps({"container": name, "contextId": identity, "urls": urls}, indent=2) + "\n"
        )
        context.chmod(0o600)
        print(json.dumps({"status": "ready", "container": name, "context": str(context)}))
    except Exception:
        subprocess.run(["docker", "rm", "-fv", name], capture_output=True)
        raise
    finally:
        pg_env.unlink(missing_ok=True)
        lb_env.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
