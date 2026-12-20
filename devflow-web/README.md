# DevFlow Web

API-backed React/TypeScript implementation of the DevFlow v12 wireframe. The default `/` workspace now requires sign-in and reads persisted project data from the Business API. Ticket creation, evidence, workflow execution, immutable artifact review, template publication, source ingestion, Jira approval, audit exports, and project administration use server requests. The backend supplies separate requester, assigned-support, approver and administrator permissions; there is no browser role switch or local-storage database in the running workspace.

## Run locally

Requires Node 24 and pnpm 10.32.1. Migrate the data platform first, then import its engineering fixtures:

```bash
# From ../devflow-data-platform; DATA_DATABASE_URL must target a local/CI/demo database.
uv run --project seed devflow-data workspace --environment local
uv run --project seed devflow-data workspace --environment local --verify
uv run --project seed devflow-data copilot --environment local
```

Start the Business API on port 4000 and its workspace worker. Both require the migrated database and `v12-workspace` capability. Configure `INTERNAL_ALLOWED_PROJECT_IDS=project-pay,project-city` on the worker. To generate labeled training drafts locally, explicitly set `AUTH_MODE=synthetic` and `WORKSPACE_EXECUTION_MODE=synthetic`. The worker defaults to disabled provider execution. See the Business Platform `.env.example` and `docs/v12-implementation.md`.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Vite proxies `/api` to `http://127.0.0.1:4000`. The username/email and password fields are prefilled with **demo@devflow.test** / **DevFlowDemo!2026**. Click **Sign in to workspace**, or edit the fields to use another configured demo account. The username **demo** also works. Demo roles are separated: demo/robin request, jamie/sam support, taylor approves, and casey administers. Self approval is blocked by the server. The form submits the username/email and password to the backend for validation; account selection alone cannot authenticate. A session-token fallback remains available in environments without synthetic demo accounts. Demo prefill is enabled only for non-production synthetic authentication. The demo password is intentionally public; configured bearer and service tokens are never included in prefill responses or the web bundle. Existing `DEV_*_TOKEN` names remain compatible and identify accounts, without assigning different roles. After successful sign-in, the user session token is stored in tab-scoped `sessionStorage`; on refresh the app revalidates it through `/api/v1/me` before showing protected routes. Logout clears the stored token. PAY/CITY use IDs `project-pay` and `project-city`. The seed contains fictional engineering training records, full Markdown runbooks and simulated connectors, not customer data.

The original v1 incident API screens remain available at `/live/tickets`. The previous local-only wireframe components and original JSON remain in the source as reference; the main router does not load their state or simulated writes.

## Employee Copilot v14

Open `/copilot` from Service Desk. The v14 responsive chat includes project-specific starter prompts, persistent personal conversations, search/archive/delete, sanitized answers, authorized source/version previews, ticket-status reads, feedback and reviewable ticket drafts. Ticket Details supplies Ask Copilot context. Explicit draft confirmation creates one ticket and starts its configured published workflow; the model cannot perform that write itself. Long conversations scroll inside the chat while preserving the composer.

Migration `0021_employee_copilot.sql`, the Business API/workspace worker and the authenticated Python Copilot endpoint are required. Local Compose supplies their configuration and defaults to visibly simulated AI. A browser refresh restores and revalidates the tab session, then returns to the same thread. See the [Copilot setup and runtime runbook](../devflow-infrastructure/docs/employee-copilot-v14-runbook.md) for provider configuration, limits, retention and the P0 internal HTTP dispatcher.

## API integration

All 85 public workspace catalog operations and the binary evidence upload endpoint have frontend entry points in `src/features/workspace/live/` and `src/features/employee-copilot/`. Requests use authenticated IDs, per-command idempotency keys, resource preconditions for edits, and exact request/hash/checklist values for review decisions. A failed command retains its key for an identical retry. Successful changes invalidate server queries; changing project scopes the current view and its cache. Lists support server cursor pagination. Runtime, jobs, reviews and action ledgers poll the API.

The workspace includes:

- Dashboard, filtered tickets, rich intake edits, evidence upload/download and related-ticket links.
- Pinned workflow steps, attempt history, server Markdown artifacts, retries, approval, rework and rejection.
- Template registry, clone, draft graph editor/canvas, validation, export, publication review and project bindings.
- Authorized knowledge search, exact document versions, answer jobs and graph capability responses.
- Source/version registration, document ingestion, publication review and revocation.
- Jira drafts from approved ticket artifacts, exact payload revisions, human approval, action ledger and reconciliation requests.
- Audit filters and background CSV exports, project settings, memberships, teams, connectors and connection tests.

Graph/vector/hybrid retrieval, grounded AI answers, live Jira and binary scanning require corresponding backend capabilities. The UI displays the API's unavailable/error response when they are unconfigured. Simulated Jira actions show SIMULATED and never invent a real issue key. Markdown is sanitized. The backend enforces authorization, immutable snapshots, explicit human decisions and current-state checks.

The operation catalog is generated from `../devflow-business-platform/contracts/workspace-v12/routes.json`:

```bash
pnpm sync:workspace-api
pnpm check:workspace-api
```

## Verification

```bash
pnpm check
pnpm test:e2e
# Also run the persisted-data flow with a seeded API and synthetic worker:
DEVFLOW_API_E2E=1 pnpm test:e2e
```

Browser tests start Vite on port 4173 unless `BASE_URL` points to a running frontend. The optional real-stack test creates its own intake, approves an immutable attempt as an independent authorized reviewer, creates and approves a Jira draft, observes simulated execution, ingests a new source version and downloads a server-generated audit export. It requires the four synthetic tokens configured as `synthetic-requester-token`, `synthetic-reviewer-token`, `synthetic-admin-token` and `synthetic-support-token` in an isolated test environment. Install Chromium once with `pnpm exec playwright install chromium`.

`src/app/` owns routing/auth/query providers, `src/features/workspace/live/` owns the integrated product screens, and `src/shared/api/` owns transport and generated operation metadata. Nginx proxies `/api`, blocks `/internal`, refreshes backend DNS, and requires writable `/tmp` for its resolver include.

## AI MVP v12

See [AI investigation and review UI](docs/ai-mvp.md) for report/rework behavior, immutable attempt comparison and verification status.

## Playwright v1 automation

The [E2E implementation guide](docs/e2e/README.md) documents the 100-case catalog, isolated actor setup, UI/integration/fault lanes, reporting, CI and pending service prerequisites. `pnpm check:e2e` validates matrix coverage; `pnpm test:e2e:list` discovers the integrated suite without starting services. Browser execution remains a separate verification step.

## Ticket details and editable action plans

Ticket Details separates Overview, Evidence, Activity and Related tickets, with the current workflow and latest events in a compact context column. Workflow Runtime provides a step navigator and focused Output, Action plan, Input and Review package sections. Technical provenance and detailed findings are available on demand.

On the current step awaiting review, authorized engineers can select **Edit action plan**, update Markdown, preview it, and save with a change summary. Saving persists an immutable human revision, supersedes the old pending review and creates a new package containing `plan.md`. Stale edits are rejected while retaining editor text. An independent authorized reviewer must approve a human revision after completing the review checklist; approved and historical attempts are read only. Original AI documents and downloads remain intact. This requires Data Platform migration `0022_workflow_plan_revisions.sql` and the two generated plan API operations.

## BPMN template designer

The workspace uses shared page gutters, card and table spacing, compact headings
and accessible controls. Dashboard lists show recent work with links to the full
queues. Template specifications and technical metadata open on demand. Project
settings are grouped into General, Members, Teams and Connectors, with creation
forms in dialogs. Contextual errors, execution modes and approval requirements
remain visible. Copilot fills the remaining workspace height and keeps its
composer available while messages scroll.

Workflow Designer embeds bpmn-js with its palette, context tools, standard
properties panel and DevFlow execution settings. The designer sits inside the
shared AI ticket system sidebar and header, with project controls and navigation
always available. It fills the remaining workspace height. Its internal layout
follows the supplied reference: a searchable **Flows** sidebar, compact tool rail,
workflow header and graph-paper canvas with floating zoom controls. The sidebar
shows actual versions and project binding status. **Edit**, **Properties** or
selecting a shape opens the inspector; **Modeling tools** exposes advanced
actions. Properties and the workflow list become drawers on small screens;
the main navigation remains accessible through the workspace menu. Project
switching respects unsaved diagram changes before changing workspace context.

**Published Versions** opens version history; workflow settings contain clone,
saved-version validation and publication review. **Start Workflow** lets you
choose an eligible ticket for the selected published project binding and checks
the binding again before starting. Template deletion is disabled because the API
does not provide it; the power icon opens status and settings.

Drafts support native modeling,
AI capability configuration, undo/redo, copy/paste, alignment, search, diagram
views, fullscreen, XML source editing, BPMN import/export and SVG export.
Published and submitted versions use a read-only viewer; clone a version to edit.

Local changes survive polling and save failures. Revision conflicts and unsaved
navigation are explicit. The backend stores XML and derives the execution graph;
publication remains limited to the existing human-reviewed runtime.
See the [BPMN integration guide](../devflow-infrastructure/docs/bpmn-template-designer.md)
for supported execution semantics, API contracts, migration behavior and tests.

## Controlled access and device actions

Access/device ticket details now include a SIMULATED action panel: prepare a catalog-backed payload, submit it, review the exact beneficiary/resource/scope/duration as a different approver, and execute as assigned support or an administrator. Revision makes the old approval unusable. The approval inbox links pending demo actions to their ticket. Controls follow server capabilities; the backend enforces the same checks for direct API requests. Migrations 0024/0025 and the explicit workspace seed are required.

See the [task3 acceptance runbook](../devflow-infrastructure/docs/task3-acceptance.md) for verified browser, database and live LLM results.
