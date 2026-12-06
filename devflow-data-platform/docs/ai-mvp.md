# AI MVP canonical data and contracts

Migration `0020-ai-mvp` adds durable AI step runs, append-only model invocation summaries, an approved knowledge retrieval view/full-text index, the AI schema capability and least-privilege runtime grants, plus `business.workflow_step_attempts.error_code`. Earlier migrations remain unchanged. PostgreSQL remains the source of truth; embedding rows are replaceable, model/version-specific projections.

`schemas/contracts/ai-mvp-v1` contains pinned exported JSON Schemas for the signed AI context, structured analysis and complete result envelope. AI Core exports/checks these against its wire models through an explicitly selected checkout. Runtime applications do not import sibling source directories.

The explicit `workspace` seed now contains 60 synthetic tickets (the original 25 plus 35 authored cases), six demo users, eight templates, thirteen full FAQ/runbook/policy documents and simulated connectors. The dataset version is 3; unchanged immutable source/document content remains version 2. Repeated imports preserve existing ticket progress and real review history. No human approvals or external actions are fabricated. Infrastructure provides an explicit API-driven eleven-run reproduction script that stops at human review.

The pinned `mvp-ai-v1` golden set has ten distinct tuning inputs, twenty independent functional cases, five security cases and five recovery cases, with relation labels and twenty source-retrieval queries. The cases record expected outcomes; they are not claims of passing real model or runtime behavior.

```bash
cd seed
uv run ruff check devflow_data ../tests
uv run ruff format --check devflow_data ../tests
uv run mypy
uv run pytest -q
```

Also run `scripts/validate-changelog.sh` and, when runtime access is approved, `scripts/test-migrations.sh`. The disposable harness includes AI role separation and immutable-result checks. The local suite passes and all twenty changesets validate statically. The final database execution of `0020` is pending: the AI capability-read grant and attempt error column were corrected after the previous isolated DB run. The inventory and Prisma mirror reflect the expected final DDL but require read-only re-verification against a freshly migrated database. Do not edit applied history or bypass Liquibase checksum validation in an existing database.

Final migration/permission/upgrade, seed idempotency and retrieval integration checks were deferred after automatic approval review exhausted its allowance; the user chose to continue local work and report the pending checks. Canonical fixtures are synthetic and restricted to local/CI/demo; this is not a production data import.
