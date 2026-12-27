import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { PageTitle, Card, Badge } from "../components";
import {
  useLiveWorkspace,
  useResource,
  Resource,
  ErrorNotice,
  capability,
} from "./context";
import { downloadEvidence, type Row } from "./client";
import {
  CommandForm,
  ActionButton,
  Details,
  Table,
  column,
  useDialog,
  classifications,
  row,
  list,
  items,
  key,
  str,
} from "./ui";
import { ticketFields, ticketBody } from "./ticket-intake";
import { UploadEvidence } from "./EvidenceUpload";
import { RequestActions } from "./RequestActions";
import { AiInvestigation } from "./AiInvestigation";
import "./detail-pages.css";
import { detailStatus } from "./detail-format";

const labels: Record<string, string> = {
  SOFTWARE_SUPPORT: "Software support",
  APPLICATION_ACCESS: "Application access",
  DEVICE_PROVISIONING: "Device provisioning",
};
export function TicketDetail() {
  const { projectId } = useLiveWorkspace(),
    { id = "" } = useParams(),
    query = useResource("ticketDetail", { projectId, ticketId: id }, {}, !!id),
    teams = useResource("teams", { projectId }, { limit: 100 });
  return (
    <Resource query={query}>
      {(ticket) => (
        <TicketView key={id} ticket={ticket} teams={items(teams.data)} />
      )}
    </Resource>
  );
}
function TicketView({ ticket: t, teams }: { ticket: Row; teams: Row[] }) {
  const id = key(t),
    [params, setParams] = useSearchParams(),
    selectedTab = params.get("tab") ?? "",
    tab = ["evidence", "activity", "related"].includes(selectedTab)
      ? selectedTab
      : "overview",
    setTab = (value: string) =>
      setParams(
        (prev) => {
          if (value === "overview") prev.delete("tab");
          else prev.set("tab", value);
          return prev;
        },
        { replace: true },
      ),
    finished = ["RESOLVED", "CLOSED"].includes(str(t.status)),
    dialog = useDialog(),
    navigate = useNavigate(),
    { locale } = useLiveWorkspace(),
    workflow = row(t.workflow),
    steps = list(workflow.steps),
    evidence = list(t.evidence),
    activity = list(t.activity).sort((a, b) =>
      str(b.createdAt).localeCompare(str(a.createdAt)),
    ),
    currentStep =
      steps.find((step) => key(step) === workflow.currentStepId) ??
      steps.find((step) =>
        ["RUNNING", "WAITING_REVIEW"].includes(str(step.state)),
      ),
    analysis = steps
      .flatMap((step) => list(step.attempts))
      .reverse()
      .map((attempt) => row(row(attempt.result).analysis))
      .find((value) => value.contractVersion),
    owner =
      str(
        row(t.assigneeTeam).name ??
          t.assigneeTeamName ??
          teams.find((team) => key(team) === t.assigneeTeamId)?.name,
      ) || "Unassigned";
  const date = (value: unknown) =>
    value && !Number.isNaN(Date.parse(str(value)))
      ? new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(str(value)))
      : "Not recorded";
  const tabs = [
    ["overview", "Overview"],
    ["evidence", `Evidence (${evidence.length})`],
    ["activity", `Activity (${activity.length})`],
    ["related", `Related (${list(t.links).length})`],
  ];
  return (
    <div className="ticket-detail-page">
      <Link className="detail-back" to="/tickets">
        ← All tickets
      </Link>
      <PageTitle
        title={`${str(t.ticketKey) || id} · ${str(t.title)}`}
        subtitle={`${labels[str(t.type)] || str(t.type).replaceAll("_", " ")} · Opened ${date(t.createdAt)}`}
      >
        <Link
          className="btn"
          to={`/copilot?ticketId=${encodeURIComponent(id)}`}
        >
          ✦ Ask Copilot
        </Link>
        {finished && (
          <Link className="btn" to="/workflows/runtime?view=successful">
            Successful tickets
          </Link>
        )}
        {capability(t, "canEditDraft") && !t.workflow && (
          <button
            className="btn"
            onClick={() =>
              dialog.open(
                "Edit ticket",
                <CommandForm
                  title="Edit ticket"
                  input={{
                    operation: "patchTicket",
                    params: { ticketId: id },
                    version: t.version,
                  }}
                  fields={ticketFields(teams, t, false)}
                  build={ticketBody}
                  onDone={dialog.close}
                />,
              )
            }
          >
            Edit intake
          </button>
        )}
        {!t.workflow && capability(t, "canStartWorkflow") && (
          <ActionButton
            input={{ operation: "start", params: { ticketId: id } }}
            onDone={(result) => navigate("/workflows/runtime/" + key(result))}
          >
            Start workflow
          </ActionButton>
        )}
        {capability(t, "canClarify") && (
          <button
            className="btn primary"
            onClick={() =>
              dialog.open(
                "Clarify request",
                <CommandForm
                  title="Clarify request"
                  input={{
                    operation: "clarifyTicket",
                    params: { ticketId: id },
                    version: t.version,
                  }}
                  fields={[
                    {
                      name: "message",
                      label:
                        str(t.type) === "APPLICATION_ACCESS"
                          ? "Missing application and role"
                          : "Missing information",
                      kind: "textarea",
                      required: true,
                      hint: "Provide only the details requested. Do not include passwords or secret values.",
                    },
                  ]}
                  submit="Submit clarification"
                  build={(values) => ({
                    message: str(values.message).trim(),
                  })}
                  onDone={dialog.close}
                />,
              )
            }
          >
            Clarify request
          </button>
        )}
        {Boolean(t.workflow) && (
          <Link
            className="btn primary"
            to={`/workflows/runtime/${key(workflow)}`}
          >
            Open workflow →
          </Link>
        )}
      </PageTitle>
      <div className="detail-meta-strip">
        <div className="detail-status">
          <Badge>{detailStatus(t.status)}</Badge>
          <Badge>{str(t.priority) || "P3"}</Badge>
          {t.environment ? (
            <span className="pill">{str(t.environment)}</span>
          ) : null}
        </div>
        <dl>
          <div>
            <dt>Assigned team</dt>
            <dd>{owner}</dd>
          </div>
          <div>
            <dt>Service</dt>
            <dd>{str(t.service ?? t.component) || "Not specified"}</dd>
          </div>
          <div>
            <dt>SLA target</dt>
            <dd>
              {t.slaTarget || t.slaDueAt
                ? date(t.slaTarget ?? t.slaDueAt)
                : "Not set"}
            </dd>
          </div>
        </dl>
      </div>
      <div className="ticket-detail-layout">
        <div className="ticket-primary">
          <div
            className="detail-tabs"
            role="tablist"
            aria-label="Ticket sections"
            onKeyDown={(event) => {
              const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
              if (!keys.includes(event.key)) return;
              event.preventDefault();
              const focused = (event.target as HTMLElement).closest(
                '[role="tab"]',
              )?.id;
              const index = tabs.findIndex(
                ([value]) => `ticket-tab-${value}` === focused,
              );
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : (index +
                        (event.key === "ArrowRight" ? 1 : -1) +
                        tabs.length) %
                      tabs.length;
              const value = tabs[next]![0]!;
              setTab(value);
              document.getElementById(`ticket-tab-${value}`)?.focus();
            }}
          >
            {tabs.map(([value, label]) => (
              <button
                key={value}
                id={`ticket-tab-${value}`}
                role="tab"
                aria-selected={tab === value}
                tabIndex={tab === value ? 0 : -1}
                aria-controls="ticket-panel"
                onClick={() => setTab(value!)}
                className={tab === value ? "active" : ""}
              >
                {label}
              </button>
            ))}
          </div>
          <section
            id="ticket-panel"
            role="tabpanel"
            aria-labelledby={`ticket-tab-${tab}`}
            className="detail-panel"
          >
            {tab === "overview" && (
              <>
                {["APPLICATION_ACCESS", "DEVICE_PROVISIONING"].includes(
                  str(t.type),
                ) && <RequestActions ticket={t} />}
                <Card title="Summary">
                  <p className="ticket-description">
                    {str(t.description) || "No description provided."}
                  </p>
                  <dl className="ticket-outcomes">
                    {[
                      ["Business impact", t.impact],
                      ["Expected", t.expected],
                      ["Observed", t.actual],
                    ]
                      .filter(([, value]) => value)
                      .map(([label, value]) => (
                        <div key={str(label)}>
                          <dt>{str(label)}</dt>
                          <dd>{str(value)}</dd>
                        </div>
                      ))}
                  </dl>
                  <details className="detail-disclosure">
                    <summary>Intake details</summary>
                    <dl className="detail-definition">
                      {[
                        ["Requester", t.requesterName || t.requesterId],
                        [
                          "First observed",
                          t.firstObservedAt ? date(t.firstObservedAt) : null,
                        ],
                        ["Build / version", t.buildVersion],
                        ["Affected users", t.affectedUsers],
                        ["Urgency", t.urgency],
                      ]
                        .filter(([, value]) => value)
                        .map(([label, value]) => (
                          <div key={str(label)}>
                            <dt>{str(label)}</dt>
                            <dd>{str(value)}</dd>
                          </div>
                        ))}
                    </dl>
                    {Array.isArray(t.tags) && t.tags.length > 0 && (
                      <div className="actions">
                        {t.tags.map((tag) => (
                          <span className="pill" key={str(tag)}>
                            {str(tag)}
                          </span>
                        ))}
                      </div>
                    )}
                  </details>
                </Card>
                {analysis && <AiInvestigation analysis={analysis} compact />}
                {((Array.isArray(t.reproduction) &&
                  t.reproduction.length > 0) ||
                  (Array.isArray(t.acceptance) && t.acceptance.length > 0)) && (
                  <Card title="Validation">
                    <div className="validation-columns">
                      {[
                        ["Reproduction steps", t.reproduction],
                        ["Acceptance criteria", t.acceptance],
                      ].map(([label, values]) =>
                        Array.isArray(values) && values.length > 0 ? (
                          <section key={str(label)}>
                            <h3>{str(label)}</h3>
                            <ol>
                              {values.map((value, index) => (
                                <li key={index}>{str(value)}</li>
                              ))}
                            </ol>
                          </section>
                        ) : null,
                      )}
                    </div>
                  </Card>
                )}
              </>
            )}
            {tab === "evidence" && (
              <Card
                title="Evidence"
                badge={
                  <button
                    className="btn tiny"
                    onClick={() =>
                      dialog.open(
                        "Upload attachment",
                        <UploadEvidence ticketId={id} />,
                      )
                    }
                  >
                    Attach file
                  </button>
                }
              >
                {evidence.map((item) => (
                  <details className="evidence-row" key={key(item)}>
                    <summary>
                      <strong>{str(item.title)}</strong>
                      <Badge>{str(item.scanState)}</Badge>
                    </summary>
                    <div className="evidence-body">
                      <p className="small muted">
                        {str(item.kind)} · {date(item.createdAt)}
                      </p>
                      {item.excerpt ? <pre>{str(item.excerpt)}</pre> : null}
                      <button
                        className="btn tiny"
                        onClick={() =>
                          void downloadEvidence(id, item)
                            .then((result) =>
                              dialog.open(
                                str(item.title),
                                <Details value={result} />,
                              ),
                            )
                            .catch((error) =>
                              dialog.open(
                                "Evidence unavailable",
                                <ErrorNotice error={error} />,
                              ),
                            )
                        }
                      >
                        Open evidence
                      </button>
                    </div>
                  </details>
                ))}
                {!evidence.length && (
                  <p className="muted">No evidence attached.</p>
                )}
                <button
                  className="btn detail-secondary-action"
                  onClick={() =>
                    dialog.open(
                      "Attach evidence",
                      <CommandForm
                        title="Attach evidence"
                        input={{
                          operation: "evidence",
                          params: { ticketId: id },
                        }}
                        fields={[
                          {
                            name: "title",
                            label: "Evidence title",
                            required: true,
                          },
                          {
                            name: "kind",
                            label: "Evidence kind",
                            required: true,
                            value: "Diagnostic log",
                          },
                          {
                            name: "classification",
                            label: "Classification",
                            kind: "select",
                            options: classifications,
                            required: true,
                            value: "INTERNAL",
                          },
                          {
                            name: "excerpt",
                            label: "Sanitized excerpt",
                            kind: "textarea",
                            required: true,
                          },
                        ]}
                        onDone={dialog.close}
                      />,
                    )
                  }
                >
                  Add text evidence
                </button>
              </Card>
            )}
            {tab === "activity" && (
              <Card title="Activity">
                <Activity events={activity} date={date} />
              </Card>
            )}
            {tab === "related" && (
              <Card title="Related tickets">
                <Table
                  rows={list(t.links)}
                  columns={[
                    {
                      label: "Ticket",
                      render: (related) => (
                        <Link
                          to={`/tickets/${encodeURIComponent(str(related.relatedTicketId))}`}
                        >
                          {str(
                            related.relatedTicketKey ?? related.relatedTicketId,
                          )}
                        </Link>
                      ),
                    },
                    column("relationType", "Relationship"),
                  ]}
                />
                <details className="detail-disclosure">
                  <summary>Link a ticket</summary>
                  <CommandForm
                    title="Link related ticket"
                    input={{
                      operation: "linkTicket",
                      params: { ticketId: id },
                    }}
                    fields={[
                      {
                        name: "relatedTicketId",
                        label: "Related ticket ID",
                        required: true,
                      },
                      {
                        name: "relationType",
                        label: "Relationship",
                        required: true,
                        value: "RELATED",
                      },
                    ]}
                  />
                </details>
              </Card>
            )}
          </section>
        </div>
        <aside className="ticket-secondary" aria-label="Ticket context">
          <Card
            title="Workflow"
            badge={
              <Badge>
                {detailStatus(workflow.status) ||
                  (finished ? "Completed" : "Not started")}
              </Badge>
            }
          >
            {t.workflow ? (
              <>
                <p className="context-title">
                  {str(workflow.templateLabel ?? workflow.templateName) ||
                    "Published workflow"}
                </p>
                <div className="workflow-progress">
                  <span
                    style={{
                      width: `${steps.length ? (steps.filter((step) => step.state === "APPROVED").length / steps.length) * 100 : 0}%`,
                    }}
                  />
                </div>
                <p className="small muted">
                  {steps.filter((step) => step.state === "APPROVED").length} of{" "}
                  {steps.length} steps complete
                </p>
                {currentStep && (
                  <div className="current-step-summary">
                    <span className="tagline">Current step</span>
                    <strong>{str(row(currentStep.node).name)}</strong>
                    <Badge>{detailStatus(currentStep.state)}</Badge>
                  </div>
                )}
                <Link
                  className="detail-text-link"
                  to={`/workflows/runtime/${key(workflow)}`}
                >
                  View steps & action plan →
                </Link>
              </>
            ) : (
              <p className="muted small">
                {finished
                  ? "This ticket is complete. Review its execution in Activity."
                  : "Start the assigned workflow to begin investigation."}
              </p>
            )}
          </Card>
          <Card title="Latest activity">
            {activity.length ? (
              <Activity events={activity.slice(0, 3)} date={date} />
            ) : (
              <p className="muted small">No activity yet.</p>
            )}
            <button
              className="detail-text-link"
              onClick={() => setTab("activity")}
            >
              View all activity →
            </button>
          </Card>
        </aside>
      </div>
      {dialog.element}
    </div>
  );
}
function Activity({
  events,
  date,
}: {
  events: Row[];
  date: (value: unknown) => string;
}) {
  return (
    <ol className="detail-activity">
      {events.map((event, index) => (
        <li key={key(event) || index}>
          <strong>{str(event.eventType)}</strong>
          <time dateTime={str(event.createdAt)}>{date(event.createdAt)}</time>
          {event.actorName ? <span>{str(event.actorName)}</span> : null}
        </li>
      ))}
      {!events.length && <li>No activity recorded yet.</li>}
    </ol>
  );
}
