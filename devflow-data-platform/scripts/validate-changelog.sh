#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/seed"
uv run python -c 'from devflow_data.changelog import validate_changelog; print("Changesets validated:", validate_changelog())'
