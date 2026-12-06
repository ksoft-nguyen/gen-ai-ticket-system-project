#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
"$root/scripts/prepare-data.sh" "$@"
cd "$root/docker"
docker compose config -q
docker compose up -d --build --wait --wait-timeout 180
"$root/scripts/smoke-test.sh"
