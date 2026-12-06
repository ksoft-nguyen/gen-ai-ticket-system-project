#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/seed"
for manifest in synthetic-baseline-v1 engineering-graph-v1 incident-golden-v1; do
  uv run devflow-data seed validate --manifest "$manifest"
done
