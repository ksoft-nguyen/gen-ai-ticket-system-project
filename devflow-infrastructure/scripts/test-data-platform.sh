#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
exec "$root/../devflow-data-platform/scripts/test-migrations.sh"
