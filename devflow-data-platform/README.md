# DevFlow Data Platform

Owns persisted PostgreSQL schemas, Liquibase history, canonical datasets and data-release
contracts. Infrastructure runs migrations and seed operations; applications consume the
installed `data-v0.1.0` schema through separate restricted database roles.

| Folder | Responsibility |
| --- | --- |
| `liquibase/` | PostgreSQL changesets and pinned migration image |
| `seed/` | Role bootstrap, schema checks and guarded dataset CLI |
| `datasets/` | Synthetic/reference/golden assets, manifests and release pins |
| `schemas/` | Dataset/release JSON Schemas, relational catalog snapshots and graph/lakehouse definitions |
| `releases/` | Immutable changelog checksums and migration toolchain pins |
| `scripts/` | Validation, release packaging and database regression checks |
| `tests/` | Dataset, migration and database permissions regression checks |

## Local initialization

Keep the five repositories as siblings and use Infrastructure:

```bash
cd ../devflow-infrastructure
./scripts/compose-up.sh
./scripts/data-command.sh run --rm liquibase status
```

For an existing pre-Liquibase local database, pass `--adopt-legacy` to `compose-up.sh`.
The adoption path verifies schema parity and takes a backup before adopting its history.
Migrations and dataset seeding are separate operations; application roles cannot perform DDL.
Released SQL and changelog identities must remain unchanged; add forward changesets.

## Seed tooling

Requires Python 3.13 and uv 0.11.8:

```bash
uv sync --frozen --project seed
./scripts/validate-changelog.sh
./scripts/validate-datasets.sh
```

The CLI exposes `seed validate|apply|verify|reset --manifest <name>` through
`uv run --project seed devflow-data`. Mutations require `DATA_DATABASE_URL` and
`--environment local|ci|demo`; reset permits only local/ci and preserves changed or
preexisting rows. Canonical assets include 6 users, 2 projects, 60 tickets, 12 articles,
workflow templates, an engineering graph and 40 authored evaluation scenarios.

## Verification and release

```bash
uv run --project seed ruff check seed/devflow_data tests
uv run --project seed ruff format --check seed/devflow_data tests
(cd seed && uv run mypy && uv run pytest -q)
./scripts/test-migrations.sh
```

The Docker regression harness uses an isolated disposable database to check fresh/repeat
migrations, upgrades, seed idempotency, permissions, vector access, checksums and locking.
`scripts/create-release-manifest.py` packages checksums with an actual migration image digest
and source revision. Neo4j execution, vendor checkpoints and cloud promotion remain disabled.

## V12 additive data capability

Changesets `0012`–`0019` implement the target model in
`../plans/DevFlow_AI_v12_ERD_Data_Model_API_Plan.md`: rich ticket intake/evidence,
project teams, versioned definitions and bindings, runtime steps/attempts/artifacts,
typed human review, governed source/document versions, Jira payload revisions,
action/job ledgers and append-only audit. Existing text IDs, legacy payloads and
artifact hashes are retained. Prior SQL changesets are unchanged; the released root
changelog prefix is checked separately so new includes can be appended safely.

The baseline `data-v0.1.0` compatibility marker is retained for the sibling AI service.
The new API and worker additionally require `db_migration.schema_capabilities` to
contain `v12-workspace` and `unified-user-role-v1`. Promote the baseline release only as a coordinated deployment
across all consumers. `schemas/relational/current-inventory.json` is generated from
an actually migrated PostgreSQL database; TypeORM mappings are checked against it.

After migrating, import the explicit, checksum-pinned wireframe dataset with the
restricted seed principal:

```bash
# DATA_DATABASE_URL must target an isolated local/CI/demo database.
uv run --project seed devflow-data workspace --environment local
uv run --project seed devflow-data workspace --environment local --verify
```

This adds PAY/CITY under internal IDs `project-pay`/`project-city`, four demo
identities/roles, project-scoped copies of the eight templates, category bindings,
25 rich intake tickets (including component, urgency, affected users, build and UTC first-observed time), their sanitized evidence, related-ticket links, intake activity and import audit entries. Version 2 includes 13 full Markdown engineering documents in eight approved starter collections and four SIMULATED connectors (Jira and Documents per project). No private/customer records or provider credentials are included. The import is repeatable and preserves existing rows. It does not fabricate
runtime results or human approvals. New intake tickets remain OPEN until the API starts
a workflow. The fixture manifest is at `datasets/synthetic/v12-wireframe/manifest.json`.

`workspace --environment prod` is rejected before looking up database credentials.
Historical evidence is immutable; resetting fixtures with references to accepted
workflow/approval records requires an explicit archival procedure, rather than deleting
those records to make reset succeed.

The full documents are pinned separately in `datasets/synthetic/v12-wireframe/articles.json`. Importing v2 after the original summary-only fixture creates new immutable document/source versions and retires only the matching v1 fixture publications. User-modified tickets and revoked v2 publications remain untouched. `workspace --verify` checks persisted fixture coverage without resetting user work.

The frontend uses these project IDs through the Business API. Configure the API’s `DEV_REQUESTER_TOKEN` / `DEV_REVIEWER_TOKEN`, and optionally `DEV_ADMIN_TOKEN` / `DEV_SUPPORT_TOKEN`, for the seeded identities. Run `devflow-business-platform`’s workspace worker with `INTERNAL_ALLOWED_PROJECT_IDS=project-pay,project-city`. Set `WORKSPACE_EXECUTION_MODE=synthetic` explicitly for local generated training drafts; the default disabled mode reports missing providers. Jira connections remain simulated.

## AI MVP v12

See [AI MVP canonical data and contracts](docs/ai-mvp.md) for migration 0020, the expanded synthetic corpus, the frozen evaluation split and pending database verification.

Migration `0023_unified_user_role.sql` remains unchanged as released history. Forward changeset `0024_task3_authorization.sql` replaces its broad role with REQUESTER/SUPPORT_ENGINEER/APPROVER/ADMIN and rejects new self-approval decisions. Unknown USER memberships become REQUESTER. `0025_demo_request_actions.sql` adds the synthetic catalog, immutable payload revisions and approvals, one-time execution ledger, demo grants/allocations, scope and payload guards. Existing history is preserved.

Migration `0026_resolve_executed_tickets.sql` repairs previously open or in-progress application and device requests with an execution record for every action and no unfinished workflow. It preserves the existing approvals and execution ledger, records a system activity for each repaired ticket and uses the last execution time. The Business API now records ticket resolution in the same transaction as the final successful action or workflow review.

The explicit local/CI/demo workspace seed also imports checksum-pinned `datasets/synthetic/service-requests-v1`. Its one-time permission bootstrap applies only to known synthetic demo identities in PAY/CITY; later imports preserve membership changes and allocated assets. Baseline seed verification validates membership identity/ownership and legal current roles, without restoring an obsolete fixture permission after upgrade. Reset still refuses to delete changed seed records.

API readiness now requires `v12-workspace`, `task3-authorization-v1` and `demo-request-actions-v1`. Provision trusted administrators/approvers explicitly on non-demo projects before cutover. See the [task3 migration and acceptance runbook](../devflow-infrastructure/docs/task3-acceptance.md).

The frozen 40-case Task 3 submission suite is under [`datasets/evaluation/task3-v1`](datasets/evaluation/task3-v1/README.md). Its CSV/JSON fields, tuning/test split, pass/fail semantics, executable command, redacted result/trace outputs and separate manual-review procedure are documented with the dataset.
