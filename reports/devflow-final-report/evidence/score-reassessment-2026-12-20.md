# DevFlow rubric reassessment

**Estimated technical score: 86/100.** This is a self-assessment against the six weights in the course brief, not an official instructor score or an acceptance certificate. The updated [10-page report](../DevFlow_Bao_cao_do_an.pdf) uses the current implementation and recorded evidence as of 20 December 2026.

| Criterion | Max | Estimate | Evidence and remaining deduction |
| --- | ---: | ---: | --- |
| Problem and data | 10 | **9** | Scoped synthetic workspace data, versioned schemas and a pinned 40-case suite with expected states, source/rules and splits. The corpus does not establish performance on a real enterprise distribution. |
| Business functionality | 25 | **22** | Ticket/workflow/review and approved demo-action paths are implemented. Browser evidence records one synthetic access grant and one device allocation. Requester clarification supersedes the pending review and queues a new immutable attempt; focused unit tests cover the lifecycle. The controlled E2E adapter still cannot provision the private TKT-08 fixture, and no external provisioning is implemented. |
| AI design and quality | 20 | **16** | One real provider call in the main workflow passed schema and grounding checks and persisted input, output and review artifacts. The 40-case run uses a mock provider; semantic acceptance remains `NOT_MEASURED`. |
| Safety and reliability | 20 | **18** | Server-side role/scope checks, independent approval, payload-hash binding, idempotency, audit and synthetic database effects are covered by recorded tests and browser evidence. No cloud security validation or external provisioning proof exists. |
| Testing and measurement | 15 | **13** | Frozen suite passed 40/40 automated checks: 10 tuning, 20 independent functional, 5 security and 5 recovery. On the same 20 independent cases, workflow contract pass was 20/20 versus baseline 16/20; traces are redacted and p50/p95 are recorded for the mock run. Full live-suite tokens/cost and independent semantic marks remain unavailable. |
| Handoff and demo | 10 | **8** | Repository READMEs, environment examples, dependencies, startup/reset steps, seed data, demo accounts, architecture and UI evidence are present. A recorded 5–8 minute demo video and explicit member contribution statements are still missing. |
| **Total** | **100** | **86** | Evidence-backed estimate; no points are added for framework count or cloud architecture alone. |

## Recorded verification

- Business Platform: 114 tests passed with no skips in the configured isolated run.
- AI Core: 189 tests passed. Data Platform: 25 tests passed; Ruff and strict mypy passed. Web: 20 tests passed, with lint, TypeScript, production build and consistency checks passing. Kubernetes chart tests: 7 passed.
- Task3 evaluator run `task3-e908645d22ad4fb8` passed 40/40 against real Business HTTP and disposable PostgreSQL with provider mode `MOCK_CONTRACT_AND_RUNTIME`. It recorded 0 external model requests, 60 provider invocations, p50 885.21 ms, p95 1,261.15 ms, unknown token usage and `release_ready=false`.
- Separate live evidence records one call using `gpt-4.1-mini-2025-04-14`, with schema/grounding validation, WAITING_REVIEW, 2,540 input and 1,400 output tokens, and input/output/review artifacts. It is not a quality benchmark.
- Separate browser evidence records a single synthetic grant and a single synthetic device allocation after approval. It does not show an external system being provisioned.
- Local `make up` passed workflow smoke checks using the default mock provider; this is not the live-model evaluation.

## What the score does not claim

The full 40-case live-model evaluation was approved but could not start because the required local private credential and disposable PostgreSQL service were unavailable. Semantic usefulness/evidence scoring remains `NOT_MEASURED`; mock contract passes do not measure model quality. The video and member contribution statements required by the brief are not present in the current working tree. The AWS architecture is a target design; no AWS apply was performed. These gaps remain visible even though the estimated technical score is 86/100.
