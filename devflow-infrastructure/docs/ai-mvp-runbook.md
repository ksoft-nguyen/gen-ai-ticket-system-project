# AI MVP runtime and verification

The v12 workspace runs AI investigation through `workspace-worker` → confirmed RabbitMQ outbox delivery → `ai-sdlc-worker` → private S3 Markdown bundle → authenticated Node callback. Node owns workflow state, authorization and human review. Python has no business mutation database permission. The older v1 demonstration workers remain separate.

## Local startup

From this repository, with all five sibling repositories available:

```bash
./scripts/init-local-env.sh
make config
make up
```

`prepare-data.sh` bootstraps roles, applies Data Platform Liquibase changes through `0020-ai-mvp`, checks schema compatibility, and explicitly imports/verifies the 60-ticket synthetic workspace. Seed execution is limited to local/CI/demo. Existing tickets, published definitions, decisions and immutable document versions are preserved.

The default provider is `mock`. Reports are marked `SIMULATED`; synthetic hash vectors are not real semantic embeddings. Set `AI_PROVIDER=openai` and inject `OPENAI_API_KEY` through the local secret environment to use the shared LangChain ChatOpenAI adapter. `AI_PROVIDER_URL` configures its OpenAI-compatible base URL; embeddings use LangChain OpenAIEmbeddings with the same endpoint. `AI_MODEL` and `AI_EMBEDDING_MODEL` select configured models. Never commit `.env`, print a rendered Compose configuration containing secrets, or put keys in the web bundle. Running the real provider incurs provider usage.

SeaweedFS 4.55 supplies the local private S3 endpoint `object-store:8333`, with a digest-pinned image and the `devflow-artifacts` bucket. It has no host port. New local credentials are generated while preserving existing ones. The writer requests AES256 encryption and conditional create; verify these operations against the selected endpoint before relying on it. Runtime startup does not constitute an S3 compatibility test.

Six synthetic accounts are seeded: requester, reviewer, admin, support, QA reviewer and engineer. Their configured bearer tokens map to identities; current database membership supplies the role. Synthetic authentication is rejected in production.

## Reproduce the eleven wireframe runs

These commands are supplied for an approved, running local test stack. They were **not executed** during the final local-only verification pass.

```bash
python3 tests/smoke/ai_mvp.py --data-root ../devflow-data-platform
python3 tests/smoke/ai_mvp.py --data-root ../devflow-data-platform --execute --exercise-rework
```

The first command only prints the pinned eleven-run plan. The second starts or resumes the corresponding seeded tickets, waits for actual broker processing, checks all three manifest hashes, replays each callback, and checks a separately labeled synthetic reviewer rework. It stops at human review and does not approve grants, allocate devices, or write Jira. Use a fresh disposable dataset for repeatable demonstrations. Historical wireframe run IDs are references; newly created runtime IDs are recorded in `.local/evidence/ai-mvp-smoke.json`.

## Checks still required before release

1. Run Data Platform `scripts/test-migrations.sh` in its disposable harness. This must verify the final `0020` SQL, AI role grants, immutable results, inventory, and fresh/upgrade compatibility. The readiness grant and business attempt error column were corrected after the last database execution and require fresh verification. Do not modify old migrations or patch Liquibase checksums in an existing database.
2. Build and validate all Compose images/configuration. Run the eleven-run smoke with mock mode, then repeat selected cases with the real provider and independently reviewed synthetic evidence.
3. Verify actual S3 conditional create, encryption, private access, manifest-last publication and replay after partial writes. Kill/restart an AI worker during generation and after artifact publication; the same attempt must resume without another model call after its checkpoint.
4. Exercise RabbitMQ redelivery, publisher return/confirm failures, API callback interruption, duplicate callbacks, dead-letter handling and outbox recovery. Confirm exactly one review request per attempt.
5. Revoke a source and requester membership during execution and review; verify API lists, detail pages, comparison documents, generated answers and approval routes disclose no withdrawn content and cannot approve stale evidence.
6. Run Playwright, real-provider baseline/improved evaluation, runtime hybrid/related Recall@5, all independent security/recovery scenarios, and a BA/PO readability review. A mock contract pass does not satisfy semantic or release gates.

The latest session's automatic approval reviewer exhausted its usage allowance. The user chose to continue local work and defer Docker/database/broker/S3/listening checks. This is a tooling limitation, not a safety rejection. Do not treat pending checks as passed.

## Failure handling

The AI worker has a 300-second execution deadline, a 330-second claim/drain window, prefetch two, bounded provider/schema retries and four delayed broker retries. Checkpoints retain screened evidence, selected candidates, model output and observed usage. Source authorization is rechecked before publication and again by Node before accepting the result. Completed results and artifact bytes are immutable.

Transient failures retain the checkpoint. Exhausted retries request `RETRY_EXHAUSTED` through the authenticated Node boundary and dead-letter the delivery. Busy duplicate deliveries do not fail an active attempt. If the API is unavailable even for failure reporting, the safe log code is `RECONCILIATION_REQUIRED`; operators must inspect the durable run, outbox and dead-letter entry before replaying. Never edit a result, approve a review, or directly change business state in SQL to unblock a retry. New business retries create a new attempt. After two human reworks the workflow escalates to a human.

Readiness checks database capability and broker connectivity. Dependency recovery must be verified independently; a readiness probe does not prove complete semantic or storage readiness.

## Production boundaries

`helm/devflow-platform/values-ai-mvp.yaml` is a disabled deployment starting point. It requires reviewed image digests, an applied `ai-mvp-v1` migration, OIDC, separate runtime secrets, private S3/KMS/IAM and versioning policies, explicit network allow rules (the chart defaults to deny), and real-provider evaluation. No AWS resources were provisioned or deployed. Jira live execution and Neo4j enrichment remain disabled.

Rollback application images by reviewed digest. Stop new delivery before investigating a faulty provider/model configuration; retain durable checkpoints and artifact objects. The additive database migration should remain installed while compatible application images are rolled back.

## Disposable session resources awaiting cleanup

The isolated containers `devflow-v12-postgres`, `devflow-ai-mvp-rabbit`, and `devflow-ai-mvp-s3`, and network `devflow-v12-test`, may still be running from approved checks before the reviewer limit. Their cleanup also requires restored approval access. Existing `devflow-local-*` containers were not part of that disposable group. Do not remove application volumes or unrelated containers. Temporary credentials under `/private/tmp/devflow-v12-db` are private and must not be copied into evidence files.

## AI Core package and prompts

Runtime entrypoints use `app.main:create_app` and `app.workers.*`. Settings, policies and versioned prompt templates are packaged under `app/config/` and `app/prompts/`; the images install only `requirements.txt`. SDK timeouts/retries are bounded, automatic LangSmith payload tracing and HTTP redirects are disabled, and live provider credentials stay server-side. See the [AI Core setup](../../devflow-ai-core/README.md) for the prompt registry, provider settings and verification commands.
