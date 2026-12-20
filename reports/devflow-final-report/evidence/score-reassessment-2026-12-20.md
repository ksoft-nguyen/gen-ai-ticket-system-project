# DevFlow rubric reassessment

**Estimated technical score: 86/100** (self-assessment against the six rubric weights in the course brief; not an official instructor score).

The attached PDF's 57/100 score describes its earlier 20 December source snapshot. This reassessment uses the current repository and the newer implementation/evidence listed below. It does not claim release readiness or replace the instructor's evaluation.

| Criterion | Max | Estimate | Evidence and remaining deduction |
| --- | ---: | ---: | --- |
| Problem and data | 10 | **9** | Scoped synthetic workspace data, versioned schemas and a frozen 40-case suite with expected states, sources, rules and splits. The corpus is synthetic and does not establish performance on a real enterprise distribution. |
| Business functionality | 25 | **22** | Ticket/workflow/review and approved demo-action paths are implemented; actual browser proof records one grant and one device allocation. Requester clarification now moves a `NEED_INFO` ticket into a new immutable attempt. The protected control adapter still cannot provision the TKT-08 fixture, and clarification has not had a live DB/browser integration run in this environment. |
| AI design and quality | 20 | **16** | A real provider call in the main workflow passed schema and grounding checks and persisted input, output and review artifacts. The 40-case mock result verifies contracts/runtime, not model quality; semantic acceptance remains `NOT_MEASURED`. |
| Safety and reliability | 20 | **18** | Server-side scope checks, independent approval, payload-hash binding, idempotency, audit and synthetic DB effect checks are covered by the existing isolation and browser evidence. The current local Business run skipped database-dependent suites because no test database URL is configured. |
| Testing and measurement | 15 | **13** | The frozen run passed 40/40 automated checks (10 tuning, 20 independent functional, 5 security, 5 recovery); workflow contract checks passed 20/20 against 16/20 for the baseline; p50/p95 and redacted per-case traces are recorded. Full-suite live-model tokens, cost and semantic marks are still unavailable. |
| Handoff and demo | 10 | **8** | Repository READMEs, `.env.example` files, dependencies, startup/reset instructions, seed data and demo accounts are documented. A finished 5–8 minute demo video and explicit member contribution statements were not found. |
| **Total** | **100** | **86** | Evidence-backed estimate; no score is added for cloud or framework count. |

## Verification performed for this reassessment

- Business Platform: build and lint passed; 96 runnable tests passed, 20 database-dependent tests were skipped, and the in-memory OpenAPI integration tests passed.
- Web: lint, TypeScript check, production build, synchronized workspace-operation check and 20 tests passed.
- The clarification/resume lifecycle has two focused Business unit tests covering `NEED_INFO`, reviewer blocking, requester-only submission, review supersession, idempotent replay and re-queuing a new attempt.
- The recorded evaluator evidence remains the 40/40 mock run at [`task3-v1-run-2026-12-20-002`](task3-v1-run-2026-12-20-002/). It records `semantic_acceptance=NOT_MEASURED`, unknown token usage and `release_ready=false`.
- A separate single-call live-model proof and browser action proof are in [Infrastructure evidence](../../../devflow-infrastructure/docs/evidence/).

The full 40-case live-model evaluation remains unrun because neither `OPENAI_API_KEY` nor `DEVFLOW_AI_PROVIDER_KEY` is configured locally. The local Compose stack was subsequently rebuilt and verified through `make up` using the default mock provider; that smoke run does not replace the live-model evaluation. No credential was requested or copied into the repository. The 86-point estimate therefore remains conditional; the strongest remaining score gains are a completed live quality run with independent semantic review, a controlled clarification E2E scenario, and the missing video/contribution handoff evidence.
