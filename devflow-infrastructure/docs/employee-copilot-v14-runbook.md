# Employee Copilot v14

The Employee Copilot is available at `/copilot` in the existing web workspace. The three-column chat follows `DevFlow_AI_MVP_Employee_Copilot_v14.html`, with project starter cards, persistent personal threads, sanitized Markdown, verified source previews, a context rail, feedback, and a review form for ticket drafts. Ticket Details includes Ask Copilot.

## Local setup

Run these commands from `devflow-infrastructure/docker` after generating the ordinary local `.env`. They apply an additive migration and import synthetic Copilot history without resetting existing tickets or conversations.

```sh
docker compose run --rm -T --no-deps liquibase validate
docker compose run --rm -T --no-deps liquibase update-sql
docker compose run --rm -T --no-deps liquibase update
docker compose build business-api workspace-worker ai-api web data-tools
docker compose run --rm -T --no-deps data-tools copilot --environment local
docker compose up -d --no-deps --wait business-api workspace-worker ai-api web
```

The normal `scripts/prepare-data.sh` also imports Copilot fixtures after the workspace fixtures. Data Platform owns migration `0021_employee_copilot.sql`, its integrity hash, schema inventory, and hash-pinned evaluation fixtures. Synthetic imports are restricted to local/CI/demo; repeated imports preserve existing records.

Sign in through **Explore interactive demo**, using a configured local session token. The default admin token is `synthetic-admin-token`; overridden tokens come from the ignored local environment. Database membership supplies project permissions. Email/password and SSO require a separately configured identity provider.

## Runtime and recovery

This implements the plan's bounded internal HTTP P0 transport. The API returns 202 after atomically persisting the user message, queued run and outbox event. The existing `workspace-worker` leases durable runs and invokes the authenticated Python `/internal/v1/ai/copilot/turns` endpoint; the browser polls persisted state. Model latency never holds the browser's message-submission request open.

Copilot outbox records retain the v1 event names and a numeric `schema_version: 1`, separate from the legacy workflow publisher's string `1.0` schema. There is no Copilot RabbitMQ consumer in this P0 implementation. Existing workflow execution continues through its normal RabbitMQ adapter. A future Copilot broker adapter must replace the dispatcher deliberately and prove redelivery/callback recovery before being enabled.

Python runs a bounded LangGraph through the shared model gateway, without model-accessible write tools. A restricted AI-schema checkpoint stores the input hash, scope, claim, phase and validated result. A crash resumes from a valid result or recomputes an unfinished bounded turn. Node leases expire after 90 seconds; runs allow at most three attempts. Cancellation prevents a late result from being published. Explicit retry refreshes authorized evidence and uses a new execution ID. Checkpoints expire after 24 hours.

Node authorizes tenant, project, owner and source visibility before processing, before accepting results, when reading history and when opening a citation. Ticket status and personal ticket lists come directly from business records. Source withdrawal suppresses affected historical answers. Confirming a draft uses the ordinary ticket command and, when an active binding exists, starts the published workflow in the same transaction. No binding leaves the created ticket available for the normal workflow configuration/start path. The model cannot approve, provision, deploy or make Jira writes.

Idempotency keys prevent duplicate turns and confirmed tickets; draft confirmation also checks the reviewed version and If-Match header. Drafts expire after 24 hours. Turns allow 2,500 characters, one active turn per thread, 20 turns per user/project/minute, a 10,000-token input estimate, 1,500 output tokens and bounded provider duration/concurrency. Oversize context is trimmed before admission.

## Configuration

`COPILOT_ENABLED` controls API/worker availability. Project `settings.copilot.enabled` can disable a project; `retentionDays` defaults to 30 and is clamped to 1–365, and `legalHold` prevents automatic expiry erasure. Archived threads remain readable until expiry. User deletion erases conversation bodies, drafts and feedback, preserves mandatory audit lineage and confirmed business tickets, and schedules restricted AI-checkpoint erasure after the in-flight execution window.

`AI_PROVIDER=mock` is the default. Answers are visibly **SIMULATED**, and deterministic guidance is a functional demonstration, not live model reasoning. Business ticket reads are marked separately. Live mode uses the existing `AI_PROVIDER=openai`, `OPENAI_API_KEY` and `AI_MODEL` settings plus explicitly reviewed `COPILOT_INPUT_USD_PER_MILLION` and `COPILOT_OUTPUT_USD_PER_MILLION`; missing pricing fails gateway admission. `COPILOT_MAX_COST_USD` defaults to 0.05 per turn. Secrets remain server-side. The internal URL is supplied by `COPILOT_AI_URL`; the worker requires HTTPS in production.

## Validation

The feature has 20 scenario-mapped browser tests (`CP-E2E-001` through `020`), backend authorization/idempotency/confirmation/erasure tests, Python guardrail tests, and disposable migration/role/seed contracts. Run:

```sh
# devflow-web
pnpm check
E2E_ENVIRONMENT=ui-mocked E2E_START_WEB=true pnpm exec playwright test --project=ui-chromium
# devflow-business-platform
pnpm check
# devflow-ai-core
.venv/bin/pytest -q
.venv/bin/ruff check --isolated --target-version py313 --line-length 100 --select E,F,I,UP,B,ASYNC app tests
.venv/bin/mypy --strict --python-version 3.13 app tests/evaluation
.venv/bin/python -m tests.evaluation.copilot_evaluation
# devflow-data-platform
seed/.venv/bin/pytest -q
DEVFLOW_TEST_TOOLS_IMAGE=devflow/data-tools:local bash scripts/test-migrations.sh
```

The versioned 20-case offline evaluation is explicitly mock-only. Live-provider groundedness, independent answer-quality review, production OIDC/network isolation, multi-replica load/recovery testing, streaming, exports and Jira tools remain separate release or P1/P2 work. No production deployment is implied by local installation.

## Installed local verification

The local stack was migrated through `0021`, rebuilt and started successfully. The actual database matches the canonical inventory. Browser review created synthetic ticket `INC-3001` once, started its published business workflow and returned the same ticket on repeated confirmation. API checks covered authorized source previews, project isolation, persisted conversation restoration, feedback and archive/deletion of the smoke-owned disposable thread. No existing ticket was reset.

Validation passed: 51 Chromium browser tests (including the 20 CP-E2E scenarios, v14 geometry, long-chat scrolling and reauthentication continuity), 20 web unit tests, 41 backend tests, 152 Python AI tests, 25 Data Platform tests, the disposable migration/seed/permissions contracts and the 20-case mock evaluation. Eight backend tests requiring a dedicated integration-test database remain skipped; the local end-to-end flow was exercised separately. This does not report a live-provider quality evaluation or production deployment.

Sanitized local screenshots and verification details are saved under `.local/evidence/employee-copilot-v14/`, which is ignored by Git. Tokens remain in memory; reauthentication preserves the requested thread URL.
