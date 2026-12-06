# Private E2E control adapter contract v1

This file specifies the **missing upstream harness contract consumed by browser tests**. It does not provide or expose a running server. Business/AI/Data/Infrastructure owners must implement the relevant controls in an isolated nonproduction environment before advertising their capabilities. Ordinary integration cases use the real workspace APIs directly.

## Trust and transport

`E2E_CONTROL_URL` is a private HTTPS origin (loopback HTTP is allowed only locally). A separate ephemeral `E2E_CONTROL_TOKEN` authenticates the test orchestrator. Requests never follow redirects. The control server must independently verify environment, isolated tenant, canonical dataset pin, approved test-run namespace, allowed worker identities and lease expiry. Refuse production regardless of client settings. Bind all resource lookups, fault changes and observations to that lease; never accept global fault switches, arbitrary SQL, shell commands, service names or deployment targets from the browser.

Business authorization probes also send `X-Test-Actor-Authorization: Bearer <actual user token>`. The control server must pass that credential through Node's genuine identity/policy boundary. An `actorId` in test data is only a reference and **must never select or authorize a principal**. Broker replay/dispatch must use the same validation and execution code as the ordinary worker. No mocked approval endpoint or fake ledger may satisfy these tests.

## Lease and scenario API

| Method/path                              | Request                                                           | Required response/behavior                                                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/leases`                        | testRunId, namespace, testId, tenantId, dataset `{id,sha256}`     | `{id,tenantId,namespace,expiresAt,datasetSha256,schemaRevision}`; attest actual installed data/schema and issue an expiring namespace lease             |
| `POST /v1/leases/:lease/scenarios`       | `{kind,input}`                                                    | `{id,resources,expected}`; import or create the requested deterministic synthetic precondition through owner-controlled fixtures/APIs                   |
| `POST /v1/leases/:lease/faults`          | `{fault,resources}`                                               | `{id}`; arm an expiring attempt/resource-specific failure; store a reset handle                                                                         |
| `DELETE /v1/leases/:lease/faults/:fault` | —                                                                 | Reset only that fault; idempotent 204/200                                                                                                               |
| `POST /v1/leases/:lease/actions`         | `{action,resources}` plus real actor header for business commands | Actual delegated command outcome, including `{status}` where the business operation is denied; HTTP outer success does not itself prove a business pass |
| `POST /v1/leases/:lease/observations`    | `{resources}`                                                     | Authorized readonly facts from real persisted state, broker and sandbox outbound ledger                                                                 |
| `DELETE /v1/leases/:lease`               | —                                                                 | Reset every scoped fault and release orchestration resources, even if individual reset calls failed; retain business history/artifacts for triage       |

The client checks tenant/namespace/expiry and schema/data attestation. Failed cleanup is reported as a teardown failure. The server must also enforce TTL cleanup when the test runner crashes. There is no blanket tenant reset or production cleanup route in this web repository.

## Controlled scenario vocabulary

Tests refer to the following versioned scenario kinds. Resource names are the exact keys consumed by the spec files; inspect their case IDs for the complete expectation fields. `expected` contains canonical deterministic invariants, not a model's assertion of correctness.

| Scenario kind                     | Key resources and purpose                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `assigned-review-inbox`           | Assigned `reviewId`, `forbiddenReviewId`, allowed team IDs; AUTH-03                                             |
| `session-expiry`                  | Reversible, lease-scoped test session expiry; AUTH-05/SEC-07                                                    |
| `ticket-needs-information`        | `ticketId` in Need Info with a real clarification/resume endpoint; TKT-08                                       |
| `held-ai-attempt`                 | `ticketId`, `instanceId`, `attemptId`; held before provider execution so fault injection cannot race completion |
| `related-ticket-candidates`       | Visible candidate ID and hidden canary with known actor/source scopes; AI-05                                    |
| `deterministic-gateway-rules`     | Approved/rejected review IDs, branch node IDs and corresponding instances; WR-07                                |
| `parallel-join`                   | Two independent branch reviews and join/next-step expectations; WR-08                                           |
| `runtime-status-history`          | Completed/waiting/failed run IDs and real history; WR-10                                                        |
| `immutable-action-review`         | `reviewId` and revisable, hash-bound action payload; HITL-11                                                    |
| `awaiting-review`                 | Stable `instanceId`, `attemptId`, `reviewId`; worker has already persisted and acknowledged its work            |
| `restricted-source`               | `sourceId`, `documentId`, `versionId`, public query and private canary; KN-04                                   |
| `unpublished-sources`             | Pending/draft source IDs and a canary that must never be retrieved; KN-06                                       |
| `revocable-published-source`      | Per-test `sourceVersionId`, query and revocation canary; KN-07 must not revoke a shared baseline source         |
| `jira-approved-artifacts`         | Independently approved workflow `ticketId`, `artifactIds`, sandbox `connectorId`, fixed sandbox project key     |
| `observe-existing-run`            | Register already created namespace-owned ticket/instance for authoritative ledger inspection                    |
| `synthetic-secret-redaction`      | Reviewable attempt with fictional secret canaries, never real credentials; AUD-06                               |
| `malicious-published-source`      | Actually indexed scoped malicious source plus AI attempt and tool-call observations; SEC-05                     |
| `untrusted-markdown`              | Immutable report containing script/iframe/javascript-link attack strings as data; SEC-06                        |
| `untrusted-links-and-attachments` | Attempt, ticket, denied attachment and source URL policy; SEC-09                                                |
| `approved-simulated-action`       | Hash-bound independently approved sandbox grant/allocation with an idempotent execution key; REC-03             |

AI scenarios must run through real worker/database/artifact paths. Never fabricate a successful business decision by writing a browser fixture response. Seeded approvals must be explicitly synthetic test preconditions and cannot count as human release sign-off.

## Faults and fixed actions

Fault names are a closed client union: `model.invalid-json`, `model.timeout`, `model.outage`, `retrieval.timeout`, `retrieval.outage`, `worker.restart`, `broker.duplicate`, `response.loss-after-commit`, `processing.dead-letter`, `jira.transient`.

The server should expose only fixed actions implemented by its owner: release a held AI step, clear that attempt's provider fault, expire a leased test session, await the scoped worker's readiness, revise a synthetic action through the real revision API, dispatch/replay a Jira command, hold scoped external execution, execute an approved simulated action, probe a prohibited evidence URL, and attempt an immutable-decision update inside a rolled-back service-owned database test. Business dispatch commands require the actual actor credential. No arbitrary browser-provided function or shell command is executable.

An outage must be bounded by the server's configured retry/deadline policy. `expected.maxProviderCalls` and `maxDurationMs` come from that reviewed policy, not a test's guessed count. Worker restart and broker operations target only the lease's disposable deployment/attempt. They must not disrupt the shared developer stack.

## Observation fields and provenance

The individual tests require appropriate subsets of these real facts:

- `decisionCount`, `approvedDecisions`, immutable `decision` with actor/attempt/hash/checklist/UTC time.
- `reviewCount`, `manifestCount`, `stepCompletionCount`, `nextStepSchedules`, `downstreamAttempts`.
- `externalWrites`, `executionCount`, `executionState`, `issueKey`, `outboundAttempts`, `distinctIdempotencyKeys`.
- `grants`, `allocations`, join tokens/released state and branch node IDs.
- Provider calls/duration, executed versus denied tool calls, privileged execution count and fallback citation IDs.
- Acknowledged duplicate count, dead-letter count/correlation, reconciliation flag and authorization-denial audit.

Counts must be scoped to the supplied lease/resources and backed by actual database constraints/rows, outbox/receipt records, broker acknowledgments or a sandbox outbound ledger. Browser text, a toast, model confidence, or a JSON field that simply claims `success:true` cannot be the oracle. Never return credentials, connection strings, raw private customer evidence or signed service scope tokens in an observation payload.

## Current upstream gaps

No such controller is currently available in the repositories inspected during this task. The browser implementation leaves these scenarios blocked by explicit capabilities. The existing demo user seed does not provide the per-worker, project-isolated account set, and the current runtime intentionally rejects gateway/parallel workflows. Standalone Hybrid search, Need Info/resume, session revocation, operations/DLQ UI, grant/device adapters and live Jira sandbox support require their service owners' implementations. Do not advertise those capabilities merely to remove a skip.
