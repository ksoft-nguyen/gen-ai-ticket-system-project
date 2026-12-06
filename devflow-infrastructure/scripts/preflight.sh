#!/usr/bin/env bash
set -euo pipefail
for tool in docker python3; do
  command -v "$tool" >/dev/null || { printf 'Missing tool: %s\n' "$tool"; exit 1; }
done
docker compose version
docker info --format '{{.ServerVersion}}'
python3 --version
