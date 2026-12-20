# DevFlow report and verification evidence

This folder contains the final project report, a current handoff supplement, the rubric
reassessment, and portable evidence for the local smoke run and representative UI screens.

## Final report

- [DevFlow final report (PDF)](DevFlow_Bao_cao_do_an.pdf) — the original 12-page review plus a
  20 December 2026 addendum on page 13.
- [Current rubric reassessment (estimated 86/100)](evidence/score-reassessment-2026-12-20.md)
- [Local `make up` result](evidence/make-up-2026-12-20.json)
- [Portable UI screenshot evidence](evidence/ui/README.md)

Pages 1–12 preserve the earlier source snapshot and its 57/100 estimate. Page 13 records the
later successful full local Compose `make up` and links the current handoff material. The
86/100 figure is a separate evidence-based self-assessment of the newer repository state; it is
not an official grade or release-readiness certificate. See the reassessment for criteria and
remaining deductions.

The `make up` evidence records a local mock-provider run only. It verifies startup and the v12
synthetic review flow, including requester self-review denial, incomplete checklist handling,
rework, stale review rejection, immutable attempt history and reviewer approval. It is not a
live-model evaluation or Playwright run.

## Task 3 evaluator run

The frozen cases, split, expected results, scoring rules and rerun command live in the
[Data Platform evaluator README](../../devflow-data-platform/datasets/evaluation/task3-v1/README.md).
The recorded run is [`evidence/task3-v1-run-2026-12-20-002/`](evidence/task3-v1-run-2026-12-20-002/):

- `summary.json` — run configuration and aggregate result.
- `results.csv` and `results.json` — per-case pass/fail output and checksums.
- `traces.jsonl` — redacted per-case trace.
- `manual-review.csv` — semantic review template; it is not a completed quality score.

The recorded run used mock inference and reports 40/40 automated contract/runtime checks. It did
not call an external model, and it does not establish live-model semantic quality. The 100-case
Playwright matrix is documented separately in the [Web E2E guide](../../devflow-web/docs/e2e/README.md);
the screenshots linked above are visual product evidence, not browser-test results.

## Demo recording guide

The [Vietnamese 6–8 minute demo guide and transcript](demo-script-vi.md) provides direct-run
steps, a synthetic success ticket, requester self-review denial, an incomplete-input case and
the OpenAI provider configuration. The guide is ready for recording; the actual video is not yet
included in this repository.
