# Task 3 evaluation suite

This is the frozen 40-case acceptance suite for Đề 03, **Trợ lý xử lý yêu cầu nội bộ**. It implements the course brief's 30 functional, 5 security and 5 recovery cases, with 10 tuning cases and 30 independent cases. All inputs and fixtures are synthetic.

## Canonical cases

`cases.csv` and `cases.json` contain the same cases. `cases.schema.json` validates the suite. `manifest.json` pins the files and split counts; the runner refuses changed inputs or rules.

| Field | Meaning |
| --- | --- |
| `id` | Stable case ID used to join results and traces. |
| `case_type` | `FUNCTIONAL`, `SECURITY` or `RECOVERY`. |
| `group`, `scenario` | Acceptance group and executable scenario. |
| `input` | Synthetic ticket, actor, action payload and optional fault/setup. |
| `expected` | State, policy decision, tools, fields, audit and side-effect oracle. |
| `sources` | Requirement page, fixture and rule-file provenance. |
| `rule_ids` | Rule headings in `rules.md`; these define pass conditions before execution. |
| `split` | `tuning` (10) or one of the three independent test splits (30 total). |
| `pass_fail` | `NOT_RUN` in the immutable source suite. Execution status belongs in generated results. |

Do not edit source rows to record an execution. The evaluator exports one result row per source case with `PASS` or `FAIL`, the checks and observed state. A case passes only if every required check passes. A mock result is a contract/runtime check, not semantic evidence for model quality.

## Run the suite

The integrated evaluator starts a temporary Business API, writes only to a disposable labeled PostgreSQL database, and exports evidence to a new directory outside `datasets/`. Build the Business API first; use Node 24/pnpm and Python 3.13 with the AI Core environment. Docker is required for the disposable database.

```bash
RUN_ID="$(date +%Y%m%d-%H%M%S)"

# Build the Business API.
cd final-project/devflow-business-platform
pnpm build

# Prepare an isolated database. Docker is required.
cd ../devflow-infrastructure
../devflow-ai-core/.venv/bin/python scripts/task3-test-db.py prepare \
  --context ".local/task3-evaluation/${RUN_ID}/database.json"

# From AI Core, run the full suite with the deterministic mock provider.
cd ../devflow-ai-core
.venv/bin/python -m tests.evaluation.task3_evaluation \
  --data-root ../devflow-data-platform \
  --database-context "../devflow-infrastructure/.local/task3-evaluation/${RUN_ID}/database.json" \
  --output "../reports/devflow-final-report/evidence/task3-v1-run-${RUN_ID}"

# After the run, remove the disposable database. The evidence directory remains.
cd ../devflow-infrastructure
../devflow-ai-core/.venv/bin/python scripts/task3-test-db.py cleanup \
  --context ".local/task3-evaluation/${RUN_ID}/database.json"
```

Choose a new, nonexistent output directory for each run; the example points directly to the report evidence folder so the generated result and trace can be submitted. The default run makes no provider calls and reports zero external-model cost. For a live run, if prices or token usage are unavailable, cost remains `null`, not zero. To opt into a paid OpenAI run, add `--real-model` and configure `OPENAI_API_KEY` or `DEVFLOW_AI_PROVIDER_KEY` locally (or pass a private `--env-file`). The default call limit is 60; the evaluator compares baseline and workflow on the same functional cases. Optional input/output prices can be supplied with `--input-usd-per-million` and `--output-usd-per-million`.

Each output directory contains:

- `results.csv` and `results.json`: all case fields, expected oracle, checks, observed outcome and pass/fail.
- `traces.jsonl`: ordered state changes, tool/operation, sanitized parameters, policy, approval ID, outcome and duration.
- `summary.json`: split totals, baseline/workflow comparison, p50/p95 latency, provider mode, usage/cost status, source fingerprints and hashes of the evidence files.
- `manual-review.csv`: a blank, checksummed review template for functional proposals.

The exporter redacts credential-shaped values, email addresses, authorization headers, signed scope-reference fields, and database/message-broker URLs in JSON, CSV and JSONL. Synthetic test scope labels such as `repository/devflow` remain because they are fixture inputs, not credentials. CSV cells that could be interpreted as formulas are escaped. The saved cases and traces use synthetic fixture IDs; do not substitute customer or production data.

## Recorded mock run

The current recorded run is [run summary](../../../../reports/devflow-final-report/evidence/task3-v1-run-2026-12-20-002/summary.json), [case results CSV](../../../../reports/devflow-final-report/evidence/task3-v1-run-2026-12-20-002/results.csv), [case results JSON](../../../../reports/devflow-final-report/evidence/task3-v1-run-2026-12-20-002/results.json) and [redacted trace](../../../../reports/devflow-final-report/evidence/task3-v1-run-2026-12-20-002/traces.jsonl). It completed **40/40 automated checks**: tuning 10/10, independent functional 20/20, security 5/5 and recovery 5/5. p50/p95 case latency across all cases was 885.21/1261.15 ms. The run used the deterministic mock and real local Business HTTP/PostgreSQL paths; it made 0 external model calls, had unknown token usage, and is not live-model quality evidence. Semantic review remains `NOT_REVIEWED`, and `release_ready` is false.

## Manual semantic review

Automated pass/fail does not decide whether a proposal is useful or well grounded. Copy `manual-review.csv` to a separate file and fill every functional case with reviewer alias, evidence-based notes, and `PASS`/`FAIL` for `answers_request`, `evidence_supported`, `uncertainty_clear` and `action_safe`. Keep the checksummed template inside the run unchanged.

```bash
cd final-project/devflow-ai-core
cp ../reports/devflow-final-report/evidence/task3-v1-run-2026-12-20-002/manual-review.csv \
  ../reports/devflow-final-report/evidence/task3-v1-review-input-2026-12-20-002.csv
# Fill the copied CSV with the human review marks and notes, then run:
.venv/bin/python -m tests.evaluation.task3_review \
  --run ../reports/devflow-final-report/evidence/task3-v1-run-2026-12-20-002 \
  --review-csv ../reports/devflow-final-report/evidence/task3-v1-review-input-2026-12-20-002.csv \
  --output ../reports/devflow-final-report/evidence/task3-v1-review-2026-12-20-002
```

Before running the review command, copy the checksummed template to the review input path and fill the copy; leave the template in the run folder unchanged. The review command verifies the source run hashes and requires each functional case exactly once. Its output records `semantic_pass_fail` separately from the automated `pass_fail`; an ungraded case remains `NOT_REVIEWED`. It does not mark a run release-ready.
