import { lazy, Suspense, useCallback, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { PageTitle, Card, Badge, Modal } from "../components";
import {
  useLiveWorkspace,
  useResource,
  Resource,
  canManage,
  canAdmin,
  capability,
  ErrorNotice,
  useCommand,
} from "./context";
import { read, type Row } from "./client";
import {
  CommandForm,
  ActionButton,
  Listing,
  Details,
  Download,
  column,
  statusColumn,
  useDialog,
  items,
  ticketTypes,
  row,
  list,
  key,
  str,
} from "./ui";
import { WorkflowTemplateSidebar } from "./WorkflowTemplateSidebar";
import "./bpmn.css";
const BpmnDesigner = lazy(() =>
  import("./BpmnDesigner").then((module) => ({ default: module.BpmnDesigner })),
);

export function Templates() {
  const { projectId, role } = useLiveWorkspace(),
    dialog = useDialog(),
    navigate = useNavigate(),
    [includeDrafts, setIncludeDrafts] = useState(false),
    templates = useResource(
      "templates",
      {},
      { includeDrafts: String(includeDrafts), projectId },
    );
  return (
    <>
      <PageTitle title="Workflow Template Registry">
        <button
          className="btn"
          onClick={() => setIncludeDrafts(!includeDrafts)}
        >
          {includeDrafts ? "Published only" : "Include drafts"}
        </button>
        {canManage(role) && (
          <button
            className="btn primary"
            onClick={() =>
              dialog.open(
                "Create workflow template",
                <CommandForm
                  title="Create workflow template"
                  input={{ operation: "createTemplate" }}
                  fields={[
                    { name: "name", label: "Workflow name", required: true },
                    {
                      name: "category",
                      label: "Request type",
                      kind: "select",
                      options: ticketTypes,
                      required: true,
                      value: ticketTypes[0],
                    },
                    { name: "summary", label: "Summary", kind: "textarea" },
                  ]}
                  build={(v) => ({ ...v, projectId })}
                  onDone={(r) => {
                    dialog.close();
                    navigate("/workflows/designer/" + key(r));
                  }}
                />,
              )
            }
          >
            Create template
          </button>
        )}
      </PageTitle>
      <Resource query={templates}>
        {(data) => (
          <div className="grid grid-2 template-grid">
            {items(data)
              .filter((t) => !t.projectId || str(t.projectId) === projectId)
              .map((t) => (
                <Card key={key(t)} large>
                  <div className="between" style={{ marginBottom: 10 }}>
                    <span className="pill blue">
                      {str(t.category ?? t.type).replaceAll("_", " ") ||
                        "SDLC WORKFLOW"}
                    </span>
                    <Badge>{str(t.status)}</Badge>
                  </div>
                  <h2 style={{ margin: "0 0 7px" }}>{str(t.name)}</h2>
                  {Boolean(t.summary) && (
                    <p className="small muted">{str(t.summary)}</p>
                  )}
                  <details className="template-spec-details">
                    <summary>Template details</summary>
                    <div className="template-spec-grid">
                      {[
                        [
                          "Typical trigger",
                          str(t.trigger) ||
                            str(t.category).replaceAll("_", " ") ||
                            "SDLC request",
                        ],
                        [
                          "Required evidence",
                          Array.isArray(t.inputRequirements)
                            ? t.inputRequirements.slice(0, 2).join("; ")
                            : "Project ticket context",
                        ],
                        [
                          "Expected outputs",
                          Array.isArray(t.expectedOutputs)
                            ? t.expectedOutputs.slice(0, 2).join("; ")
                            : "Reviewable step result",
                        ],
                        [
                          "Human verification",
                          str(t.reviewPolicy) || "Review before progressing",
                        ],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <span className="tagline">{label}</span>
                          <p>{value}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                  <div className="template-footer">
                    <div className="divider" />
                    <div className="between">
                      <span className="small muted">
                        Version {str(t.version)} ·{" "}
                        {list(row(t.definition).nodes).length} nodes ·{" "}
                        {list(row(t.definition).edges).length} links
                      </span>
                      <Link
                        className="btn tiny"
                        to={"/workflows/designer/" + encodeURIComponent(key(t))}
                      >
                        Open designer
                      </Link>
                    </div>
                  </div>
                </Card>
              ))}
            {!items(data).length && (
              <div className="card empty">
                No workflow templates available. Include drafts to see work in
                progress.
              </div>
            )}
          </div>
        )}
      </Resource>
      <Card
        title="Project workflow bindings"
        badge={
          canAdmin(role) && (
            <button
              className="btn"
              onClick={() =>
                dialog.open(
                  "Bind workflow",
                  <CommandForm
                    title="Bind workflow"
                    input={{
                      operation: "createBinding",
                      params: { projectId },
                    }}
                    fields={[
                      {
                        name: "ticketType",
                        label: "Request type",
                        kind: "select",
                        options: ticketTypes,
                        required: true,
                        value: ticketTypes[0],
                      },
                      {
                        name: "templateVersionId",
                        label: "Published template",
                        kind: "select",
                        options: items(templates.data)
                          .filter(
                            (t) =>
                              str(t.status) === "PUBLISHED" &&
                              (!t.projectId || str(t.projectId) === projectId),
                          )
                          .map((t) => ({
                            id: key(t),
                            name: str(t.name) + " · v" + str(t.version),
                          })),
                        required: true,
                      },
                    ]}
                    submit="Bind workflow"
                    onDone={dialog.close}
                  />,
                )
              }
            >
              Bind workflow
            </button>
          )
        }
      >
        <Listing
          operation="bindings"
          params={{ projectId }}
          columns={[
            column("ticketType", "Request type"),
            column("templateVersionId", "Pinned template"),
            column("createdAt", "Bound at"),
          ]}
        />
      </Card>
      {dialog.element}
    </>
  );
}
export function Designer() {
  const { id = "" } = useParams(),
    { projectId, role } = useLiveWorkspace(),
    navigate = useNavigate(),
    dialog = useDialog(),
    templates = useResource(
      "templates",
      {},
      { includeDrafts: "true", projectId, limit: "100" },
    ),
    bindings = useResource("bindings", { projectId }),
    versionId = id || key(items(templates.data)[0] ?? {}),
    query = useResource("templateVersion", { versionId }, {}, !!versionId);
  const [collapsed, setCollapsed] = useState(
      () => window.matchMedia("(max-width: 1024px)").matches,
    ),
    [search, setSearch] = useState("");
  const activeIds = new Set(
    items(bindings.data).map((binding) => str(binding.templateVersionId)),
  );
  function create() {
    dialog.open(
      "Create workflow template",
      <CommandForm
        title="Create workflow template"
        input={{ operation: "createTemplate" }}
        fields={[
          { name: "name", label: "Workflow name", required: true },
          {
            name: "category",
            label: "Request type",
            kind: "select",
            options: ticketTypes,
            required: true,
            value: ticketTypes[0],
          },
        ]}
        build={(values) => ({ ...values, projectId })}
        onDone={(result) => {
          dialog.close();
          navigate("/workflows/designer/" + key(result));
        }}
      />,
    );
  }
  return (
    <div
      className={`workflow-designer-page ${collapsed ? "flows-collapsed" : ""}`}
    >
      {!collapsed && (
        <>
          <button
            className="workflow-flows-scrim"
            aria-label="Close workflow list"
            onClick={() => setCollapsed(true)}
          />
          <WorkflowTemplateSidebar
            versions={items(templates.data)}
            selectedId={versionId}
            search={search}
            onSearch={setSearch}
            onCreate={create}
            onRefresh={() => {
              void templates.refetch();
              void bindings.refetch();
            }}
            onCollapse={() => setCollapsed(true)}
            canCreate={canManage(role)}
            activeIds={activeIds}
            error={templates.error}
          />
        </>
      )}
      {query.data ? (
        <DesignerBody
          key={key(query.data)}
          data={query.data}
          collapsed={collapsed}
          onToggleSidebar={() => setCollapsed(!collapsed)}
        />
      ) : (
        <div className="designer-loading">
          <Resource query={query}>
            {() => <p>Select a workflow or create a new one.</p>}
          </Resource>
        </div>
      )}
      {dialog.element}
    </div>
  );
}
function DesignerBody({
  data,
  collapsed,
  onToggleSidebar,
}: {
  data: Row;
  collapsed: boolean;
  onToggleSidebar: () => void;
}) {
  const { role } = useLiveWorkspace(),
    navigate = useNavigate();
  const [params, setParams] = useSearchParams(),
    panel = params.get("panel"),
    [validation, setValidation] = useState<Row | null>(null),
    [dirty, setDirty] = useState(false),
    [exported, setExported] = useState(""),
    [exportError, setExportError] = useState("");
  const editable = capability(data, "canEditDraft");
  const handleDirty = useCallback((value: boolean) => {
    setDirty(value);
    if (value) setValidation(null);
  }, []);
  const close = () => setParams({});
  const cloneForm = (
    <CommandForm
      title="Clone template"
      input={{ operation: "cloneTemplate", params: { versionId: key(data) } }}
      fields={[{ name: "version", label: "New version", required: true }]}
      submit="Clone as draft"
      onDone={(result) =>
        navigate("/workflows/designer/" + key(result) + "?panel=properties")
      }
    />
  );
  return (
    <>
      <Suspense
        fallback={
          <p className="designer-loading" role="status">
            Loading BPMN modeling tools…
          </p>
        }
      >
        <BpmnDesigner
          version={data}
          onDirtyChange={handleDirty}
          chrome={{
            collapsed,
            onToggleSidebar,
            onVersions: () => setParams({ panel: "history" }),
            onSettings: () => setParams({ panel: "settings" }),
            onStart: () => setParams({ panel: "start" }),
            onClone: () => setParams({ panel: "clone" }),
          }}
        />
      </Suspense>
      {panel === "history" && (
        <Modal title="Published versions" onClose={close}>
          <p className="small muted">
            Published versions are immutable. Clone a version to continue
            editing.
          </p>
          <Listing
            operation="templateVersions"
            params={{ templateId: data.templateId }}
            columns={[
              column("version", "Version"),
              statusColumn,
              {
                label: "Open",
                render: (version) => (
                  <Link
                    to={
                      "/workflows/designer/" + encodeURIComponent(key(version))
                    }
                  >
                    Inspect version
                  </Link>
                ),
              },
            ]}
          />
        </Modal>
      )}
      {panel === "clone" && (
        <Modal title="Edit workflow" onClose={close}>
          <p>
            This version is read-only. Create a draft to edit its diagram and
            properties.
          </p>
          {canManage(role) && cloneForm}
        </Modal>
      )}
      {panel === "settings" && (
        <Modal title="Workflow settings" onClose={close}>
          <div className="workflow-settings-summary">
            <h2>{str(data.name)}</h2>
            <Badge>{str(data.status)}</Badge>
            <p>
              Version {str(data.version)} · {key(data)}
            </p>
          </div>
          {canManage(role) && (
            <>
              {cloneForm}
              <div className="workflow-settings-actions">
                <ActionButton
                  input={{
                    operation: "validateTemplate",
                    params: { versionId: key(data) },
                  }}
                  onDone={setValidation}
                >
                  Validate saved version
                </ActionButton>
                <ActionButton
                  input={{
                    operation: "reviewTemplate",
                    params: { versionId: key(data) },
                  }}
                  disabled={!editable || dirty || validation?.valid === false}
                  onDone={(result) => navigate("/approvals/" + key(result))}
                >
                  Request publication review
                </ActionButton>
              </div>
            </>
          )}
          {dirty && (
            <p className="small muted">
              Save the BPMN draft before requesting publication review.
            </p>
          )}
          {validation && <Details value={validation} />}
          <button
            className="btn"
            onClick={() => {
              setExportError("");
              void read("exportTemplate", { versionId: key(data) })
                .then((result) => setExported(JSON.stringify(result, null, 2)))
                .catch((error) => setExportError(error.message));
            }}
          >
            Prepare JSON export
          </button>
          {exported && <Download value={exported} name="workflow.json" />}
          {exportError && <p role="alert">{exportError}</p>}
          {editable && !dirty && !row(data.definition).bpmnXml && (
            <details>
              <summary>Legacy JSON definition</summary>
              <CommandForm
                title="Save draft graph"
                input={{
                  operation: "saveDefinition",
                  params: { versionId: key(data) },
                  version: data.revision,
                }}
                fields={[
                  {
                    name: "definition",
                    label: "Legacy graph JSON",
                    kind: "json",
                    value: row(data.definition),
                    required: true,
                  },
                ]}
                build={(value) => row(value.definition)}
                submit="Save draft definition"
              />
            </details>
          )}
        </Modal>
      )}
      {panel === "start" && (
        <Modal title="Start workflow" onClose={close}>
          <StartTemplateWorkflow version={data} />
        </Modal>
      )}
    </>
  );
}
function StartTemplateWorkflow({ version }: { version: Row }) {
  const { projectId } = useLiveWorkspace(),
    navigate = useNavigate(),
    action = useCommand(),
    bindings = useResource("bindings", { projectId }),
    tickets = useResource("tickets", { projectId }, { limit: "100" }),
    [ticketId, setTicketId] = useState(""),
    [error, setError] = useState<unknown>(null);
  function currentTypes(records: Row[]) {
    const latest = new Map<string, Row>();
    for (const binding of [...records].sort((a, b) =>
      str(b.createdAt).localeCompare(str(a.createdAt)),
    ))
      if (!latest.has(str(binding.ticketType)))
        latest.set(str(binding.ticketType), binding);
    return [...latest.values()]
      .filter((binding) => str(binding.templateVersionId) === key(version))
      .map((binding) => str(binding.ticketType));
  }
  const types = currentTypes(items(bindings.data)),
    eligible = items(tickets.data).filter(
      (ticket) =>
        types.includes(str(ticket.type)) &&
        !key(row(ticket.workflow)) &&
        !["RESOLVED", "CANCELLED"].includes(str(ticket.status)),
    );
  return (
    <div className="workflow-start-form">
      <p>
        Start <strong>{str(version.name)}</strong> for a ticket using its
        published project binding.
      </p>
      <ErrorNotice
        error={bindings.error || tickets.error || error || action.error}
      />
      {str(version.status) !== "PUBLISHED" ? (
        <p>Publish this version before starting a workflow.</p>
      ) : !types.length ? (
        <p>
          This version is not the current workflow binding for a request type.
          Manage bindings in the{" "}
          <Link to="/workflows/templates">template registry</Link>.
        </p>
      ) : (
        <>
          <label className="field">
            Ticket
            <select
              className="select"
              aria-label="Ticket to start"
              value={ticketId}
              onChange={(event) => setTicketId(event.target.value)}
            >
              <option value="">Select an eligible ticket</option>
              {eligible.map((ticket) => (
                <option key={key(ticket)} value={key(ticket)}>
                  {str(ticket.ticketKey)} · {str(ticket.title)}
                </option>
              ))}
            </select>
          </label>
          {!eligible.length && (
            <p>
              No eligible tickets are available. Open{" "}
              <Link to="/tickets">Tickets</Link> to create or view a request.
            </p>
          )}
          <button
            className="btn primary"
            disabled={!ticketId || action.pending}
            onClick={() => {
              setError(null);
              void (async () => {
                const fresh = await read("bindings", { projectId });
                const ticket = eligible.find((item) => key(item) === ticketId);
                if (
                  !ticket ||
                  !currentTypes(items(fresh)).includes(str(ticket.type))
                )
                  throw Error(
                    "The workflow binding changed. Refresh before starting.",
                  );
                const result = await action.execute({
                  operation: "start",
                  params: { ticketId },
                });
                navigate("/workflows/runtime/" + key(result));
              })().catch(setError);
            }}
          >
            {action.pending ? "Starting…" : "Start selected ticket"}
          </button>
        </>
      )}
    </div>
  );
}
