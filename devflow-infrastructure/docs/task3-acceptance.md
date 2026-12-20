# Task3 authorization, demo execution and live LLM verification

These records describe checks performed on 20 December 2026. The [updated report](../../reports/devflow-final-report/DevFlow_Bao_cao_do_an.pdf) reviews the implementation at `2e019b3`. The recorded evaluator run predates changes to Business Platform, including the ticket clarification flow. See pages 9 and 12 for reproducibility limits.

## Behavior

| Principal | Ticket visibility and commands |
|---|---|
| REQUESTER | Own tickets, evidence, workflow and action history; prepare and submit own action; cannot approve or execute it. |
| SUPPORT_ENGINEER | Own tickets and tickets assigned to a team containing the engineer; prepare/revise proposals and execute an independently approved demo action. |
| APPROVER | Project tickets and review context; decide exact current review targets; cannot approve their own ticket or authored payload, or edit another requester's intake/action. |
| ADMIN | Project administration, assignment and configuration; can inspect/prepare/execute project actions, but cannot approve their own ticket or authored payload. |

Permissions come from active database identities/memberships. Client roles and tenant IDs do not grant authority. The checks cover lists, dashboard counts, direct ticket IDs, attempts/artifacts, related tickets, reviews, Jira action history, Copilot ticket reads and retries. Governance/membership writes and audit exports require administrator permission. Source visibility still checks explicit user restrictions and the actual project role.

The local seed provisions demo/robin as requesters, jamie/sam as support, taylor as approver and casey as administrator. Jamie belongs to the seeded assigned teams; Sam has support permission without a blanket assignment. The public synthetic demo password is unchanged. Do not use synthetic authentication in production.

## Forward migration and cutover

Released changesets are unchanged. New `0024_task3_authorization.sql` downgrades old USER memberships to REQUESTER, adds canonical roles and blocks new self-approval decisions in PostgreSQL. New `0025_demo_request_actions.sql` adds the demo catalogs, revision/approval/execution tables and actual grant/allocation records with scope, uniqueness and immutable-payload guards. Historical decisions remain readable.

Readiness requires `v12-workspace`, `task3-authorization-v1` and `demo-request-actions-v1`. Deploying the new application without those migrations fails readiness. Unknown existing users are never automatically promoted. Provision trusted approvers/administrators explicitly for non-demo projects. The explicit local/CI/demo workspace import upgrades only known synthetic PAY/CITY demo identities once, preserves subsequent membership changes, and does not reset allocated assets.

Baseline fixture verification checks membership identity, ownership and legal current role without restoring old fixture permissions. Reset continues to refuse deleting changed records. This avoids breaking `prepare-data.sh` after USER memberships have been reduced to REQUESTER.

For an existing installation, take the normal database backup and stop the old application writers before applying the reviewed data release and deploying the matching API/workers/Web versions. Avoid serving requests with a mixture of the old permissive API and the new API. For the local profile, use the existing data preparation and Compose build/start workflow; no running Compose database was migrated or restarted during this implementation session. Production users/roles need explicit provisioning rather than synthetic seeding.

## Demo action API

| Method | Path relative to `/api/v1` | Purpose |
|---|---|---|
| GET | `projects/:projectId/request-catalog` | Allowed demo applications, roles/scopes/durations and devices. |
| GET | `projects/:projectId/request-actions` | Action inbox filtered by ticket visibility. |
| GET / POST | `tickets/:ticketId/request-actions` | Inspect or create a draft. |
| PATCH | `request-actions/:requestActionId` | Save a new immutable payload revision; requires If-Match. |
| POST | `request-actions/:requestActionId/review` | Submit the current draft; requires If-Match. |
| POST | `request-actions/:requestActionId/decisions` | Independent APPROVE/REJECT of version/hash, with exact-payload confirmation. |
| POST | `request-actions/:requestActionId/execution` | Assigned support/admin executes the approved hash in the demo DB. |

Every mutation requires an Idempotency-Key. The lifecycle is `DRAFT → PENDING_APPROVAL → APPROVED/REJECTED → EXECUTED`. Editing a non-executed action returns it to DRAFT and changes the current revision, making the previous approval unusable. Completed actions cannot be edited. A rejection requires feedback. Approvals expire after one day and are checked again at execution together with approver and beneficiary membership.

An application payload includes kind, applicationId, accessRole, scope, durationDays and justification. A device payload includes kind, assetId, durationDays and justification. The server supplies the beneficiary from the ticket requester. Catalog policy is enforced at drafting and execution; the AI cannot choose a different beneficiary or authorize an action.

Execution holds the project transaction lock and commits an immutable ledger, the actual `demo_access_grants` or `demo_device_allocations` row, asset status, audit and activity together. Unique action/execution/resource constraints prevent duplicate effects across retries and competing device requests. The execution guard binds the current revision, approval and payload hash; DB triggers also reject self approval and effects that differ from the approved target. These are actual writes to a synthetic DB, with `SIMULATED` labels and no external provisioning.

Action review is distinct from review of an AI analysis: approving an AI report does not authorize an arbitrary grant or allocation. The model remains read-only. Its asset/access tool now reads the scoped demo catalog and the requester's actual grants/allocations; access/device AI context includes a hash-bound status excerpt and is rechecked before publication.

Ticket Details contains the action form and exact-payload review. Pending actions also appear in the approval inbox. Buttons follow server capabilities, while direct API requests are independently checked. Administrators can change a membership's explicit project role; there is no browser role switch.

## Requester clarification and workflow resume

AI results whose structured report has non-empty `summary.missing_information` or `classification.missing_fields` move the ticket to `NEED_INFO`. The workflow attempt and review snapshot remain immutable, and review decisions are blocked until the requester supplies the missing details.

`POST /api/v1/tickets/:ticketId/clarifications` accepts `{ "message": "..." }` from the ticket requester only. It requires the current ticket version in `If-Match` and an `Idempotency-Key`. In one project transaction it appends the clarification to the ticket, supersedes the old pending review, and queues a new attempt for the current workflow step. The new attempt pins the clarified ticket text and gets its own input hash and artifacts. Activity/audit entries record the attempt ID and character count, not the clarification body.

The ticket detail page exposes this action only when the server returns `canClarify`. The controlled E2E scenario adapter still cannot provision a private `NEED_INFO` fixture, so `TKT-08` remains blocked on that test-control prerequisite.

## Observed verification

| Check | Result |
|---|---|
| Business build, unit, HTTP and real PostgreSQL suites | 114 passed, no skipped tests in the configured isolated run. |
| New business tests included above | 12 unit and 5 database integration cases for scope, independent approval, assigned execution, exact payload, expiry/revocation, retries and competing allocation. |
| Data static tests | 25 passed; Ruff and strict mypy passed. |
| Disposable Liquibase harness | Fresh/repeat update, baseline upgrade parity, seed/reset/reapply, reduced-role seed verification, restricted principals, immutable history, checksum drift rejection and concurrent lock tests passed. |
| AI Core | 189 passed. |
| Web unit/static checks | 20 passed; production build, TypeScript, ESLint, architecture and synchronized operation-catalog checks passed. |
| Kubernetes tests | 7 passed; the previous four render failures are fixed. |
| Real browser + real Business API/DB | Both APPLICATION_ACCESS and DEVICE_PROVISIONING reached EXECUTED with exactly one execution and one matching grant/allocation each; requester approval control was absent. |

The Helm fix uses `index` to access `business-api` and `ai-api` map keys; all seven chart tests now render successfully. No AWS apply was performed.

### Actual OpenAI call

The live verification used temporary localhost Business/AI APIs, the real provider adapter and an isolated synthetic PostgreSQL database. It called the normal AI-step HTTP endpoint, validated schema/grounding, persisted provider usage and all three Markdown artifacts, and reached WAITING_REVIEW. Requester self approval returned 403.

- Returned model snapshot: `gpt-4.1-mini-2025-04-14`.
- Prompt: `sdlc-evidence-v1`.
- Model invocations: 1; recorded input/output: 2,540 / 1,400 tokens.
- Observed processing time: 20.24 seconds, including the local HTTP workflow; not a p50/p95 benchmark.
- Outcome: LIVE, WAITING_REVIEW; input/output/review artifacts persisted.

See [live proof](evidence/task3-live-llm.json) and [browser business-effect proof](evidence/task3-browser-actions.json). These are verification results, not a quality benchmark. The current deterministic mock run completed the full frozen suite at 40/40 automated checks; live-provider semantic acceptance remains NOT_MEASURED and `release_ready` remains false. A separate technical self-assessment is recorded in the [current rubric reassessment](../../reports/devflow-final-report/evidence/score-reassessment-2026-12-20.md); it is not an official score or release-readiness claim.

## Full 40-case course evaluation

The canonical course suite is [`devflow-data-platform/datasets/evaluation/task3-v1`](../../devflow-data-platform/datasets/evaluation/task3-v1/README.md). It contains the required 10 tuning and 30 independent cases; source rows stay `NOT_RUN`, while each evaluator run writes `PASS`/`FAIL` results and sanitized traces to a separate evidence directory. The recorded [mock run summary](../../reports/devflow-final-report/evidence/task3-v1-run-2026-12-20-002/summary.json) shows 40/40 automated checks and documents the disposable database setup, result checksums, baseline/workflow comparison and independent semantic-review command.

The evaluator's default mode uses a deterministic mock over real Business HTTP/PostgreSQL behavior, including the controlled fault scenarios. `--real-model` explicitly enables provider calls; those results must be labeled LIVE and priced only when token usage and a dated rate are known. Existing single-call live proof above is not a substitute for that 40-case run. Do not interpret mock proposal pass rates as model quality.

The 40-case live run was approved for the current reassessment, but the local `OPENAI_API_KEY` and `DEVFLOW_AI_PROVIDER_KEY` are both absent and the Docker daemon is unavailable. The run could not start because no local private credential or disposable PostgreSQL service is available. The recorded mock and single-call live evidence remain separate and are not combined into a live quality score.

The supplied provider credential was held only in a private temporary file for the live check, then removed. It is absent from source, reports and verification logs. Since it was shared in chat, rotate it before further use. The running Compose service remains unchanged and does not receive that temporary credential.

## Repeat safely

Use Python 3.13 from the AI venv, Node 24 in PATH, installed Web/Business dependencies, local Docker and a Playwright-compatible browser. These commands use a new labeled PostgreSQL container with an ephemeral localhost port. They do not touch the existing Compose database.

```bash
# From devflow-business-platform: build the API used by verification.
pnpm build

# From devflow-infrastructure: create a private test context.
../devflow-ai-core/.venv/bin/python scripts/task3-test-db.py prepare

# Real browser/API/DB test; no model calls or external provisioning.
node tests/smoke/request_actions.cjs .local/task3-test/database.json

# Opt-in billable OpenAI proof. Configure OPENAI_API_KEY locally first;
# do not paste a key into this command, source files or reports.
../devflow-ai-core/.venv/bin/python tests/smoke/live_llm.py \
  --allow-live --env-file docker/.env \
  --database-context .local/task3-test/database.json \
  --output .local/task3-verification/live-llm.json

# Remove only the container owned by this context; evidence is retained.
../devflow-ai-core/.venv/bin/python scripts/task3-test-db.py cleanup
```

The live verifier refuses to call a model without explicit `--allow-live`, uses the official OpenAI endpoint, and refuses to report success for mock output, missing persisted token usage or an incorrect final state. Select a supported reviewed model with `--model` when needed; the recorded snapshot identifies this tested run, and future runs depend on provider model availability. It uses a read-only introspection principal for usage checks and never exports raw prompts, credentials or provider error bodies.

Browser verification creates its own synthetic application/device fixtures so it can be repeated against a test context. Screenshots and local logs go under `.local/task3-verification/`. DB URLs remain only in the ignored context file with mode 0600. Never publish that context file.

For full migration checks use `scripts/test-migrations.sh` in Data Platform. For business integration tests, set V12_DATABASE_URL to the isolated business principal and run `pnpm test`; the request-action suite also accepts TASK3_TEST_ASSET_ID for a fresh test asset. Do not point these mutation tests at production.
