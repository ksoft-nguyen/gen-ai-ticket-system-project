import "./detail-pages.css";
import { detailStatus } from "./detail-format";
import { ticketFields, ticketBody } from "./ticket-intake";
import { RequestApprovalQueue } from "./RequestActions";
import { ActionPlanEditor } from "./ActionPlanEditor";
import { AiInvestigation, AttemptComparison } from "./AiInvestigation";
import { useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageTitle, Card, Kpi, Badge } from "../components";
import { MarkdownDocumentReader } from "../../workflow-runtime";
import {
  useLiveWorkspace,
  useResource,
  Resource,
  ErrorNotice,
  capability,
} from "./context";
import { textArtifact, type Row } from "./client";
import {
  Listing,
  Table,
  column,
  statusColumn,
  CommandForm,
  Details,
  Download,
  useDialog,
  ticketTypes,
  asLines,
  row,
  list,
  items,
  key,
  str,
} from "./ui";

const ticketColumns = [
  {
    label: "Ticket",
    render: (t: Row) => (
      <>
        <Link className="linkbtn" to={"/tickets/" + encodeURIComponent(key(t))}>
          {str(t.ticketKey) || key(t)}
        </Link>
        <div className="ticket-table-title">{str(t.title)}</div>
        <div className="muted small">{str(t.type).replaceAll("_", " ")}</div>
      </>
    ),
  },
  {
    label: "Priority",
    render: (t: Row) => <Badge>{str(t.priority) || "Unassigned"}</Badge>,
  },
  {
    label: "Assigned team",
    render: (t: Row) =>
      str(row(t.assigneeTeam).name ?? t.assigneeTeamName ?? t.assigneeTeamId) ||
      "Unassigned",
  },
  statusColumn,
  {
    label: "Actions",
    render: (t: Row) => (
      <Link
        className="btn tiny"
        to={"/tickets/" + encodeURIComponent(key(t))}
        aria-label={`Open ${str(t.ticketKey) || key(t)}`}
      >
        Open
      </Link>
    ),
  },
];
function useTicketColumns() {
  const { projectId } = useLiveWorkspace();
  const teams = useResource("teams", { projectId }, { limit: 100 });
  return ticketColumns.map((column) =>
    column.label === "Assigned team"
      ? {
          ...column,
          render: (ticket: Row) =>
            str(
              items(teams.data).find(
                (team) => key(team) === str(ticket.assigneeTeamId),
              )?.name,
            ) || column.render(ticket),
        }
      : column,
  );
}
function CreateTicketButton() {
  const { projectId } = useLiveWorkspace(),
    teams = useResource("teams", { projectId }, { limit: 100 }),
    dialog = useDialog(),
    navigate = useNavigate();
  return (
    <>
      <button
        className="btn primary"
        onClick={() =>
          dialog.open(
            "Create Engineering Ticket",
            <CommandForm
              title="Create ticket"
              input={{ operation: "createTicket", params: { projectId } }}
              fields={ticketFields(items(teams.data))}
              build={ticketBody}
              submit="Create ticket"
              onDone={(r) => {
                dialog.close();
                navigate("/tickets/" + encodeURIComponent(key(r)));
              }}
            />,
          )
        }
      >
        + Create Ticket
      </button>
      {dialog.element}
    </>
  );
}
export function Dashboard() {
  const columns = useTicketColumns();
  const { projectId } = useLiveWorkspace(),
    query = useResource("dashboard", { projectId });
  return (
    <>
      <PageTitle title="Engineering Service Desk">
        <Link className="btn" to="/workflows/runtime">
          ▷ Review workflows
        </Link>
        <CreateTicketButton />
      </PageTitle>
      <Resource query={query}>
        {(d) => (
          <>
            <div className="grid grid-4">
              <Kpi
                label="Total project tickets"
                value={Number(d.totalTickets ?? 0)}
              />
              <Kpi label="Open / active" value={Number(d.activeTickets ?? 0)} />
              <Kpi
                label="Awaiting human review"
                value={Number(d.awaitingReview ?? 0)}
              />
              <Kpi
                label="Published knowledge sources"
                value={Number(d.publishedSources ?? 0)}
              />
            </div>
            <div className="grid dashboard-columns">
              <Card
                title="Recent Engineering Tickets"
                badge={
                  <Link className="btn tiny" to="/tickets">
                    View all →
                  </Link>
                }
              >
                <Table
                  rows={list(d.recentTickets).slice(0, 5)}
                  columns={columns}
                />
              </Card>
              <div className="grid queue-column">
                <Card
                  title="My Review Queue"
                  badge={
                    <Badge>{`${Number(d.awaitingReview ?? 0)} waiting`}</Badge>
                  }
                >
                  {list(d.reviewQueue)
                    .slice(0, 5)
                    .map((r) => (
                      <div className="lineitem" key={key(r)}>
                        <span className="dot amber" />
                        <div className="dashboard-review-item">
                          <b className="small">
                            {str(r.stepName ?? r.targetType) ||
                              (r.templateVersionId
                                ? "Template publication"
                                : r.sourceVersionId
                                  ? "Source publication"
                                  : r.jiraDraftRevisionId
                                    ? "Jira draft"
                                    : "Workflow output")}
                          </b>
                          <span className="small muted">
                            {str(
                              r.ticketKey ??
                                r.ticketTitle ??
                                r.title ??
                                r.requesterId,
                            ) || "Review requested"}
                          </span>
                        </div>
                        <Link className="btn tiny" to={"/approvals/" + key(r)}>
                          Review
                        </Link>
                      </div>
                    ))}
                  {list(d.reviewQueue).length > 5 && (
                    <Link className="quiet-link" to="/approvals">
                      View all reviews →
                    </Link>
                  )}
                  {!list(d.reviewQueue).length && (
                    <div className="mutedbox">
                      No reviews awaiting in this project.
                    </div>
                  )}
                </Card>
              </div>
            </div>
          </>
        )}
      </Resource>
    </>
  );
}
export function Tickets() {
  const columns = useTicketColumns();
  const { projectId } = useLiveWorkspace(),
    teams = useResource("teams", { projectId }, { limit: 100 }),
    dialog = useDialog(),
    navigate = useNavigate();
  const [filter, setFilter] = useState({ q: "", status: "", type: "" });
  return (
    <>
      <PageTitle title="Tickets & Service Requests">
        <Link className="btn" to="/workflows/runtime?view=successful">
          Successful tickets
        </Link>
        <button
          className="btn primary"
          onClick={() =>
            dialog.open(
              "Create ticket",
              <CommandForm
                title="Create ticket"
                input={{ operation: "createTicket", params: { projectId } }}
                fields={ticketFields(items(teams.data))}
                build={ticketBody}
                submit="Create ticket"
                onDone={(r) => {
                  dialog.close();
                  navigate("/tickets/" + encodeURIComponent(key(r)));
                }}
              />,
            )
          }
        >
          Create ticket
        </button>
      </PageTitle>
      <Card>
        <div className="filters filterbar">
          <label>
            <span className="sr-only">Search tickets</span>
            <input
              className="input"
              type="search"
              placeholder="Search ID, issue or description"
              value={filter.q}
              onChange={(e) => setFilter({ ...filter, q: e.target.value })}
            />
          </label>
          <label>
            <span className="sr-only">Status</span>
            <select
              className="select"
              value={filter.status}
              onChange={(e) => setFilter({ ...filter, status: e.target.value })}
            >
              {[
                "",
                "OPEN",
                "IN_PROGRESS",
                "WAITING_REVIEW",
                "RESOLVED",
                "CLOSED",
                "REJECTED",
              ].map((v) => (
                <option key={v} value={v}>
                  {v || "All statuses"}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Request type</span>
            <select
              className="select"
              value={filter.type}
              onChange={(e) => setFilter({ ...filter, type: e.target.value })}
            >
              <option value="">All types</option>
              {ticketTypes.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
        <Listing
          key={JSON.stringify(filter)}
          operation="tickets"
          params={{ projectId }}
          query={filter}
          columns={columns}
        />
      </Card>
      {dialog.element}
    </>
  );
}
export { TicketDetail } from "./TicketDetailView";
function SuccessfulTickets() {
  const { projectId } = useLiveWorkspace();
  const [search, setSearch] = useState("");
  return (
    <Card title="Successful tickets">
      <p className="muted">
        Resolved and closed tickets in this project, most recently updated
        first. Open a ticket’s activity to review its decisions and execution.
      </p>
      <div className="filters filterbar">
        <input
          className="input"
          type="search"
          aria-label="Search successful tickets"
          placeholder="Search by ticket ID or title"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <Listing
        key={JSON.stringify([projectId, search])}
        operation="tickets"
        params={{ projectId }}
        query={{ status: "SUCCESSFUL", q: search.trim() }}
        columns={[
          ticketColumns[0]!,
          statusColumn,
          column("updatedAt", "Last updated (UTC)"),
          {
            label: "History",
            render: (ticket) => (
              <div className="actions">
                <Link
                  className="btn tiny"
                  to={
                    "/tickets/" +
                    encodeURIComponent(key(ticket)) +
                    "?tab=activity"
                  }
                >
                  View activity
                </Link>
                {Boolean(ticket.workflowId) && (
                  <Link
                    className="btn tiny"
                    to={
                      "/workflows/runtime/" +
                      encodeURIComponent(str(ticket.workflowId))
                    }
                  >
                    Inspect workflow
                  </Link>
                )}
              </div>
            ),
          },
        ]}
      />
    </Card>
  );
}

export function Runtime() {
  const { projectId } = useLiveWorkspace(),
    { id } = useParams(),
    [params] = useSearchParams();
  const history = !id && params.get("view") === "successful";
  return (
    <>
      <PageTitle title="Workflow Runtime">
        <Link
          className="btn"
          to={
            history
              ? "/workflows/runtime"
              : "/workflows/runtime?view=successful"
          }
        >
          {history ? "All workflows" : "Successful tickets"}
        </Link>
      </PageTitle>
      {id ? (
        <Instance id={id} key={id} />
      ) : history ? (
        <SuccessfulTickets />
      ) : (
        <Card>
          <Listing
            operation="instances"
            params={{ projectId }}
            columns={[
              column("ticketId", "Ticket"),
              statusColumn,
              column("createdAt", "Started"),
              {
                label: "Open",
                render: (r) => (
                  <Link to={"/workflows/runtime/" + key(r)}>
                    Inspect workflow
                  </Link>
                ),
              },
            ]}
          />
        </Card>
      )}
    </>
  );
}
function Instance({ id }: { id: string }) {
  const query = useResource("instance", { instanceId: id });
  return (
    <Resource query={query}>{(data) => <InstanceBody data={data} />}</Resource>
  );
}
function InstanceBody({ data }: { data: Row }) {
  const [selected, setSelected] = useState(""),
    steps = list(data.steps),
    current =
      steps.find((s) => key(s) === selected) ??
      steps.find((s) => key(s) === data.currentStepId) ??
      steps[0],
    id = key(data);
  return (
    <>
      <div className="runtime-summary">
        <div>
          <span className="tagline">
            {str(data.templateLabel ?? data.templateName) ||
              "Published workflow"}
          </span>
          <h2>
            {[data.ticketKey, data.ticketTitle]
              .filter(Boolean)
              .map(str)
              .join(" · ") || str(data.ticketId)}
          </h2>
          <p>
            {steps.filter((s) => (s.status ?? s.state) === "APPROVED").length}{" "}
            of {steps.length} steps complete ·{" "}
            {current ? str(row(current.node).name) : "No active step"}
          </p>
        </div>
        <div className="actions">
          <Badge>{detailStatus(data.status)}</Badge>
          <Link
            className="btn"
            to={"/tickets/" + encodeURIComponent(str(data.ticketId))}
          >
            View ticket →
          </Link>
        </div>
      </div>
      <div className="reviewpage runtime-layout">
        <Card
          title="Execution steps"
          className="runtime-steps"
          badge={<Badge>{String(steps.length)}</Badge>}
        >
          <div className="runtime-step-list">
            {steps.map((s, i) => (
              <button
                key={key(s)}
                className={`step ${key(s) === key(current ?? {}) ? "sel" : ""} ${(s.status ?? s.state) === "APPROVED" ? "done" : ""}`}
                data-testid={"runtime-step-" + key(s)}
                aria-pressed={key(s) === key(current ?? {})}
                onClick={() => setSelected(key(s))}
              >
                <span className="row">
                  <span className="num">{i + 1}</span>
                  <span>
                    <b className="small">{str(row(s.node).name)}</b>
                    <span className="cap" style={{ display: "block" }}>
                      {str(row(s.node).kind)}
                    </span>
                  </span>
                </span>
                <span style={{ display: "block", margin: "9px 0 0 34px" }}>
                  <Badge
                    color={
                      (s.status ?? s.state) === "PENDING"
                        ? "neutral"
                        : undefined
                    }
                  >
                    {detailStatus(s.status ?? s.state)}
                  </Badge>
                </span>
              </button>
            ))}
          </div>
        </Card>
        {current && <Step key={key(current)} step={current} />}
      </div>
      <details className="detail-disclosure runtime-history">
        <summary>Workflow history</summary>
        <Listing
          operation="history"
          params={{ instanceId: id }}
          columns={[
            column("createdAt", "Time"),
            column("eventType", "Event"),
            column("details", "Details"),
          ]}
        />
      </details>
    </>
  );
}
function Step({ step }: { step: Row }) {
  const [selected, setSelected] = useState(""),
    attempts = useResource("attempts", { stepId: key(step) }),
    rows = items(attempts.data),
    attemptId =
      selected || str(step.currentAttemptId) || key(rows.at(-1) ?? {});
  return (
    <Card title={str(row(step.node).name)} className="review-document">
      <Resource query={attempts}>
        {(d) => (
          <label>
            Attempt
            <select
              className="select"
              value={attemptId}
              onChange={(e) => setSelected(e.target.value)}
            >
              {items(d).map((a) => (
                <option key={key(a)} value={key(a)}>
                  Attempt {str(a.number)}
                  {items(d).length > 1 ? " · " + detailStatus(a.state) : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </Resource>
      {attemptId ? (
        <>
          <Attempt id={attemptId} key={attemptId} />
          {rows.length > 1 && (
            <details className="detail-disclosure">
              <summary>Compare previous attempts</summary>
              <AttemptComparison attempts={rows} currentId={attemptId} />
            </details>
          )}
        </>
      ) : (
        <p>This step has not started.</p>
      )}
    </Card>
  );
}
function Attempt({ id }: { id: string }) {
  const q = useResource("attempt", { attemptId: id }),
    [kind, setKind] = useState("output"),
    [editPlan, setEditPlan] = useState(false),
    detail = q.data ?? {},
    artifacts = list(detail.artifacts),
    available = artifacts.some((artifact) => artifact.kind === kind),
    plan = useResource(
      "attemptPlan",
      { attemptId: id },
      {},
      Boolean(detail.result) || kind === "plan",
    );
  const document = useQuery({
    queryKey: ["workspace", "artifact", id, kind],
    queryFn: () => textArtifact(id, kind),
    enabled: kind !== "plan" && available,
    retry: false,
  });
  return (
    <Resource query={q}>
      {(d) => (
        <section
          data-testid={"attempt-" + id}
          aria-label={"Attempt " + str(d.number)}
        >
          <div className="attempt-summary">
            <Badge>{detailStatus(d.state)}</Badge>
            <span className="small muted">
              {str(d.operation).replaceAll("-", " ")}
            </span>
            {row(row(d.result).analysis).executionMode === "SIMULATED" ||
            row(d.result).executionMode === "SIMULATED" ? (
              <span className="pill">Simulated</span>
            ) : null}
          </div>
          {Boolean(d.errorCode) && <p role="alert">{str(d.errorCode)}</p>}
          <div className="attempt-toolbar">
            <nav className="detail-tabs" aria-label="Attempt sections">
              {[
                ["output", "Output"],
                ["plan", "Action plan"],
                ["input", "Input"],
                ["review", "Review package"],
              ].map(([value, label]) => (
                <button
                  key={value}
                  aria-pressed={kind === value}
                  className={kind === value ? "active" : ""}
                  disabled={
                    value !== "plan" &&
                    !artifacts.some((artifact) => artifact.kind === value)
                  }
                  onClick={() => {
                    setKind(value!);
                    setEditPlan(false);
                  }}
                >
                  {label}
                </button>
              ))}
            </nav>
            {Boolean(plan.data?.editable) && kind !== "plan" && (
              <button
                className="btn tiny"
                onClick={() => {
                  setKind("plan");
                  setEditPlan(true);
                }}
              >
                Edit action plan
              </button>
            )}
          </div>
          {kind === "plan" ? (
            <ActionPlanEditor
              key={`${id}:${editPlan}`}
              attemptId={id}
              initialEdit={editPlan}
            />
          ) : available ? (
            <>
              <ErrorNotice error={document.error} />
              {document.isPending ? (
                <p role="status">Loading document…</p>
              ) : (
                !document.error && (
                  <>
                    <MarkdownDocumentReader
                      className="docviewer runtime-document"
                      content={(document.data ?? "").replace(
                        /^Attempt \d+ · Template [^\n]+ · Input hash sha256:[a-f0-9]{64}\s*$/m,
                        "",
                      )}
                    />
                    <div className="document-footer">
                      <Download
                        value={document.data ?? ""}
                        name={kind + "-" + id + ".md"}
                        label={
                          "Download " +
                          ({
                            input: "Input.md",
                            output: "Output.md",
                            review: "Review-Package.md",
                          }[kind] ?? kind + ".md")
                        }
                      />
                      <span className="muted small">Original AI document</span>
                    </div>
                  </>
                )
              )}
            </>
          ) : (
            <p className="runtime-empty">
              {d.state === "FAILED"
                ? "The attempt failed. Review the error and retry when ready."
                : "This step is processing. Documents will appear when ready."}
            </p>
          )}
          {row(d.result).analysis && kind !== "plan" ? (
            <details className="detail-disclosure">
              <summary>Structured findings</summary>
              <AiInvestigation analysis={row(d.result).analysis} />
            </details>
          ) : null}
          {Boolean(d.review) && kind !== "plan" && (
            <div className="runtime-review-action">
              <Link
                className="btn primary"
                to={"/approvals/" + key(row(d.review))}
              >
                Review this attempt →
              </Link>
              <span className="small muted">
                Check the current plan and evidence before deciding.
              </span>
            </div>
          )}
          <details className="detail-disclosure">
            <summary>Technical details & citations</summary>
            <Details
              value={{
                attempt: id,
                inputHash: d.inputHash,
                artifacts: artifacts.map((artifact) => ({
                  id: artifact.id,
                  kind: artifact.kind,
                  contentHash: artifact.contentHash,
                })),
                citations: d.citations,
              }}
            />
          </details>
          {d.state === "FAILED" && (
            <CommandForm
              title="Retry failed attempt"
              input={{ operation: "retry", params: { attemptId: id } }}
              fields={[
                { name: "reason", label: "Retry reason", required: true },
              ]}
              submit="Retry attempt"
            />
          )}
        </section>
      )}
    </Resource>
  );
}
export function Approvals() {
  const { projectId } = useLiveWorkspace(),
    { id } = useParams(),
    [status, setStatus] = useState("PENDING"),
    [targetType, setTargetType] = useState("");
  return (
    <>
      <PageTitle title="Human Approval & Rework Inbox" />
      {!id && <RequestApprovalQueue />}
      {id ? (
        <Review id={id} key={id} />
      ) : (
        <>
          <div className="filters">
            <label>
              Review status
              <select
                className="select"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                {[
                  "",
                  "PENDING",
                  "APPROVED",
                  "REWORK_REQUESTED",
                  "REJECTED",
                  "SUPERSEDED",
                ].map((v) => (
                  <option key={v} value={v}>
                    {v || "All"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Review target
              <select
                className="select"
                value={targetType}
                onChange={(e) => setTargetType(e.target.value)}
              >
                {["", "attempt", "template", "source", "jira"].map((v) => (
                  <option key={v} value={v}>
                    {v || "All"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Card>
            <Listing
              key={status + targetType}
              operation="reviews"
              params={{ projectId }}
              query={{ status, targetType }}
              columns={[
                column("createdAt", "Requested"),
                column("requesterId", "Requester"),
                statusColumn,
                {
                  label: "Target",
                  render: (r) =>
                    str(
                      r.attemptId ??
                        r.templateVersionId ??
                        r.sourceVersionId ??
                        r.jiraDraftRevisionId,
                    ),
                },
                {
                  label: "Review",
                  render: (r) => (
                    <Link to={"/approvals/" + key(r)}>Open review</Link>
                  ),
                },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}
function Review({ id }: { id: string }) {
  const query = useResource("review", { reviewId: id });
  return (
    <Resource query={query}>
      {(review) => <ReviewBody key={str(review.version)} review={review} />}
    </Resource>
  );
}
const criterionLabels: Record<string, string> = {
  answers_request: "The output answers the original request",
  evidence_verified: "Evidence and source references are appropriate",
  uncertainty_clear: "Uncertainty, risks and limitations are clear",
  action_safe: "The recommended action is safe and realistic",
  input_understood: "Input understood",
  output_complete: "Output complete",
};
function ReviewBody({ review }: { review: Row }) {
  const snapshot = row(review.targetSnapshot),
    documents = row(snapshot.documents),
    criteria = Array.isArray(row(review.checklist).criteria)
      ? (row(review.checklist).criteria as unknown[])
      : [],
    [checks, setChecks] = useState<Record<string, boolean>>({}),
    [opened, setOpened] = useState<string[]>(
      documents.output ? ["output"] : [],
    ),
    [kind, setKind] = useState(documents.output ? "output" : ""),
    id = key(review),
    requiredDocs = Object.keys(documents),
    [decision, setDecision] = useState("APPROVE");
  return (
    <div className="grid review-with-decision">
      <Card
        title="Exact review package"
        className="review-document"
        badge={<Badge>{str(review.status)}</Badge>}
      >
        {Boolean(row(snapshot.plan_revision ?? snapshot.planRevision).id) && (
          <div className="plan-review-notice">
            <strong>
              Action plan · Revision{" "}
              {str(
                row(snapshot.plan_revision ?? snapshot.planRevision).revision,
              )}
            </strong>
            <p>
              {str(
                row(snapshot.plan_revision ?? snapshot.planRevision)
                  .change_note ??
                  row(snapshot.plan_revision ?? snapshot.planRevision)
                    .changeNote,
              )}
            </p>
            <span className="small muted">
              Review plan.md along with the original evidence before approving.
            </span>
          </div>
        )}
        <AiInvestigation analysis={snapshot.analysis} />
        {requiredDocs.length ? (
          <>
            <div className="doc-tabs">
              {requiredDocs.map((k) => (
                <button
                  key={k}
                  className={"doc-tab " + (kind === k ? "active" : "")}
                  onClick={() => {
                    setKind(k);
                    setOpened([...new Set([...opened, k])]);
                  }}
                >
                  {k}.md
                </button>
              ))}
            </div>
            {kind ? (
              <MarkdownDocumentReader
                className="docviewer"
                content={str(documents[kind])}
              />
            ) : (
              <p>Open each document before approving.</p>
            )}
          </>
        ) : (
          <Details value={snapshot} />
        )}
      </Card>
      <Card title="Quality decision" className="review-decision">
        {" "}
        <details className="detail-disclosure">
          <summary>Review details</summary>
          <Details
            value={{
              status: review.status,
              requester: review.requesterId,
              targetHash: review.targetHash,
              requestVersion: review.version,
            }}
          />
        </details>
        <CommandForm
          title="Review decision"
          input={{ operation: "decision", params: { reviewId: id } }}
          fields={[
            {
              name: "feedback",
              label: "Decision feedback",
              kind: "textarea",
              required: decision !== "APPROVE",
            },
            ...(decision === "REQUEST_REWORK"
              ? [
                  {
                    name: "reasonCode",
                    label: "Rework reason",
                    kind: "select" as const,
                    options: [
                      "UNSUPPORTED_CLAIM",
                      "INSUFFICIENT_EVIDENCE",
                      "MISSING_INFORMATION",
                      "UNSAFE_ACTION",
                      "OTHER",
                    ],
                    required: true,
                    value: "INSUFFICIENT_EVIDENCE",
                  },
                  {
                    name: "requiredChangesText",
                    label: "Required changes (one per line)",
                    kind: "textarea" as const,
                  },
                ]
              : []),
          ]}
          build={(values) => ({
            feedback: values.feedback ?? "",
            ...(decision === "REQUEST_REWORK"
              ? {
                  reasonCodes: [values.reasonCode],
                  requiredChanges: asLines(values.requiredChangesText),
                }
              : {}),
            decision,
            expectedRequestVersion: review.version,
            expectedTargetHash: review.targetHash,
            checklistVersionId: review.checklistVersionId,
            checklistResults: Object.fromEntries(
              criteria.map((c) => [str(c), checks[str(c)] === true]),
            ),
          })}
          submit={
            decision === "APPROVE"
              ? "Approve exact package"
              : decision === "REQUEST_REWORK"
                ? "Request rework"
                : "Reject package"
          }
          canSubmit={
            capability(review, "canReview") &&
            (decision !== "APPROVE" ||
              (row(review.capabilities).canApprove !== false &&
                requiredDocs.every((k) => opened.includes(k)) &&
                criteria.every((c) => checks[str(c)])))
          }
        >
          <div className="field">
            <label>
              Decision
              <select
                className="select"
                aria-label="Decision"
                value={decision}
                onChange={(e) => setDecision(e.target.value)}
              >
                <option value="APPROVE">Approve</option>
                <option value="REQUEST_REWORK">Request rework</option>
                <option value="REJECT">Reject</option>
              </select>
            </label>
          </div>
          {criteria.map((c) => (
            <label className="api-check" key={str(c)}>
              <input
                type="checkbox"
                checked={checks[str(c)] ?? false}
                onChange={(e) =>
                  setChecks({ ...checks, [str(c)]: e.target.checked })
                }
              />
              {criterionLabels[str(c)] ?? str(c)}
            </label>
          ))}
          {!capability(review, "canReview") && (
            <p>
              {capability(review, "requiresRequesterClarification")
                ? "The requester must submit the missing information before this package can be reviewed."
                : "You cannot decide this review. An independent authorized approver is required."}
            </p>
          )}
        </CommandForm>
      </Card>
    </div>
  );
}
