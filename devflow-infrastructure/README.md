# DevFlow Infrastructure

Owns local orchestration, Kubernetes manifests, infrastructure configuration and release
pipelines for the five sibling repositories. Data Platform owns database schema, bootstrap
policy and canonical datasets; application repositories own runtime source and contracts.

## Local environment

Keep all five services under the `final-project` source repository. Docker Engine or Docker
Desktop with the Compose plugin 2.20+, Python 3, and `make` are required for the integrated
local stack. The Compose build installs each service's locked runtime dependencies in its
container; direct service development also needs Node 24 with pnpm 10.32.1 for Business/Web,
Python 3.13 for AI/Data, and uv 0.11.8 for Data. Each service README names its dependency file.

`docker/compose.yaml` includes service groups from the same directory:

| File | Services |
| --- | --- |
| `compose.dependencies.yaml` | PostgreSQL, RabbitMQ, private S3 object storage and persistent volumes |
| `compose.business.yaml` | Business API, workflow worker, workspace outbox worker and optional Jira worker |
| `compose.ai.yaml` | AI API, legacy AI worker, durable SDLC worker and ingestion worker |
| `compose.web.yaml` | Web UI |
| `compose.data.yaml` | Database bootstrap, seed tools, Liquibase and database compatibility check |

Use `compose.yaml` as the entry point so cross-group dependencies resolve together.
The `migration` profile enables data operations; `extensions` enables the optional Jira worker.
Existing startup and data commands use these groups automatically.

The root `Makefile` wraps Docker commands by group. Run `make help` for all commands:

```bash
make up                         # Prepare data, build/start the stack, run smoke checks
make up GROUP=business           # Prepare data, start Business services and dependencies
make up GROUP=ai                 # Prepare data, start AI services and dependencies
make up GROUP=web                # Prepare data, start Web and dependencies
make up GROUP=dependencies       # Start PostgreSQL, RabbitMQ and object storage
make up GROUP=data               # Run ordered bootstrap, migrations and seed operations
make up GROUP=extensions         # Start optional Jira worker
make build GROUP=business
make logs GROUP=ai TAIL=200
make ps
make restart GROUP=business
make stop GROUP=ai
make down GROUP=web              # Remove only Web containers
make down                       # Remove stack containers and network; retain volumes
make check
```

`GROUP=all` is the default and selects the core runtime services. Optional workers
use `GROUP=extensions`; one-shot jobs use `GROUP=data`. Group startup includes required
Compose dependencies, while build, stop, restart, logs and removal select only that group.
Rerun one-shot data operations with `make up GROUP=data` rather than `make restart`.
Use `make up ADOPT_LEGACY=1` for verified adoption of a pre-Liquibase database.
`make data-status`, `make data-validate`, `make data-preview` and `make data-verify`
run disposable jobs against an already initialized, running database.

```bash
./scripts/preflight.sh
./scripts/compose-up.sh
# Web: http://127.0.0.1:8080 — select Requester or Reviewer.
# API: http://127.0.0.1:4000
# Business Swagger: http://127.0.0.1:4000/docs
# AI Swagger: http://127.0.0.1:8000/docs
# RabbitMQ management: http://127.0.0.1:15672
```

Startup prepares the data release, builds applications and checks the synthetic review flow.
`docker/.env` is generated with distinct credentials and preserved on subsequent runs.
Published ports bind to loopback. PostgreSQL is available to desktop clients at
`127.0.0.1:5432` (override with `POSTGRES_PORT` in `docker/.env`). In DBeaver, use
database `devflow`, user `devflow_admin`, and the `LOCAL_POSTGRES_PASSWORD` value
from `docker/.env`, with SSL disabled. The hostname `postgres` is for containers
on the Compose network; desktop clients must use `127.0.0.1`. AMQP stays inside
the Compose network.
Business and AI publish live OpenAPI documents at `/openapi.json`. Their Swagger UIs
use separate user and service bearer authorization. Set `AI_API_PORT` in `docker/.env`
to override the AI API's host port (default 8000).

### Environment examples, seed data, and demo accounts

The safe Infrastructure template is [`docker/.env.example`](docker/.env.example). The sibling
services also provide `.env.example` files for standalone development. For the integrated
stack, `make up` runs `scripts/init-local-env.sh`, which creates the ignored
`docker/.env` with distinct local credentials and mode `0600`; reruns preserve existing
values. You can run that script yourself before startup. Do not commit or share `docker/.env`.

`make up` runs the ordered bootstrap, Liquibase migrations and guarded synthetic seeds before
the services start. It loads the checksum-pinned relational baseline, PAY/CITY workspace
fixtures and Copilot fixtures. Data and seed ownership belongs to the Data Platform; its
[README](../devflow-data-platform/README.md) lists fixture contents and CLI restrictions.

After service health checks pass, `make up` invokes `scripts/smoke-test.sh`, which runs
[`tests/smoke/incident_flow.py`](tests/smoke/incident_flow.py) against the workspace v12
workflow in `project-pay`. It creates one synthetic ticket, starts a workflow, and checks
requester/reviewer authorization, checklist validation, duplicate result handling, rework,
stale review rejection, immutable attempt history and approval. The requester must receive
`403` when attempting self-review; the seeded reviewer is an approver in this project. The
backend authorization policy remains unchanged. Each run leaves its synthetic ticket in the
local database.

The generated local configuration uses the mock AI provider by default. The smoke checks the
local workflow contract and human-review boundary; it does not measure live-model quality or
write to Jira. Repeat the same check against an already running stack with `make smoke`. The
verified 20 December 2026 run is summarized in the [report evidence](../reports/devflow-final-report/evidence/make-up-2026-12-20.json).

In the local synthetic login, `demo@devflow.test` (or username `demo`) uses the public demo
password `DevFlowDemo!2026`. The seeded usernames `demo` and `robin` are requesters, `jamie`
and `sam` are support, `taylor` is an approver, and `casey` is an administrator. The form is
prefilled with the demo identity. Synthetic credentials are for local/demo use only and are
not enabled for production.

### Reset local data

`make down` removes the stack containers and network but retains volumes. For a fresh local
database and seed, run this from the Infrastructure directory:

```bash
docker compose --env-file docker/.env -f docker/compose.yaml down --volumes --remove-orphans
make up
```

The first command deletes this Compose project's PostgreSQL, broker, and object-storage
volumes. Run it only when the local records can be discarded. The next `make up` rebuilds the
database and imports the synthetic fixtures again.

The relational baseline also supports a guarded, local-only targeted reset:

```bash
./scripts/data-command.sh run --rm data-tools seed reset \
  --environment local --manifest synthetic-baseline-v1
```

This removes only records owned by `synthetic-baseline-v1` and refuses to delete changed or
unowned records. It does not reset the workspace or Copilot fixtures. Those fixtures expose
repeatable apply/verify operations; use the full disposable-stack reset above to restore all
local seed data.

## Local Kubernetes with K3s, Helm and K9s

The separate local Kubernetes profile runs K3s in Docker through k3d. It uses an isolated
`.local/kubernetes/kubeconfig.yaml`, the `devflow-local` namespace and its own named volumes;
it does not change the active kubectl context or reuse the Compose database. Compose remains
the quickest default for daily development. The Kubernetes profile builds/imports local images,
installs dependencies, initializes the database, then deploys the applications with Helm.

The local data services include persistent Chroma (`127.0.0.1:8002`) for embeddings and
Neo4j (`127.0.0.1:7474` Browser, `127.0.0.1:7687` Bolt) for the curated engineering graph.
Credentials are generated into the ignored `docker/.env`; do not commit or print that file.
The AI ingestion worker projects published chunks into Chroma. AI Core loads the versioned
synthetic graph fixture into Neo4j and exposes the scoped `/internal/v1/graph/neighbors`
query for dependency and ownership lookups. Kubernetes forwards are available through
`make k8s-forward K8S_SERVICE=chroma`, `K8S_SERVICE=neo4j`, or `K8S_SERVICE=neo4j-browser`.

On macOS with Docker Desktop running, use:

```bash
make k8s-tools                 # Install pinned kubectl, Helm, k3d and K9s under .tools/bin
export PATH="$PWD/.tools/bin:$PATH"
make k8s-check                 # Check chart rendering and local safety boundaries
make k8s-up                    # Build, create cluster, import images, deploy and smoke-test
make k8s-status
make k8s-ui                    # Open http://127.0.0.1:8081
```

Use `make k8s-test` to repeat the in-cluster workflow review check, `make k8s-k9s` to inspect
the namespace in K9s read-only mode, and `make k8s-backup` to save a private database dump.
`make k8s-stop` and `make k8s-start` preserve the K3s cluster and its data. This local profile
uses synthetic authentication and mock AI and is for development only. The detailed setup,
port-forward map, troubleshooting, backup and cleanup steps are in the [local Docker and
Kubernetes runbook](../../plans/DevFlow_Infrastructure_Local_Docker_Kubernetes_K3s_Helm_K9s_Runbook_v1.md).

## AWS cloud deployment

The AWS Terraform environment provisions the two-VPC EKS architecture, private PostgreSQL and
RabbitMQ, ECR/S3/EFS, edge delivery, Pod Identity, SSM-only Jenkins and KMS-backed storage.
Pinned Helm profiles install the DevFlow workloads and private self-hosted observability stack.
The complete bootstrap, staged apply, secret contract, migration, ALB/CloudFront, frontend
publish and operational procedure is in the [AWS cloud deployment runbook](docs/aws-cloud-native-runbook.md).
This profile is separate from Compose and local K3s; AWS scripts are operator-run and are not
invoked by local startup.

For an existing database created before Liquibase:

```bash
./scripts/compose-up.sh --adopt-legacy
```

Adoption requires exact legacy catalog parity, stops writers and saves a private backup under
`.local/backups` before applying additive changes. Retain credentials, backups and volumes.

```bash
# Optional Jira and ingestion worker extensions:
docker compose --project-directory docker --profile extensions up -d --build
# Stop applications without deleting stored data:
docker compose --project-directory docker down
```

## Playwright web UI

Run these commands from this repository with Node 24, pnpm 10.32.1, installed
`devflow-web` dependencies and matching Playwright browser binaries:

```bash
make playwright-ui                 # Open the interactive UI with mocked UI tests
make playwright-ui-integration     # Open the 100-case real-stack suite
make playwright-report             # Open the most recent generated HTML report
make playwright-list               # Discover cases without starting services
make playwright-test               # Run the integrated P0 release gate
make demo-workflow DEMO_SLOW_MO=1200 DEMO_PAUSE_MS=3000  # Live AI analysis + workflow + review history
make demo-copilot DEMO_SLOW_MO=1200 DEMO_PAUSE_MS=3000   # Live Copilot + workflow + cited Q&A
```

Both targets use OpenAI by default (`DEMO_LIVE=1`) and can incur provider charges. Configure a rotated key only in ignored `docker/.env`, then recreate `business-api`, `ai-api` and `ai-sdlc-worker` so their provider mode is live. The demo runner verifies the configured provider and key presence without printing the key; it does not start, restart or allocate ports. Use `DEMO_LIVE=0` only against a stack configured for mock mode.

`make playwright` is an alias for `make playwright-ui`. The UI opens at
`http://127.0.0.1:8082`; click a test or **Run all** to execute it. Mocked UI mode
starts Vite at `http://127.0.0.1:4173` and requires no Docker stack. Reports use
`http://127.0.0.1:9323`. Keep the command running while using either web interface;
press Ctrl+C to stop it.

```bash
make playwright-ui PLAYWRIGHT_BROWSER=firefox PLAYWRIGHT_UI_PORT=8083
make playwright-report PLAYWRIGHT_REPORT_PORT=9324
make playwright-ui-integration PLAYWRIGHT_ENVIRONMENT=fault-injection
make playwright-list WEB_ROOT=/absolute/path/to/devflow-web
```

Integration commands use an already running isolated stack and exported
`E2E_ENV_MANIFEST`, `E2E_ACTORS_FILE`, actor credentials and other E2E settings.
Enable `E2E_ALLOW_TEST_MUTATIONS=true` only for the configured isolated test target.
The interactive UI permits selecting individual cases; `playwright-test` applies
the P0 release gate. See the [web E2E guide](../devflow-web/docs/e2e/README.md) for
setup, scoped accounts and currently blocked service prerequisites. Environment
files and credentials are not loaded automatically by these Makefile commands.

The two `demo-*` targets use the already-running Compose project `devflow-local`
and its existing Web port 8080. They do not start, build, restart or stop any
container, allocate a host port, or reset the database. A host lock serializes
the two runs. Each opens a headed browser with 1000 ms action slowdown and
2500 ms pauses between named stages. Override `DEMO_PROJECT` if your running
stack has another supported Compose project name, and override `DEMO_SLOW_MO`
or `DEMO_PAUSE_MS` to change timing. Demo tickets and conversation records are
written to the current stack and remain there for review.

## Data operations

The migration profile runs disposable bootstrap, Liquibase, seed and compatibility jobs.
Applications never receive migration credentials. Prepare data before starting apps manually.

```bash
./scripts/prepare-data.sh
./scripts/data-command.sh run --rm liquibase validate
./scripts/data-command.sh run --rm liquibase update-sql
./scripts/data-command.sh run --rm liquibase status
./scripts/data-command.sh run --rm data-tools seed verify --environment local --manifest synthetic-baseline-v1
```

## Checks and release configuration

```bash
./scripts/smoke-test.sh          # API, review, rework and approval
./scripts/integration-test.sh   # Replay, worker restart and database isolation
./scripts/test-data-platform.sh # Isolated migration, seed and privilege regressions
./scripts/validate-iac.sh        # Terraform, Helm, Ansible and boundary checks
```

The IaC check requires Terraform 1.14+, Helm 4.3.1, Ansible and ansible-lint. The Terraform
environment provisions AWS resources when explicitly planned and applied. Helm applications
and the migration Job remain disabled in the default profile; the AWS profile requires verified
image digests, runtime secrets and a matching data release. AWS scripts are operator-run and
are not invoked by local checks or startup.

`jenkins/` defines per-repository validation and packaging pipelines. Shared deployment requires
reviewed commits, registry artifacts, image scans/signatures, private networking, managed
authentication/secrets, database backup and target approval.

`scripts/verify-data-release.py` checks the data artifact against an explicit required release:

```bash
python3 scripts/verify-data-release.py --data-manifest /path/to/release.json --required-release data-v0.1.0
```

Runtime code never imports a sibling repository.

For recovery, retain message IDs and attempt identities, repair the cause before replay, and
preserve immutable results and review hashes. Check data compatibility before rolling back
application images; validate database restores in an isolated environment.

## AI MVP implementation

See [AI MVP runtime and verification](docs/ai-mvp-runbook.md) for provider flags, the eleven-run reproduction command, failure handling and pending integration checks. The default local stack uses explicitly labeled mock inference and synthetic vectors.

## Task3 authorization and execution verification

See [task3 implementation and acceptance](docs/task3-acceptance.md) for the forward migrations, separated demo roles, exact-payload demo actions, isolated DB/browser checks and live OpenAI proof. The [40-case Task 3 evaluator](../devflow-data-platform/datasets/evaluation/task3-v1/README.md) documents its disposable-database command and redacted result/trace outputs. `scripts/task3-test-db.py` prepares a disposable labeled database; `tests/smoke/request_actions.cjs` verifies both business effects in a real browser; `tests/smoke/live_llm.py` requires explicit opt-in and a locally configured provider key. These commands do not migrate or restart the running Compose database.
