# Playwright automation implementation

This suite implements the one hundred case IDs from the supplied v1 CSV under `tests/e2e`, with the v1 detailed test plan as its acceptance source. The CSV is copied byte-for-byte, SHA-256 pinned and checked against the generated catalog. Ninety-three cases are P0; seven are conditional P1. Each has a distinct assertion body, source location, lane and explicit capability prerequisites. Test discovery and local unit checks do not establish a browser or backend pass.

## Three execution lanes

- `ui-*` projects use intercepted local response fixtures. They check forms, errors, rework requests, immutable UI controls, Markdown XSS/reading, keyboard/mobile accessibility, downloads and API command shape. They cannot satisfy backend security, persistence or release gates.
- `chromium`, `firefox`, `webkit` run the 100 integration cases against real React/NestJS/PostgreSQL/RabbitMQ/Python services. Approval, storage and workflow APIs are never intercepted. Deterministic inference belongs at the actual model boundary, configured by Infrastructure/AI Core. The manifest and `E2E_AI_MODE` must agree; successful worker outputs must report the corresponding execution mode. Real-model staging sanity additionally requires `E2E_ALLOW_REAL_MODEL=true`.
- The explicit `fault-injection` environment enables recovery cases. Staging plus `E2E_ENABLE_JIRA_SANDBOX=true` enables P1, subject to a separately provisioned Jira sandbox, outbound ledger and declared capabilities. No production target is supported.

The old monolithic demonstration test remains available only through the `legacy` project and its original opt-in. It is excluded from the 100-case release evidence. The existing ten UI tests were preserved and supplemented with eight new UI contracts.

## Local verification without service access

Use Node 24 and pnpm 10.32.1. Playwright is pinned to 1.65.1 in both package manifest and lockfile.

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm check:e2e
node --test scripts/e2e/csv.test.mjs
pnpm test:e2e:list
pnpm exec playwright test --project=ui-chromium --list
```

`check:e2e` validates exactly 100 unique canonical IDs, substantive assertion bodies, declared prerequisites, and absence of API route interception/fixed waits in integration specs. After intentionally changing test sources, regenerate source locations with `node scripts/e2e/check-coverage.mjs --write`. After reviewing a matrix change, update the copied CSV and run `pnpm sync:e2e-matrix`. Neither operation creates canonical product seed data.

## Configure an actual isolated environment

1. Infrastructure prepares the reviewed stack; Data Platform applies Liquibase and imports a scoped, immutable E2E dataset; AI Core provides deterministic provider behavior and explicit index readiness. These operations are owned by those repositories, not browser tests.
2. Copy `environment.example.json` and `actors.example.json` into ignored `e2e-secrets/` files. Replace every example ID/hash. Record the actual fixture manifest SHA, schema revision and five repository commits. CI/staging require full commit SHAs; `working-tree:local` is allowed only for local integration. Optional `workerFixtures` entries override the shared read-only fixture for each worker, for example its owned `INC-1041` clone.
3. Supply genuine actor credentials through the `tokenEnv` names in the actor file. Requester/support/reviewer/approver are independent users; CITY actors have CITY-only access; the second reviewer has a different identity. Each parallel worker needs its own complete account pool. The fixture validates `/me` identity, tenant, project memberships and backend role before use. No browser role/storage spoofing is used.
4. Export the settings documented by `.env.e2e.example`. Manifests bind the exact web/API origins and isolated synthetic tenant. `E2E_ALLOW_TEST_MUTATIONS=true` is an explicit opt-in for the intended test namespace. The server must independently reject production test controls; client flags alone are not authorization.
5. Add only capabilities that the owner has implemented and verified. A missing advertised capability produces `BLOCKED`, not a success. A capability that is advertised but malfunctioning fails its assertions.

```bash
export E2E_ENVIRONMENT=integration
export E2E_ENV_MANIFEST="$PWD/e2e-secrets/environment.json"
export E2E_ACTORS_FILE="$PWD/e2e-secrets/actors.json"
export E2E_TEST_RUN_ID=ci-reviewed-unique-001
export E2E_ALLOW_TEST_MUTATIONS=true
# Inject the actor credentials separately; do not put them in this command history or reports.
pnpm test:e2e:smoke  # includes REC-02: use a ready fault-injection lane for all eight
E2E_GATE_SCOPE=p0 pnpm test:e2e:p0
pnpm test:e2e:cross-browser
```

For a UI-contract browser run, `pnpm test:e2e:ui` starts the local Vite server explicitly and selects only `ui-chromium`. Use `E2E_BASE_URL=http://127.0.0.1:4173` if an integration target URL is already exported. Install matching browser binaries/dependencies with the approved Playwright installation workflow before running browsers. No browser/server integration execution was performed in the current restricted session.

The browser stores the authenticated user token in tab-scoped `sessionStorage`. After a full refresh, the app calls `/api/v1/me` to revalidate the token before rendering protected routes; logout removes it. Reload tests may explicitly reauthenticate through the genuine login form before reading the original persisted resource. That flow verifies server durability separately from browser session restoration. Test route navigation uses the SPA history API; business mutations are exercised through UI controls or authenticated APIs.

## Coverage and ten acceptance journeys

The generated [case inventory](case-inventory.md) lists every ID, file and prerequisite. It records implementation/discovery only; runtime results come from the report. The journey map groups the isolated case assertions into the plan's ten acceptance stories:

| Plan journey                        | Principal case coverage                                  | Additional acceptance dependency                                                      |
| ----------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| E2E-01 CI/CD ticket → reviewed plan | AUTH-01, TKT-01, WT-02, AI-09, HITL-03/04, WR-06, AUD-03 | Actual model/broker/artifact runtime and immutable decision ledger                    |
| E2E-02 Rework/history               | HITL-05/06/12/13, AUD-04                                 | Full artifact identity metadata in downloadable bytes                                 |
| E2E-03 GitHub access approval       | TKT-02, AI-03, HITL-09, SEC-04/08, REC-03                | Simulated grant adapter and exact-payload action fixture                              |
| E2E-04 Device allocation approval   | TKT-03, HITL-09, REC-03                                  | Simulated atomic inventory/loan adapter and stock assertions from service-owned tests |
| E2E-05 Template immutability        | WT-03/04/05/06/07/08, WR-01/09                           | Independent publication and pinned snapshots                                          |
| E2E-06 Source ACL                   | KN-01/03/04/05/06/07, SEC-01/02                          | Restricted/pending/revoked scoped fixtures and index readiness                        |
| E2E-07 Jira sandbox                 | JIRA-01..06, SEC-10                                      | Explicit staging sandbox, real authorization and outbound ledger                      |
| E2E-08 Restart while waiting        | HITL-14, REC-02                                          | Private scoped restart controller and recovery observations                           |
| E2E-09 Injection/XSS                | SEC-04/05/06/09, AUD-06                                  | Malicious synthetic source and secret-redaction fixtures                              |
| E2E-10 Retry/concurrency            | HITL-08, REC-01/03/07/08                                 | Broker/retry controls and durable effect counts                                       |

These are isolated regression slices; their grouping is not a claim that ten full stories or grant/allocation execution have passed. The independent 40-case AI evaluation remains separate and mandatory for AI quality. Semantic correctness, retrieval Recall@K, load behavior, physical device/browser certification and manual screen-reader acceptance are outside a browser-only oracle. `E2E_LOCALE` sets browser locale; account-driven EN-US/EN-GB date presentation, reviewed visual baselines and manual timezone/readability acceptance still need their product/QA sign-off.

## Prerequisites that remain outside this repository

The current demo dataset has six shared users with broad PAY/CITY memberships. It is not the per-worker PAY-only/CITY-only E2E account pack required by this plan. Service owners must provision those scoped users and owned fixture clones. No seed/reset route was added to the public API.

The protected lease/scenario/fault/observation adapter is a documented client contract, not an assertion that server routes exist. See [control contract](control-contract.md). Requester clarification/resume is implemented in the product API and ticket UI; the controlled `ticket-needs-information` provisioning scenario is still missing, so `TKT-08` remains blocked on `scenario-control`. Gateway/parallel execution, assigned-review inboxes, session invalidation, standalone Hybrid knowledge search, operations/DLQ UI, and live Jira sandbox execution are also not enabled by declaring a browser capability. Their tests remain blocked until the corresponding real service features exist.

Current AI Markdown includes attempt number, template and input hash, while the plan requires full immutable attempt/project identifiers in downloadable bytes. `artifact-identity-metadata` gates the stricter document cases until AI Core supplies that contract. The web downloader preserves the exact authorized server bytes and never inserts metadata that would invalidate the manifest hash.

Native ticket APIs support requester clarification of a `NEED_INFO` ticket. The server appends the clarification, supersedes the stale pending review, and queues a new immutable attempt under version and idempotency checks. `TKT-08` still requires the protected control adapter to provision its private Need Info fixture. Workflow JSON definition editing is also available; `WT-08` checks safe export/definition round-trip and unknown node rejection using the current JSON editor/API, not a standalone file-import button.

## Reports, gates and cleanup

JUnit, HTML and `test-results/matrix-summary.json` include case IDs, browser, first-pass outcome, retries, blocked prerequisites and reviewed provenance. Unselected tests remain `NOT_RUN`. UI-contract outcomes are excluded from integration gates. The default `test:e2e`, `test:e2e:p0`, `test:e2e:smoke` and `test:e2e:full` commands activate the corresponding mandatory gate. When invoking Playwright directly, set `E2E_GATE_SCOPE=smoke`, `p0` or `full`; any missing/skipped/failing required case blocks the gate. Critical authorization/review/recovery retries block it; the overall first-pass target is at least 95%. `releaseReady` remains false pending the independent AI gate and human sign-off.

Browser API errors expose safe status/operation/correlation context. The first reporter redacts configured actor/control credentials from step titles/errors before the standard reporters consume them. Integrated traces, screenshots and videos are disabled by default because browser/network recordings can contain authorization headers. UI-only synthetic traces retain on failure. Raw recording archives are not included in the supplied Jenkins artifact whitelist. Use a separately reviewed, sanitized and access-controlled capture process for integration debugging; this client reporter does not certify arbitrary screenshots, binary trace resources or third-party logs as secret-free. Never archive actor files, `playwright/.auth` or raw credentials.

Each test creates a unique namespace including run/browser/worker/case/random suffix, writes only resource IDs/provenance to a private cleanup manifest, and releases injected faults plus its private control lease in teardown. Cleanup errors fail visibly. Native ticket/template records are retained for triage because the product has no scoped DELETE/reset API; Data/Infrastructure must clean only the recorded namespace in the isolated environment. No blanket reset or production cleanup is supplied.

## CI, containers and current verification

`ci/Jenkinsfile.e2e` runs static checks, validates discovery, binds secret account references and runs the selected browser gate against an already prepared environment. `ci/Dockerfile.e2e` and `ci/build-e2e-image.sh` require an operator-verified official Playwright 1.65.1 image digest and Node 24. No image digest was invented, image built, environment provisioned or deployment performed. Separate Infrastructure jobs own Compose/EKS startup, Liquibase, seed/index readiness, AI evaluation and human promotion.

Local checks include type/lint/unit/build, CSV parser tests, matrix coverage and discovery. Actual browser runs, cross-browser behavior, CI/container execution and full-stack assertions remain **Not Run**. Automatic approval review previously exhausted its usage allowance; the user authorized continuing local work and reporting pending integration checks. Listening/Docker/database operations have not been retried or bypassed.

Framework references: [Playwright fixtures](https://playwright.dev/docs/test-fixtures), [authentication isolation](https://playwright.dev/docs/auth), [configuration](https://playwright.dev/docs/test-configuration), [custom reporters](https://playwright.dev/docs/api/class-reporter), [Docker version matching](https://playwright.dev/docs/docker).

The current access model uses one `USER` role for every human account. Named actor-pool entries are separate test identities for concurrency and project isolation, not permission tiers. The pinned v1 matrix is a historical requirements source: current implementations of AUTH-01 through AUTH-04 and SEC-08 verify shared project access and same-user approval. Human checklist, version/hash, tenant and project checks still apply.
