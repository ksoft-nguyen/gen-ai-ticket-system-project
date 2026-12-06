#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
task_image="${E2E_PLAYWRIGHT_IMAGE:?Set a reviewed official Playwright 1.65.1 Noble image with sha256 digest}"
if [[ ! "$task_image" =~ ^mcr\.microsoft\.com/playwright:v1\.65\.1-noble@sha256:[a-f0-9]{64}$ ]]; then
  printf '%s\n' 'Image must match locked Playwright 1.65.1 and a reviewed sha256 digest.' >&2
  exit 1
fi
docker build --build-arg "PLAYWRIGHT_IMAGE=$task_image" -f "$root/ci/Dockerfile.e2e" -t devflow-web-e2e:local "$root"
