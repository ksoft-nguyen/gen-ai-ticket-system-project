# AI investigation and review UI

The live workspace shows normalized AI summaries/classification, missing information, quoted findings, qualitative hypotheses, possible related tickets, proposed steps with safety labels, reviewer change summaries and observed provider provenance. Related tickets remain unverified suggestions. Approve/Rework controls use server capabilities and current version/hash values.

Rework collects a reason, actionable feedback and required changes. The comparison reader fetches immutable server artifacts for prior/current attempts. Markdown is sanitized, raw HTML is removed, acceptance checklists stay read-only, and document contents links have unique targets across comparison panes.

Published AI definitions are read-only. Draft AI capability editing uses the current definition revision and the server's allowlist; core summary/classification/document/rework capabilities remain mandatory. Grounded answer jobs display Markdown and citations from the API.

```bash
pnpm check
pnpm format:check
```

The local check includes lint, type checking, unit tests, architecture/API contract checks and a production build. Playwright and a BA/PO readability review on the running stack remain pending because Docker/listening integration checks were deferred after automatic approval review exhausted its usage allowance. A frontend build does not verify runtime provider, database or storage behavior. Standalone Knowledge Search Vector/Hybrid modes still report capability unavailable through the API; advanced retrieval is implemented in the SDLC worker.
