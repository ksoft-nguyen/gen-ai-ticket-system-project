#!/usr/bin/env python3
"""Run one slow demo against an already-running local Compose project."""

from __future__ import annotations

import argparse
import fcntl
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCKER_DIR = ROOT / "docker"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", choices=("workflow", "copilot"), required=True)
    parser.add_argument("--project", default="devflow-local")
    parser.add_argument("--web-root", type=Path, required=True)
    parser.add_argument("--slow-mo", type=int, default=1000)
    parser.add_argument("--pause-ms", type=int, default=2500)
    parser.add_argument(
        "--live",
        action="store_true",
        help="Require OpenAI mode in the already-running stack",
    )
    args = parser.parse_args()

    if not re.fullmatch(r"devflow-local|devflow-video-[a-z0-9-]+", args.project):
        parser.error("project must be devflow-local or devflow-video-<name>")
    if not 0 <= args.slow_mo <= 2000:
        parser.error("slow-mo must be between 0 and 2000 ms")
    if not 0 <= args.pause_ms <= 30000:
        parser.error("pause-ms must be between 0 and 30000 ms")
    if not (args.web_root / "scripts/demo-success.mjs").is_file():
        parser.error(f"demo runner not found under {args.web_root}")
    if not (DOCKER_DIR / ".env").is_file():
        parser.error(f"{DOCKER_DIR / '.env'} is missing")

    env = os.environ.copy()
    env["COMPOSE_PROJECT_NAME"] = args.project
    compose = [
        "docker",
        "compose",
        "--project-directory",
        str(DOCKER_DIR),
        "--env-file",
        str(DOCKER_DIR / ".env"),
        "-f",
        str(DOCKER_DIR / "compose.yaml"),
        "-p",
        args.project,
    ]

    def service_value(service: str, variable: str) -> str:
        result = subprocess.run(
            [*compose, "exec", "-T", service, "printenv", variable],
            cwd=DOCKER_DIR,
            env=env,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
        )
        return result.stdout.strip() if result.returncode == 0 else ""

    if args.live:
        checks = {
            "business-api": ("COPILOT_EXECUTION_MODE", "openai"),
            "ai-api": ("DEVFLOW_AI_SDLC_PROVIDER", "openai"),
            "ai-sdlc-worker": ("DEVFLOW_AI_SDLC_PROVIDER", "openai"),
        }
        for service, (variable, expected) in checks.items():
            actual = service_value(service, variable)
            if actual != expected:
                print(
                    f"Live demo stopped: {service} is not configured for OpenAI. "
                    "Set AI_PROVIDER=openai in docker/.env and recreate the required "
                    "services before running; this script does not change containers.",
                    file=sys.stderr,
                )
                return 2
        for service in ("ai-api", "ai-sdlc-worker"):
            result = subprocess.run(
                [
                    *compose,
                    "exec",
                    "-T",
                    service,
                    "sh",
                    "-c",
                    'test -n "${DEVFLOW_AI_PROVIDER_KEY:-}"',
                ],
                cwd=DOCKER_DIR,
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
            if result.returncode:
                print(
                    f"Live demo stopped: provider credential is missing in {service}. "
                    "Configure a rotated key in ignored docker/.env; "
                    "the key is never printed.",
                    file=sys.stderr,
                )
                return 2
    port = subprocess.run(
        [*compose, "port", "web", "8080"],
        cwd=DOCKER_DIR,
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    address = port.stdout.strip()
    if port.returncode or not re.fullmatch(r"127\.0\.0\.1:\d+", address):
        print(
            f"Compose project {args.project} has no running loopback Web service. "
            "Start the intended stack first; this demo does not start or restart services.",
            file=sys.stderr,
        )
        return 2

    lock_path = Path(tempfile.gettempdir()) / "devflow-playwright-demo.lock"
    with lock_path.open("a+") as lock:
        try:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(
                "Another DevFlow demo is running; these flows share the existing stack and run one at a time.",
                file=sys.stderr,
            )
            return 2

        env["COMPOSE_PROJECT_NAME"] = args.project
        command = [
            "pnpm",
            "demo:success",
            "--scenario",
            args.scenario,
            "--slow-mo",
            str(args.slow_mo),
            "--pause-ms",
            str(args.pause_ms),
        ]
        if args.live:
            command.append("--live")
        print(
            f"Running {args.scenario} against existing {args.project} at http://{address}; "
            + (
                "OpenAI calls enabled; provider usage may be billed. "
                if args.live
                else ""
            )
            + "no Docker service or port will be changed.",
            flush=True,
        )
        return subprocess.run(command, cwd=args.web_root, env=env, check=False).returncode


if __name__ == "__main__":
    raise SystemExit(main())
