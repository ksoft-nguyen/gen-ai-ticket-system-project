# AI MVP authorization and runtime boundary

The business platform retains ownership of identity, permissions, ticket state, workflow progression, reviews, exact-payload approvals and external writes. The v12 `workspace-worker` publishes confirmed `workflow.step.requested.v2` messages from durable outbox rows when `WORKSPACE_EXECUTION_MODE=broker`. It does not locally simulate an AI step in broker mode. The legacy v1 worker remains separate.

The private Node endpoints provide actor-scoped `ai-context`, result/failure callbacks, and five fixed read tools. Scope references bind tenant, project, attempt, input hash, authorized evidence IDs and expiry. Context and rework evidence use the originating requester's current membership. Current publication and visibility are rechecked before accepting a report and before approving it. Review queues omit full target snapshots; detail/artifact readers redact or reject withdrawn evidence. Previous analysis is withheld from rework if its evidence access has been withdrawn.

A Python report is a proposal. It cannot approve a request or mutate business records. Node checks the manifest binding and all three Markdown hashes, enforces a single immutable result/review per attempt and absorbs duplicate callbacks. A changed payload or stale review requires reapproval. Reviewer reason codes and required changes become frozen input to a new attempt; after two reworks, the third request escalates to a human.

Six demo identities are supported through distinct configured tokens; database membership supplies their actual role. Production uses verified OIDC and rejects synthetic authentication. The AI service token is separate from user tokens.

Local checks that do not require a listening server:

```bash
pnpm lint
pnpm build
pnpm exec vitest run tests/unit
pnpm check:architecture
pnpm format:check
```

Run `pnpm contracts:export` when public DTOs change. Data Platform owns migrations.
The TypeORM attempt entity maps the canonical `0020-ai-mvp` `error_code` column.
`pnpm test:db-contract` checks runtime mappings with the read-only introspector;
automatic schema synchronization and application-owned migrations are disabled.

The current session passed local build, type, lint, architecture and unit checks. HTTP integration, final DB permissions, broker delivery/recovery, S3 and browser tests remain pending after the automatic approval reviewer exhausted its allowance. The user explicitly chose to defer those checks. Advanced Knowledge Search's standalone Vector/Hybrid API modes still return capability unavailable; the SDLC executor has its own approved PostgreSQL hybrid retriever. Real owner lookup/Jira writes and graph enrichment remain disabled.
