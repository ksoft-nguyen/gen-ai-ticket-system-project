# V12 backend implementation

This implementation follows `../plans/DevFlow_AI_v12_ERD_Data_Model_API_Plan.md`.

## Implemented boundaries

- Additive PostgreSQL schema, backfill, scope/ownership constraints, immutable artifacts,
  versioned checklists, typed reviews, source/document versions, action ledger and audit.
- Runtime contracts in `src/contracts/workspace.ts`; Nest handlers and
  Swagger operations derive from that route catalog and its strict Zod schemas.
- Application transitions in `src/workspace/workspace.service.ts`, behind
  a transactional storage port; bound SQL adapter in `src/database/workspace-store.ts`.
- Serialized project commands, durable request idempotency, optimistic versions, and
  state/decision/audit/outbox writes within the same transaction.
- Linear workflow execution, new attempts on rework, immutable Markdown, input-pinned
  knowledge/evidence, four-criterion reviews and independent approvers.
- Legacy endpoint contracts, hashes and three-item checklists retained. Legacy writes
  mirror into the expanded runtime projection in the same transaction.
- Draft graph validation and publication, immutable published nodes/edges, version-pinned
  bindings, source ingestion/publication/revocation, exact Jira revision approvals and
  explicit simulated execution without invented external issue IDs.
- RS256 OIDC verification with configured issuer/audience/JWKS; database membership supplies
  authority. Demo requester/reviewer/admin/support tokens remain local-only fixtures.
- Scoped evidence registration, authenticated bounded uploads, immutable local objects,
  content hash/type checks, optional scanner, authorized downloads and audit CSV jobs.

## Provider and deployment configuration

| Capability          | Current behavior                                                                            | Required configuration                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Investigations      | Fails with an explicit provider error by default; synthetic mode is labeled                 | `AI_STEP_URL`: fixed service adapter accepting `step-execution.v2` context and returning the strict operation-discriminated `step-result.v2` contract                  |
| Grounded answers    | Explicit 503 when unavailable; configured jobs verify citations against authorized evidence | `AI_ANSWER_URL`: fixed adapter accepting `grounded-answer.v1` with query/evidence and returning answer, uncertainty, and `{chunkId}` citations                         |
| Knowledge retrieval | Published project-scoped keyword search                                                     | Vector/hybrid/graph return capability-unavailable until evaluated retrieval adapters are installed; existing 1536-dimensional storage contract is retained             |
| Evidence            | Local private filesystem; authenticated upload URL, 10 MiB maximum                          | Persist `EVIDENCE_DIRECTORY` on a private volume; match proxy upload limits; configure `EVIDENCE_SCAN_URL`/token for PDF/images. Plain UTF-8 text is validated locally |
| Jira                | Exact payload review, durable action and explicit simulation                                | Live Jira writes and remote reconciliation remain disabled. No external Jira credential is read or operation sent by this implementation                               |
| Identity            | Synthetic local accounts or verified OIDC                                                   | Provide issuer/audience/fixed HTTPS JWKS URL; provision tenant-local subjects/memberships. Synthetic mode is rejected in production                                    |
| Service scope       | Default is only `demo-sdlc`                                                                 | Set `INTERNAL_TENANT_ID` and the explicit `INTERNAL_ALLOWED_PROJECT_IDS` list for worker/internal APIs                                                                 |

Service tokens are never browser credentials. Internal v2 callbacks verify project allowlists,
current input hash, operation, current step/attempt, artifact completeness and immutable result
replays. Callback documents remain proposals until independent human review.

No provider URL comes from request input. Network execution happens after the business command
commits. Live Jira timeout reconciliation deliberately remains gated because no actual Jira
adapter has been selected or authorized. Access/device/deployment nodes create reviewed drafts;
they do not mutate IAM, inventory or cloud environments.

## Operational limits and compatibility

- One linear workflow per ticket; gateway/parallel execution is rejected at publication.
- Project commands use transaction-scoped advisory serialization. This is intentionally
  conservative for an MVP; throughput can be improved with resource-specific locking later.
- Current collections use stable cursor envelopes and bounded 10,000-row scoped reads.
  A larger project requires SQL keyset pagination/search pushdown before raising that bound.
- Existing `data-v0.1.0` compatibility stays installed for the sibling AI service. The additive
  `v12-workspace` capability is separately checked by the new API/worker. A coordinated future
  data-release promotion can change the baseline release pin without breaking the older AI reader.
- Generic v2 commands are owned by the workspace worker; legacy broker consumers see v1 only.
- UI integration and Infrastructure Compose changes are outside these two repositories.
  The worker has a runnable package entrypoint; add it to the deployment composition explicitly.

## Verification

`pnpm check` runs lint, builds the application, runs tests and checks dependency boundaries.
`V12_DATABASE_URL=... pnpm test` also runs PostgreSQL and full HTTP/Swagger scenarios.
Data Platform's migration harness checks clean/repeat migration, previous-baseline upgrade,
seed/reset behavior, privileges, catalog parity, historical checksums and migration locking.
