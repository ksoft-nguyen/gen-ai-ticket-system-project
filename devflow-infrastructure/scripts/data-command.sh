#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
exec docker compose --env-file "$root/docker/.env" -f "$root/docker/compose.yaml" --profile migration "$@"
