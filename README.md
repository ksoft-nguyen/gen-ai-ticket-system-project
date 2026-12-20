# DevFlow AI — source handoff and local startup

This Git repository contains the DevFlow AI ticket system's five services, configuration
examples, contracts, seed data, and service-level READMEs. Use this page as the entry point;
the local Compose environment is the fastest way to run the integrated demo. For a clean
delivery, use a reviewed commit or checkout and exclude local `.env` files, installed
dependencies, databases, and generated build output.

## Repository map

| Directory | Responsibility | Setup details |
|---|---|---|
| [devflow-web](devflow-web/README.md) | React UI, sign-in, ticket and review screens | Node and pnpm; browser talks to Business API |
| [devflow-business-platform](devflow-business-platform/README.md) | NestJS workflow, authorization, approval and API | Node and pnpm |
| [devflow-ai-core](devflow-ai-core/README.md) | Python agents, mock/live adapters and retrieval | Python and `requirements.txt` |
| [devflow-data-platform](devflow-data-platform/README.md) | PostgreSQL schema, Liquibase, seed data and data contracts | Python and uv |
| [devflow-infrastructure](devflow-infrastructure/README.md) | Docker Compose, local Kubernetes and deployment assets | Docker Compose; local runbook and reset steps |
| [reports/devflow-final-report](reports/devflow-final-report/README.md) | Final report, current rubric reassessment and portable evidence | PDF and repository evidence |

Clone into a new directory:

```sh
git clone https://github.com/ksoft-nguyen/gen-ai-ticket-system-project.git final-project
cd final-project
```

Local `.env` files, installed dependencies, databases and generated build output are not part
of the source handoff. The committed `.env.example` files contain safe placeholders and defaults.

## Dependencies

For the integrated local stack, install Docker Engine or Docker Desktop with Docker Compose
plugin **2.20 or newer**, Python 3, and `make`. Compose builds and runs the application images;
host Node and Python package installation are only needed when developing a service directly.

| Service | Direct development runtime | Dependency manifest / install command |
|---|---|---|
| AI Core | Python 3.13 | `requirements.txt`; `python -m pip install -r requirements.txt` |
| Business Platform | Node 24, pnpm 10.32.1 | `package.json`, `pnpm-lock.yaml`; `pnpm install --frozen-lockfile` |
| Data Platform | Python 3.13, uv 0.11.8 | `seed/pyproject.toml`, `seed/uv.lock`; `uv sync --frozen --project seed` |
| Web | Node 24, pnpm 10.32.1 | `package.json`, `pnpm-lock.yaml`; `pnpm install --frozen-lockfile` |
| Infrastructure | Docker Compose 2.20+, Python 3, `make` | Compose files and scripts under `devflow-infrastructure/` |

## Sample environment configuration

Each service has an `.env.example`: [AI Core](devflow-ai-core/.env.example), [Business](devflow-business-platform/.env.example), [Data](devflow-data-platform/.env.example), [Infrastructure](devflow-infrastructure/docker/.env.example), and [Web](devflow-web/.env.example). They document local options without containing real credentials. The Web example intentionally has no browser-side identity secrets.

For the integrated Compose stack, Infrastructure is the configuration owner. `make up`
creates the ignored `devflow-infrastructure/docker/.env` on first use with local credentials
and preserves those values on later runs. You can generate it explicitly with
`./scripts/init-local-env.sh`. Do not commit or share the generated file.

## Start the complete local demo

From the repository root:

```sh
cd devflow-infrastructure
make up
```

The command prepares the local schema and synthetic seed data, builds and starts the core
services, waits for readiness, and runs the smoke flow. Open the UI at
<http://127.0.0.1:8080>. Other local endpoints and grouped startup commands are in the
[Infrastructure README](devflow-infrastructure/README.md).

## Seed data and demo accounts

Startup imports the checksum-pinned synthetic baseline, workspace fixtures, and Copilot
fixtures. The workspace includes fictional PAY/CITY projects and demo identities; it does not
contain customer records. Seed and migration ownership, environment restrictions, and
verification commands are documented in the [Data Platform README](devflow-data-platform/README.md).

The sign-in form is prefilled with `demo@devflow.test` and the public synthetic password
`DevFlowDemo!2026`. The username `demo` also works. The other seeded usernames use the same
password: `robin` (requester), `jamie` and `sam` (support), `taylor` (approver), and `casey`
(administrator). These accounts are for local/demo environments only.

## Architecture and project structure

The browser sends authenticated commands to Business Platform. Business Platform owns ticket
state, project authorization, workflow instances, review decisions and the transactional outbox.
Workers exchange durable events through RabbitMQ; AI Core returns scoped analysis and immutable
artifacts for human review. Data Platform owns database changes and canonical synthetic fixtures.
Infrastructure builds and runs the services.

```mermaid
flowchart LR
  User[Requester / approver] --> Web[devflow-web<br/>React workspace]
  Web -->|HTTPS, user token, idempotency key| API[Business API<br/>NestJS]
  API -->|transaction: ticket, workflow, review, audit| DB[(PostgreSQL<br/>business + knowledge)]
  API --> Outbox[Workspace outbox worker]
  Outbox --> MQ[(RabbitMQ)]
  MQ --> AIWorker[AI Core SDLC worker]
  AIWorker -->|signed scoped context and result| API
  API -->|scoped Copilot request| AIAPI[AI Core API<br/>FastAPI]
  AIAPI --> Model[Mock by default<br/>live provider when configured]
  AIWorker --> Retrieval[Scoped retrieval]
  Retrieval --> DB
  Retrieval --> Chroma[(Chroma)]
  Retrieval --> Neo4j[(Neo4j)]
  Data[devflow-data-platform<br/>Liquibase + seed tools] -. migrations / fixtures .-> DB
  Infra[devflow-infrastructure<br/>Compose / K3s / Terraform] -. builds and configures .-> API
  Infra -.-> Web
  Infra -.-> AIWorker
```

The main source areas are:

```text
final-project/
├── devflow-web/                 React UI, shared API client, unit and Playwright tests
├── devflow-business-platform/  API, authorization, workspace/workflow services, database adapters
├── devflow-ai-core/            FastAPI, prompts, retrieval, SDLC/Copilot workers
├── devflow-data-platform/      Liquibase, schema inventory, releases, synthetic datasets and seed CLI
├── devflow-infrastructure/     Compose, scripts, Kubernetes/Helm, Terraform, CI and smoke checks
├── reports/devflow-final-report/ PDF report, rubric reassessment and portable evidence
└── README.md                   this handoff and local startup guide
```

For implementation details, use each service README. The diagram shows service responsibilities;
the Data Platform migrations and API contracts remain authoritative for deployed tables and routes.

## Main flows and data model

### Ticket investigation and human review

After intake, a requester starts the published workflow. A scoped AI worker produces an analysis
and review package; the Business API persists the result and waits for an independent approver.

```mermaid
sequenceDiagram
  actor Requester
  participant Web as Web UI
  participant API as Business API
  participant DB as PostgreSQL
  participant Worker as Workspace worker
  participant MQ as RabbitMQ
  participant AI as AI Core worker
  Requester->>Web: Create ticket
  Web->>API: POST project ticket with Idempotency-Key
  API->>DB: Save ticket, activity and audit
  Requester->>Web: Start the published workflow
  Web->>API: POST ticket workflow-instances with Idempotency-Key
  API->>DB: Persist template version instance step attempt and outbox event
  Worker->>DB: Claim and publish outbox event
  Worker->>MQ: workflow.step.requested.v2
  MQ->>AI: Deliver scoped attempt command
  AI->>API: Read signed attempt context
  AI->>AI: Retrieve scoped evidence and create schema-bound analysis
  AI->>API: Submit immutable result and artifacts
  API->>DB: Save result hash and pending review
  Web->>API: Read ticket, attempt and review package
  API-->>Web: WAITING_REVIEW with input/output/review artifacts
```

### Independent approval, rework and Copilot

The backend checks membership, reviewer independence, review version, target hash and checklist.
Requester self-review is rejected. A rework decision preserves the old attempt and queues a new
one; approval advances the workflow. Employee Copilot uses project-scoped context and citations;
its ticket draft is created only after the user confirms it.

```mermaid
sequenceDiagram
  actor Requester
  actor Approver
  participant Web as Web UI
  participant API as Business API
  participant DB as PostgreSQL
  Requester->>Web: Open own review package
  Requester->>API: Submit decision as requester
  API-->>Requester: 403 REVIEW_FORBIDDEN
  Approver->>Web: Review exact package and checklist
  Web->>API: Submit decision + version/hash/checklist
  API->>DB: Verify independent approver and current target
  alt Request rework
    API->>DB: Record feedback keep old result and queue new attempt
    API-->>Web: REWORK_REQUESTED
  else Approve
    API->>DB: Record approval and advance workflow
    API-->>Web: APPROVED
  end
```

The compact ERD below shows the main relational path. It is an orientation aid, not a substitute
for the full schema, composite scope constraints or migration history.

```mermaid
erDiagram
  USERS ||--o{ MEMBERSHIPS : joins
  PROJECTS ||--o{ MEMBERSHIPS : scopes
  USERS ||--o{ TICKETS : requests
  PROJECTS ||--o{ TICKETS : contains
  TICKETS ||--o| WORKFLOW_INSTANCES : starts
  WORKFLOW_TEMPLATE_VERSIONS ||--o{ WORKFLOW_INSTANCES : pins
  WORKFLOW_INSTANCES ||--|{ WORKFLOW_STEPS : contains
  WORKFLOW_STEPS ||--o{ WORKFLOW_STEP_ATTEMPTS : retries
  WORKFLOW_STEP_ATTEMPTS ||--o{ WORKFLOW_ARTIFACTS : emits
  WORKFLOW_STEP_ATTEMPTS ||--o{ REVIEW_REQUESTS : submits
  REVIEW_REQUESTS ||--o| REVIEW_DECISIONS : records
  WORKFLOW_ARTIFACTS ||--o{ ARTIFACT_CITATIONS : cites
  CHUNKS ||--o{ ARTIFACT_CITATIONS : supports
```

### UI evidence by main flow

These portable screenshots show synthetic workspace states for the main flows described above.
They are UI evidence, not Playwright results or proof of live-model quality. Capture details and
limitations are documented in [UI evidence](reports/devflow-final-report/evidence/ui/README.md).

| Main flow | Screens |
|---|---|
| Ticket intake and triage | [Ticket list](reports/devflow-final-report/evidence/ui/tickets.png) · [Ticket detail](reports/devflow-final-report/evidence/ui/ticket-detail.png) |
| Workflow execution and independent review | [Workflow runtime](reports/devflow-final-report/evidence/ui/workflow-runtime.png) · [Approval package](reports/devflow-final-report/evidence/ui/approval-package.png) |
| Employee Copilot | [Copilot workspace](reports/devflow-final-report/evidence/ui/employee-copilot.png) |

<details open>
<summary>Main-flow screenshots (click to collapse)</summary>

**Ticket intake and triage**

![Ticket list with the create-ticket entry point](reports/devflow-final-report/evidence/ui/tickets.png)

![Ticket detail with status, assessment and workflow summary](reports/devflow-final-report/evidence/ui/ticket-detail.png)

**Workflow execution and independent review**

![Workflow runtime with the current step, output and review action](reports/devflow-final-report/evidence/ui/workflow-runtime.png)

![Pending human review package with its decision checklist](reports/devflow-final-report/evidence/ui/approval-package.png)

**Employee Copilot**

![Project-scoped Employee Copilot workspace](reports/devflow-final-report/evidence/ui/employee-copilot.png)

</details>

## Automated testing

`make up` runs the local integration smoke after the stack is healthy. It exercises the v12
project-pay workflow with synthetic input, including auth and scope checks, duplicate-result
handling, requester self-review denial, incomplete-checklist rejection, reviewer rework, stale
review rejection, immutable attempt history and approval. The verified run is recorded in
[make-up evidence](reports/devflow-final-report/evidence/make-up-2026-12-20.json). The default
local AI provider is mock; this smoke does not establish live-model quality.

The Web repository also has a 100-ID Playwright case matrix. UI-mocked tests check browser
controls and response handling; real-stack integration cases require the isolated environment
manifest and independently configured actors documented in the [E2E guide](devflow-web/docs/e2e/README.md).
Discovery is not a passing runtime result.

From `devflow-infrastructure/`:

```sh
make playwright-ui                 # Open mocked UI tests; click Run all in the Playwright UI
make playwright-list               # List integration cases without running them
make playwright-ui-integration     # Open the real-stack suite against a prepared E2E environment
make playwright-test               # Run the configured Chromium P0 gate
```

The integration commands require the E2E environment and actor settings; they do not provision
or reset the stack. `make up` runs the API/workflow smoke, not the Playwright suite. See the
[Infrastructure README](devflow-infrastructure/README.md#playwright-web-ui) for setup and
environment controls.

## Stop and reset local data

`make down` stops and removes the Compose containers and network while preserving data volumes.
To reset the complete local demo to its seeded state, run the following from
`devflow-infrastructure`:

```sh
docker compose --env-file docker/.env -f docker/compose.yaml down --volumes --remove-orphans
make up
```

The first command deletes this Compose project's local data volumes; use it only when those
local records can be discarded. `make up` recreates the database and reapplies the synthetic
seed. To remove only records owned by the relational baseline seed, use the guarded local-only
command below; it refuses to delete records that were changed after seeding:

```sh
./scripts/data-command.sh run --rm data-tools seed reset \
  --environment local --manifest synthetic-baseline-v1
```

That targeted command does not reset the workspace or Copilot fixtures. See the
[Infrastructure data operations](devflow-infrastructure/README.md#data-operations) and
[Data Platform seed tooling](devflow-data-platform/README.md#seed-tooling) for details.

## Data and deployment boundaries

API and event contracts remain with their producers. Apps do not migrate schemas or seed
canonical data. Local initialization does not create AWS resources, call a live LLM, or write
to Jira. Live providers and cloud infrastructure require separate operator configuration.
