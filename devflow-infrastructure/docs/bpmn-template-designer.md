# BPMN workflow template designer

The Workflow Designer embeds the bpmn-js modeler and its standard properties panel.
It saves BPMN 2.0 XML and a server-derived execution projection with the existing
versioned template. The execution profile remains **`devflow-reviewed-v1`**: one
linear process, with independent human review of every executable step.

## Create and modify a template

1. Open **Workflow Templates → Create template**, use **New** in the designer's
   **Flows** sidebar, or open a published version and select **Edit → Clone as
   draft**. Published and submitted versions open in a navigable viewer.
2. Select **Edit**, **Properties** or **Modeling tools** to reveal modeling
   controls. Use the palette and context tools to create, append, connect, reconnect, replace,
   move, resize and delete BPMN elements. Standard events, tasks, gateways, pools,
   lanes, annotations and subprocess modeling remain available.
3. Select an element on the canvas or through **Select BPMN element** in the inspector. The standard
   properties panel edits names, identifiers, documentation and BPMN properties.
   **DevFlow execution** configures the reviewed executor and AI capabilities.
4. Select the process to set **Eligible for execution**. Use **Modeling tools → Validate BPMN** to
   check the current unsaved model against the backend's execution profile.
5. Select **Save workflow** in the header, or **Modeling tools → Save BPMN draft**.
   Open **Workflow settings** to validate the saved version and request publication review.
   A different authorized reviewer must approve the exact saved definition.

The modeler includes undo/redo, copy/paste, search, hand/lasso/space tools,
connection and label editing, multi-selection alignment/distribution and
subprocess navigation. The editor also supports multiple diagram views and
fullscreen mode. Keyboard shortcuts operate while the canvas has focus.

The header's **Import Workflow** and **Export Workflow** use BPMN XML. The
**Modeling tools** menu also provides **Import BPMN**, **XML source**, **Export
BPMN** and **Export SVG** for a full
document round trip. XML source editing exposes standard model fields beyond
the visible properties panel; parsing succeeds before it replaces the canvas.
Source changes remain local until saved. Unapplied advanced JSON configuration
must be applied before saving or switching selection.

## Reference layout

The designer is wrapped by the AI ticket system's main sidebar and header,
including project selection, search and account controls. It fills the remaining
workspace height with a searchable Flows sidebar, a narrow tool rail, a workflow
header and a 26-pixel graph-paper canvas. At 2259 × 1026, the main navigation is
246 pixels and the application header is 70 pixels; inside that shell the Flows
sidebar is 432 pixels, the rail is 72 pixels and the workflow header is 108 pixels.
The standard properties panel and advanced actions open
on demand, leaving the resting diagram uncluttered. The sidebar and inspector
become drawers on small screens; the application menu still opens the main
navigation above them. Project switching waits for the unsaved-change guard
before applying the new project context. Existing workflows supply the diagram contents.

The header provides **Published Versions**, **Export Workflow**, **Import
Workflow**, **Start Workflow** and **Edit**. History and settings open in dialogs.
Starting requires a published version currently bound to the ticket type and an
eligible ticket without a workflow; the client rechecks bindings before the
existing start command, and backend authorization and validation remain authoritative.
No execution semantics changed. The delete button is disabled because template
deletion is not available in the API; the power icon opens status and settings.

## Modeling and execution are separate

| BPMN construct                                                                                                                                           | Reviewed runtime mapping                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| One plain start and one plain end event                                                                                                                  | Entry/exit of the pinned process                                             |
| User task                                                                                                                                                | Independent human-review package                                             |
| Service task configured as AI                                                                                                                            | `investigate` or `incident-triage`                                           |
| Service task configured as integration                                                                                                                   | `action-draft`; no automatic external write                                  |
| Generic task                                                                                                                                             | Explicit compatible DevFlow task/AI/review/draft operation                   |
| Lanes, text annotations and documentation                                                                                                                | Model metadata; project authorization remains authoritative                  |
| Gateways, subprocesses, event triggers, multi-instance/loops, conditional/default flows, multiple participants/processes, message/data/resource bindings | Authorable draft models; publication is blocked with element-specific issues |

The editor is not a general BPMN process engine. It does not execute scripts,
FEEL expressions, timers, arbitrary service implementations, vendor execution
extensions, parallel paths or subprocesses. Standard modeling features are
preserved in XML without silently translating them into linear execution.
Mandatory AI capabilities and independent review cannot be disabled by template
metadata. The runtime still uses the configured business authorization and
checklist policies.

## API and persistence

| Operation          | Endpoint                                                    | Behavior                                                      |
| ------------------ | ----------------------------------------------------------- | ------------------------------------------------------------- |
| `templateBpmn`     | `GET /api/v1/template-versions/:versionId/bpmn`             | XML, revision, profile, state and edit capability             |
| `saveBpmn`         | `PUT /api/v1/template-versions/:versionId/bpmn`             | `{ "xml": "..." }`; requires `Idempotency-Key` and `If-Match` |
| `validateBpmn`     | `POST /api/v1/template-versions/:versionId/bpmn/validation` | Validates unsaved XML without changing the stored draft       |
| `validateTemplate` | Existing saved-version validation endpoint                  | Revalidates XML and its stored execution projection           |
| `reviewTemplate`   | Existing publication request endpoint                       | Rejects incompatible definitions before creating a review     |

XML is stored as `definition.bpmnXml` in the existing JSONB definition, alongside
`bpmnFormat`, `bpmnProfile`, nodes, edges and review metadata. The backend parses
the XML and derives the graph; it never accepts a client-provided graph for a
BPMN save. Updating XML, replacing derived graph rows, advancing the revision,
recording audit and storing the idempotent response occur in one transaction.
The definition hash covers the XML and projection, including layout and metadata.

Validation also runs before publication approval and before runtime start. A
changed projection cannot be substituted for the reviewed XML. Published
definitions remain protected by the existing database immutability trigger.
No new database migration is required, and Data Platform retains DDL ownership.

Legacy JSON versions are adapted to BPMN on read, without rewriting their stored
definition, hash, revision, approvals or running instances. The first BPMN save
adopts XML for that draft. JSON-only edits are then rejected with
`BPMN_EDITOR_REQUIRED`, preserving the complete model and layout. Clone and
validation operations follow the same private-draft read restrictions as export.

## Editing and failure behavior

- Polling and transient read failures retain the mounted editor and local changes.
- Another server revision produces a conflict banner; local edits remain available
  for export. Reloading the server version is explicit.
- Identical failed save retries retain their idempotency key. A different command
  receives a different key. Stale revisions cannot overwrite a newer version.
- Navigation and browser unload protect unsaved changes. Publication actions are
  disabled while local changes or a server conflict remain.
- Imports are bounded to 120,000 UTF-8 bytes. The server additionally bounds IDs,
  top-level nodes, sequence flows and total model elements. It rejects malformed
  XML, unresolved/duplicate references, lossy imports, DTDs, entities and external
  stylesheets. It never resolves external XML resources or runs model code.
- Unknown extensions that cannot be round-tripped are rejected rather than
  silently discarded. Use standard BPMN and the registered DevFlow extension.

## Packages and contracts

The Web repository pins `bpmn-js` 18.33.1, `bpmn-js-properties-panel` 5.65.4,
`@bpmn-io/properties-panel` 3.60.3 and `bpmn-moddle` 10.4.0. The backend pins the
same moddle parser. The original bpmn.io attribution remains visible.

The producer-owned extension descriptor is exported from Business Platform to
`contracts/bpmn/devflow.json`. The existing frontend contract synchronization
copies it to `src/shared/api/generated/bpmn-moddle.json`. CI checks descriptor and
operation-catalog drift. Modeling tools load in a separate lazy chunk when the
designer opens; registry, ticket and Copilot routes do not eagerly load them.

The production Content Security Policy permits inline **style attributes** for
native BPMN positioning and SVG icons through `style-src-attr 'unsafe-inline'`.
Stylesheet elements, scripts and API connections retain their same-origin
restrictions. The production-browser check verifies that native modeling works
without CSP violations; the development server does not exercise this header.
See the [CSP style directive reference](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/style-src-elem)
for the distinction between stylesheet elements and style attributes.

Integration follows the [bpmn-js walkthrough](https://bpmn.io/toolkit/bpmn-js/walkthrough/)
and [official properties-panel example](https://github.com/bpmn-io/bpmn-js-examples/tree/main/properties-panel).

## Verification commands

```bash
# devflow-business-platform
pnpm check
pnpm contracts:export
# Use only an isolated migrated/seeded database for integration tests.
V12_DATABASE_URL=postgresql://... pnpm test

# devflow-web
pnpm sync:workspace-api
pnpm check
E2E_ENVIRONMENT=ui-mocked E2E_START_WEB=true pnpm exec playwright test --project=ui-chromium

# devflow-infrastructure/docker
docker compose build business-api workflow-worker workspace-worker business-db-contract web
docker compose up -d --wait business-api workflow-worker workspace-worker web
```

The backend tests cover XML round trips, parsing limits, unsupported semantics,
private-draft authorization, immutable versions, authoritative projection,
idempotency, optimistic concurrency and PostgreSQL publication/binding/execution.
Browser tests exercise the real modeler, native property edits, shape creation,
history, XML/SVG exports, source editing, gateway drafts, issue selection,
conflicts, navigation protection and mobile layout.

## Verified local delivery

The local Docker stack was rebuilt and applied on 2026-12-05. Verification passed:

- **82 backend tests**, including the full PostgreSQL lifecycle in a disposable
  database. The disposable database was removed after verification.
- **20 frontend unit tests** and **63 browser UI tests**, plus lint, type checks,
  architecture checks, formatting and generated API/descriptor consistency.
- The existing **410-column** read-only database compatibility check; no DDL change.
- A production-browser check through Nginx and the running API: native properties,
  XML persistence, reload after sign-in, validation, BPMN/SVG exports, XML source,
  read-only published versions and mobile layout. No browser exceptions or CSP
  violations remained.
- All **11 local application and infrastructure services** healthy.

A synthetic **BPMN designer verification** draft remains in the Payment project
for inspection. It was cloned from the published incident-triage template and
was not submitted for publication. Sanitized screenshots and its direct local
URL are recorded in `.local/evidence/bpmn-template-designer/verification.json`
inside Infrastructure; this evidence directory is ignored by Git.

### Reference layout delivery — 2026-12-06

The web image was rebuilt and applied with the supplied reference layout. The
frontend checks passed: **20 unit tests**, **68 browser UI cases** across the full
suite and targeted additions, lint, type checks, formatting, architecture checks,
API/descriptor consistency and a production build. New browser cases cover the
reference proportions, workflow search and dialogs, mobile drawers, starting an
eligible ticket and rejecting a changed binding before the start command.

The production Nginx/API check verified the desktop geometry, read-only published
viewer, version history, settings, native property persistence with revision and
idempotency headers, validation, BPMN/SVG exports, sign-in/reload and mobile
drawers. It recorded zero browser exceptions or CSP violations. All 11 local
services remain healthy. Backend code and execution semantics were unchanged.

A separate synthetic **Designer style verification** draft remains unpublished
in the Payment project. Its direct local URL, screenshots and measured geometry
are in `.local/evidence/workflow-designer-reference/verification.json`.

### Shared workspace layout

The designer now uses the AI ticket system's regular sidebar and header, with
Workflow Designer highlighted in navigation. Its canvas fits the height below
the shared header. The internal Flows list, tool rail and workflow actions retain
the reference styling. Tablet and mobile widths use drawers, and system
navigation and dialogs appear above designer controls. Project changes are
applied after navigation clears the existing unsaved BPMN guard.

Verification passed for 20 frontend unit tests, 70 browser UI cases across the
full suite and targeted additions, static checks and production builds. The
production browser check covers desktop, laptop, tablet and mobile, history and
settings dialogs, properties, workspace search and project switching, with no
stored workflow changes. Updated screenshots and measurements are in
`.local/evidence/workflow-designer-shell/verification.json`.
