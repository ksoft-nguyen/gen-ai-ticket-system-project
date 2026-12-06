# Focused ticket and runtime views

Ticket Details uses Overview, Evidence, Activity and Related sections. A compact metadata strip shows status, priority, service, team and SLA. The context column shows current workflow progress and recent activity. Intake metadata and detailed AI findings are available on demand. Dates use the workspace locale.

Workflow Runtime uses a step navigator and Output, Action plan, Input and Review package sections. Original documents have a bounded, keyboard-accessible reading area; technical hashes are grouped in a disclosure and retained in the original downloads. Mobile steps scroll horizontally. Published step names and order remain unchanged.

## Edit an action plan

1. Open the current workflow step awaiting review.
2. Select **Edit action plan** or **Action plan → Edit plan**.
3. Edit Markdown and use **Preview** to inspect the rendered result.
4. Enter a change summary and select **Save plan revision**.
5. An independent reviewer opens the new package and reviews `plan.md` together with the original evidence.

Engineering roles can edit the current pending plan when they can read its ticket and evidence. Approved, historical and non-current attempts are read only. The named approver cannot author their assigned revision. Each save creates an immutable human revision, supersedes the old pending review and creates a package bound to the original result and the new plan hash. Original AI results, artifacts and downloads are retained. Stale saves return a conflict and keep the editor text. Idempotent retries recheck current evidence permissions; authors cannot approve their own changes.

The Data Platform owns additive migration `0022_workflow_plan_revisions.sql` and the schema inventory. Business Platform exposes `GET` and `PATCH /api/v1/attempts/:attemptId/plan`; PATCH requires `Idempotency-Key`, `If-Match` and the reviewed `expectedVersion`. No external change is executed by saving a plan.

## Verification

The local migration and schema inventory match. The full disposable migration harness passed fresh installation, repetition, legacy upgrade, immutable revision, scope and principal-permission checks. Web lint, type checking, architecture/API synchronization, build and 20 unit tests passed. The browser suite passed 56 scenarios, including plan persistence, conflicts, original document preservation, read-only approval state and mobile accessibility. Business checks passed 46 tests; eight tests requiring a dedicated integration-test database remain skipped.

The actual local browser saved revision 1 on the existing synthetic test ticket `INC-3001`. It verified persistence after reload, retry idempotency, stale-edit rejection, the new independent review package and unchanged AI results/artifacts. The plan remains awaiting review. No existing ticket was reset and no approval was issued.

Screenshots and sanitized test evidence are stored locally under `.local/evidence/ticket-runtime-plan-editing/` (ignored by Git).
