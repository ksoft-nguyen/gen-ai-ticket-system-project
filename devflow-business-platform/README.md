# DevFlow Business Platform

Owns tickets, business workflows, authorization, human review decisions and integration
commands. One NestJS application shares business logic with its worker entrypoints.
Database migrations and canonical seed data belong to `devflow-data-platform`.

## Structure

- `src/main.ts` and `src/app.module.ts`: API startup and dependency wiring.
- `src/api/`: HTTP controllers, authentication, Swagger and evidence storage.
- `src/workflow/`: incident workflow rules, tickets and human review decisions.
- `src/workspace/`: project workspace operations, editable action plans and employee Copilot.
- `src/database/`: TypeORM data source, entity mappings, workspace/workflow stores and outbox leases.
- `src/contracts/`: runtime request, response and message schemas.
- `src/workers/`: workflow, workspace and disabled Jira process entrypoints, plus the broker adapter.
- `scripts/`: architecture checks and read-only DB compatibility.
- `tests/`: essential workflow, approval, isolation and idempotency regressions.

There is one `package.json`, lockfile, TypeScript configuration and Dockerfile.
Imports point directly to the owning file. There are no internal workspace packages,
barrel wrappers or per-folder build manifests. Keep related code together; add a
folder only when it represents a distinct responsibility.

## Develop

Requires Node 24 and pnpm 10.32.1.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm check
```

`pnpm test` builds first so HTTP tests exercise Nest's compiled decorator metadata.
`pnpm start`, `pnpm start:worker` and `pnpm start:workspace-worker` run the compiled
entrypoints. `pnpm contracts:export` refreshes the frontend's workspace catalog.
The root Dockerfile provides `api`, `workflow-worker`, `workspace-worker`,
`jira-worker` and read-only `tooling` targets; Compose selects the matching target.

For the integrated local stack, run `../devflow-infrastructure/scripts/compose-up.sh`.
To run on the host, configure `.env.example` values as environment variables, then use
`pnpm dev` or `pnpm dev:worker`. The API defaults to port 4000; give host workers a distinct
`PORT`. Default Compose database/broker endpoints are private to its network.

Swagger UI is at http://127.0.0.1:4000/docs and the live OpenAPI document is at
http://127.0.0.1:4000/openapi.json. It covers health, session, tickets, review decisions,
Markdown artifacts and internal AI callbacks, with schemas derived from the runtime Zod models.
Use **Authorize** and enter `DEV_REQUESTER_TOKEN` or `DEV_REVIEWER_TOKEN` under `userBearer`;
use `INTERNAL_SERVICE_TOKEN` under `internalBearer` for internal endpoints. Enter the token
without the `Bearer` prefix. Credentials are configured in the environment; docs never embed
them or persist them across browser sessions. Try it out invokes the real API, including writes.
Health checks are public; protected operations enforce their existing authentication and scope rules.

TypeORM 1.1 uses the PostgreSQL driver and explicit `EntitySchema` mappings in
`src/database/entities.ts`. The application initializes one pooled `DataSource`
through Nest dependency injection and closes it through Nest's shutdown hook.
Workers initialize and close their own process-local pools. There is no generated
database client or generation step: `pnpm build` compiles the application directly.

`pnpm test:db-contract` checks mapped column names, SQL types, nullability and lengths
using the read-only database principal. `synchronize`, `migrationsRun`, `dropSchema`
and automatic extension installation are disabled. Runtime readiness
requires `data-v0.1.0`. Human approvals remain authoritative here; AI results are proposals.
The supplied synthetic authentication and disabled Jira writes are local baseline capabilities.

## V12 workspace API

The [implementation notes](docs/v12-implementation.md) describe the expanded API,
configuration and remaining deployment prerequisites. All database definitions
remain in Data Platform. TypeORM maps the existing PostgreSQL tables and views;
application code never runs DDL. Bound query parameters, scoped advisory locks,
transaction rollbacks, optimistic revisions and outbox claim identities preserve
the existing concurrency and idempotency behavior.

The API exposes the plan's project/ticket, multi-step runtime, approval inbox,
template designer/publication, source governance, knowledge, Jira draft, audit and
administration routes. `GET /projects/{projectId}/tickets/{ticketId}` supplies rich
intake details; the original incident endpoints remain available as legacy adapters.

After applying Data Platform migrations and importing its explicit `workspace`
fixtures, run the API and the additional worker with the same scoped configuration:

```bash
pnpm dev
pnpm dev:workspace-worker
```

`INTERNAL_ALLOWED_PROJECT_IDS=demo-sdlc,project-pay,project-city` enables the sample
projects. `WORKSPACE_EXECUTION_MODE=synthetic` enables clearly labeled synthetic
step outputs for local testing only. The default `disabled` mode fails AI steps
unless `AI_STEP_URL` is configured. The original workflow worker still handles v1
broker messages; it excludes v2 envelopes owned by the workspace worker.

New mutation routes require `Idempotency-Key`; mutable-resource updates also require
`If-Match`. Use `GET /me` and resource capabilities instead of trusting client role
selectors. Set `AUTH_MODE=oidc`, issuer, audience and a fixed HTTPS JWKS URL for
verified RS256 identities. Provision the matching tenant-local user directory and
project memberships before sign-in. Synthetic auth cannot run in production.

Run database integration tests against an isolated migrated/seeded database:

```bash
V12_DATABASE_URL=postgresql://... pnpm test
```

Without `V12_DATABASE_URL`, integration tests skip explicitly. Unit and legacy HTTP
documentation tests still run. Do not point integration tests at a production database.

The root `contracts/` directory contains producer-owned JSON consumed by
`devflow-web` contract synchronization. `scripts/` contains the contract exporter,
architecture guard and read-only database checker used by package commands and
the infrastructure tooling image. `docs/` contains linked setup and runtime
guidance. These directories are required; disposable local evidence, obsolete
database tooling and redundant root configuration files have been removed.

## AI MVP v12

See [AI MVP authorization and runtime boundary](docs/ai-mvp.md) for the broker outbox, scoped tools, evidence reauthorization, result/rework rules and pending integration verification.

## BPMN workflow templates

The designer saves BPMN 2.0 XML through `templateBpmn`, `saveBpmn` and
`validateBpmn`. XML and the server-derived runtime graph share the existing
versioned JSONB definition, transaction, revision preconditions and review hash.
Legacy JSON versions remain readable and unchanged until a draft is explicitly
saved as BPMN. Full BPMN models can be authored as drafts; publication, approval
and runtime start enforce `devflow-reviewed-v1` compatibility. See the
[BPMN integration guide](../devflow-infrastructure/docs/bpmn-template-designer.md).

### User permissions and local login

Apply migrations `0024_task3_authorization.sql` and `0025_demo_request_actions.sql` before deploying these API/worker versions. Existing `USER` memberships become `REQUESTER`; the explicit local/CI/demo workspace seed provisions six synthetic accounts with separate requester, support, approver and administrator permissions. Unknown production accounts are never automatically promoted.

Requesters read their own tickets. Support reads tickets assigned to a team they belong to. Approvers and administrators can inspect project tickets; approvers cannot edit other requesters' intake or action payloads. Only administrators manage membership, assignments and governed configuration. Review decisions require an independent approver, including for administrator-owned requests and human plan revisions. Client role/tenant/beneficiary declarations cannot grant permission.

Synthetic username/password login remains available only outside production. Accounts `demo` and `robin` are requesters, `jamie` and `sam` are support, `taylor` is an approver, and `casey` is an administrator after explicit workspace seeding. The intentionally public demo password remains `DevFlowDemo!2026`. Configured bearer and service credentials are never returned by the prefill endpoint.

### Demo access and device execution

`src/workspace/request-actions.ts` owns a separate, exact-payload action review. Its routes support draft, immutable revision, submission, independent approval/rejection and idempotent execution. The target user is always the ticket requester. Application roles/scopes/durations are checked against the demo catalog; devices must still be available at execution. Only assigned support or an administrator executes. Each action creates at most one durable execution, and one actual grant or allocation in the demo database. All outcomes are labeled `SIMULATED`; no external account or device is changed.

Approval binds the current revision and hash. Revision requires `If-Match`, supersedes prior approval and returns to draft. Execution rechecks approver/beneficiary membership, expiry and the current payload inside the project transaction. PostgreSQL adds immutable records, unique effect keys, scope foreign keys and independent-approval/payload guards. The existing AI-output/Jira review gates also reject self approval.

See [task3 implementation and verification](../devflow-infrastructure/docs/task3-acceptance.md) for endpoints, migration/cutover instructions, all test results and the real OpenAI workflow proof.
