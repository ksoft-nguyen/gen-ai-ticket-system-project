import { Link, useNavigate, useParams } from "react-router-dom";
import { Badge, Card, Facts, PageTitle } from "./components";
import { formatDate, record } from "./model";
import { useWorkspace } from "./WorkspaceProvider";

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="ticket-fact">
      <span className="tagline">{label}</span>
      <strong>{value || "Not specified"}</strong>
    </div>
  );
}
function BusinessList({ items }: { items: string[] }) {
  return (
    <ul className="business-list">
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
}
export function WorkspaceTicketPage() {
  const { db, update, notify } = useWorkspace(),
    navigate = useNavigate(),
    { id } = useParams();
  const ticket = id
    ? db.tickets.find((t) => t.id === id && t.project === db.project)
    : db.tickets.find((t) => t.project === db.project);
  if (!ticket)
    return (
      <div className="empty">
        <h1>Ticket unavailable</h1>
        <p>This ticket is not available in your selected workspace.</p>
        <Link className="btn" to="/tickets">
          All tickets
        </Link>
      </div>
    );
  const t = ticket,
    tpl = db.templates.find((tpl) => tpl.id === t.template),
    run = db.runs.find((r) => r.ticketId === t.id);
  const approved =
    run?.steps.filter((s) => s.status === "Approved").length ?? 0;
  function start() {
    if (!tpl || tpl.status !== "Published") {
      notify("A published workflow template is required.");
      return;
    }
    const runId = `RUN-${crypto.randomUUID().slice(0, 8)}`;
    const steps = tpl.nodes
      .filter((n) => !["start", "end", "gateway"].includes(n.type))
      .map((n, i) => ({
        id: n.id,
        name: n.name,
        type:
          n.type === "ai"
            ? "AI Task"
            : n.type === "human"
              ? "Human Review"
              : n.type === "integration"
                ? "Integration Draft"
                : "Business Task",
        status: i === 0 ? "Waiting Review" : "Pending",
        attempt: i === 0 ? 1 : 0,
        feedback: "",
      }));
    if (!steps.length) {
      notify("The workflow has no execution steps.");
      return;
    }
    update((d) => {
      d.runs.push({
        id: runId,
        ticketId: t.id,
        templateId: tpl.id,
        version: tpl.version,
        current: 0,
        status: "Waiting Review",
        steps,
        history: [
          `Workflow initialized from published template version ${tpl.version}`,
        ],
      });
      const item = d.tickets.find((x) => x.id === t.id)!;
      item.runId = runId;
      item.status = "Waiting Review";
      item.events.push(`Workflow ${runId} started`);
      record(d, "Started workflow", runId, "Waiting Review");
    });
    navigate(`/workflows/runtime/${runId}`);
  }
  const runtimeButton = run ? (
    <Link className="btn primary" to={`/workflows/runtime/${run.id}`}>
      ▷ Open Workflow Runtime
    </Link>
  ) : (
    <button className="btn primary" onClick={start}>
      ▷ Attach & Start Workflow
    </button>
  );
  const relevant = db.knowledge
    .filter((k) => k.project === t.project)
    .map((k) => ({
      k,
      score: t.tags.reduce(
        (score, tag) =>
          score +
          (JSON.stringify(k).toLowerCase().includes(tag.toLowerCase()) ? 1 : 0),
        0,
      ),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  return (
    <>
      <PageTitle
        title={`${t.id} · ${t.title}`}
        subtitle={`Opened ${formatDate(t.created, db.locale)} · ${t.requester} · ${t.project} workspace`}
      >
        <Link className="btn" to="/tickets">
          All tickets
        </Link>
        {runtimeButton}
      </PageTitle>
      <div className="ticket-summary-bar">
        <div>
          <div className="tagline">SERVICE REQUEST</div>
          <strong>{t.service}</strong>
          <div className="muted small">{t.environment}</div>
        </div>
        <div>
          <Badge>{t.priority}</Badge> <Badge>{t.status}</Badge>{" "}
          <Badge color="blue">{t.type.replaceAll("_", " ")}</Badge>
        </div>
      </div>
      <div className="grid grid-4" style={{ margin: "17px 0" }}>
        <Fact label="Owner team" value={t.assignee} />
        <Fact label="Affected users" value={t.affected} />
        <Fact label="SLA target" value={t.slaDue} />
        <Fact
          label="Workflow template"
          value={`${tpl?.name ?? "Not bound"} · v${run?.version ?? tpl?.version ?? "-"}`}
        />
      </div>
      <div className="ticket-detail-layout">
        <div className="grid" style={{ alignContent: "start" }}>
          <Card
            large
            title="Business impact & current situation"
            badge={<Badge color="">{t.environment}</Badge>}
          >
            <p className="ticket-lead">{t.description}</p>
            <div className="two-cols">
              <div className="mutedbox">
                <b>Business impact</b>
                <p>{t.impact}</p>
              </div>
              <div className="mutedbox">
                <b>Requested outcome</b>
                <p>{t.expected}</p>
              </div>
            </div>
            <div className="ticket-mini-metadata">
              <Fact label="Service / component" value={t.component} />
              <Fact label="Impact urgency" value={t.urgency} />
              <Fact label="First observed" value={t.firstSeen} />
              <Fact label="Build / version" value={t.version} />
            </div>
            <div className="row" style={{ flexWrap: "wrap", marginTop: 13 }}>
              {t.tags.map((x) => (
                <span className="pill" key={x}>
                  #{x}
                </span>
              ))}
            </div>
          </Card>
          <Card
            large
            title="Expected vs actual result"
            badge={<Badge color="blue">Verification baseline</Badge>}
          >
            <div className="two-cols">
              <div className="expected-panel">
                <h3>Expected</h3>
                <p>{t.expected}</p>
              </div>
              <div className="actual-panel">
                <h3>Observed</h3>
                <p>{t.actual}</p>
              </div>
            </div>
            <h3 style={{ margin: "18px 0 7px" }}>
              Steps to reproduce / validate
            </h3>
            <ol className="ticket-steps">
              {t.reproduction.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ol>
          </Card>
          <Card
            large
            title="Evidence & diagnostic excerpts"
            badge={
              <Badge color="purple">
                {t.evidence.length} attachments · simulated
              </Badge>
            }
          >
            <div className="small muted" style={{ marginBottom: 14 }}>
              Evidence is synthetic and sanitised. In production, links are
              resolved through project-scoped access checks.
            </div>
            {t.evidence.map((e, i) => (
              <details
                className="evidence-row"
                open={i === 0 ? true : undefined}
                key={e.id}
              >
                <summary>
                  <Badge color="blue">{e.id}</Badge>
                  <strong>{e.title}</strong>
                  <span className="muted small">{e.kind}</span>
                </summary>
                <div className="evidence-body">
                  <div className="between" style={{ marginBottom: 8 }}>
                    <span className="small muted">{e.time}</span>
                    <Badge color="amber">{e.access}</Badge>
                  </div>
                  <pre>{e.excerpt}</pre>
                </div>
              </details>
            ))}
            {!t.evidence.length && (
              <div className="mutedbox">
                No evidence attached yet; request relevant logs and records.
              </div>
            )}
          </Card>
          <Card
            large
            title="AI investigation – reviewable draft"
            badge={<Badge color="amber">Hypotheses, not confirmed facts</Badge>}
          >
            <div className="info">
              <strong>Suggested classification:</strong>{" "}
              {t.analysis.classification}. The worker recommends an action; it
              does not establish the final root cause or approve changes.
            </div>
            <div className="two-cols" style={{ marginTop: 17 }}>
              <div>
                <h3>Evidence-based hypotheses</h3>
                <BusinessList items={t.analysis.hypotheses} />
              </div>
              <div>
                <h3>Risks & limitations</h3>
                <BusinessList items={t.analysis.risks} />
              </div>
            </div>
            <h3>Recommended next actions</h3>
            <BusinessList items={t.analysis.nextActions} />
            {!!t.analysis.missing.length && (
              <div className="warning">
                <strong>Still needed:</strong> {t.analysis.missing.join("; ")}
              </div>
            )}
          </Card>
          <Card
            large
            title="Acceptance & exit criteria"
            badge={<Badge color="blue">Human verification</Badge>}
          >
            {t.acceptance.map((x, i) => (
              <div className="criterion-row" key={x}>
                <span className="criterion-num">{i + 1}</span>
                <span>{x}</span>
              </div>
            ))}
            <div className="info" style={{ marginTop: 14 }}>
              Open the Workflow Runtime to review each step's Input.md and
              Output.md, evidence, acceptance checks, and Approve / Rework
              decision.
            </div>
          </Card>
        </div>
        <div className="grid" style={{ alignContent: "start" }}>
          <Card
            large
            title="Attached workflow"
            badge={<Badge>{run?.status ?? "Not started"}</Badge>}
          >
            <div style={{ fontSize: 14, fontWeight: 730 }}>
              {tpl?.name ?? "No template selected"}
            </div>
            <div className="muted small" style={{ marginTop: 7 }}>
              {tpl?.summary}
              <div>
                Published version: {run?.version ?? tpl?.version ?? "-"}
              </div>
            </div>
            {run ? (
              <>
                <div className="progress" style={{ margin: "16px 0 8px" }}>
                  <div
                    style={{
                      width: `${Math.round((approved / run.steps.length) * 100)}%`,
                    }}
                  />
                </div>
                <div className="small muted">
                  {approved}/{run.steps.length} steps approved
                </div>
                {run.steps.map((s, i) => (
                  <div className="lineitem" key={s.id}>
                    <span
                      className={`dot ${s.status === "Approved" ? "green" : s.status === "Waiting Review" ? "amber" : ""}`}
                    />
                    <div style={{ flex: 1 }}>
                      <b className="small">
                        {i + 1}. {s.name}
                      </b>
                      <div className="muted small">{s.type}</div>
                    </div>
                    <Badge>{s.status}</Badge>
                  </div>
                ))}
                <Link
                  className="btn primary"
                  style={{ marginTop: 15, width: "100%" }}
                  to={`/workflows/runtime/${run.id}`}
                >
                  Open step-by-step Markdown review
                </Link>
              </>
            ) : (
              <>
                <div className="mutedbox" style={{ margin: "14px 0" }}>
                  A published workflow is available for this request, but
                  execution has not started.
                </div>
                <button className="btn primary" onClick={start}>
                  Start workflow
                </button>
              </>
            )}
          </Card>
          <Card
            large
            title="Ticket activity timeline"
            badge={<Badge color="">{t.timeline.length} events</Badge>}
          >
            <div className="timeline">
              {t.timeline.map((event, i) => (
                <div className="timeline-item" key={`${event.time}-${i}`}>
                  <span
                    className={`timeline-dot ${i === t.timeline.length - 1 ? "latest" : ""}`}
                  />
                  <div>
                    <div className="small muted">
                      {event.time} · {event.actor}
                    </div>
                    <strong>{event.event}</strong>
                    <div className="small muted" style={{ marginTop: 4 }}>
                      {event.details}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
          <Card large title="Review / action permissions">
            <Facts
              rows={[
                ["Review decision", t.approval.status || "Per workflow"],
                ["Expected approver", t.approval.owner || "Project Tech Lead"],
                ["Approval reason", t.approval.reason || "Workflow-defined"],
                ["Jira integration", "Review-before-write"],
                ["Production actions", "Not executed in demo"],
              ]}
            />
          </Card>
          <Card large title="Relevant knowledge">
            {relevant.map(({ k }) => (
              <div className="lineitem" key={k.id}>
                <Badge color="blue">{k.id}</Badge>
                <div>
                  <strong className="small">{k.title}</strong>
                  <div className="small muted" style={{ marginTop: 4 }}>
                    {k.summary}
                  </div>
                </div>
              </div>
            ))}
            <Link
              className="btn tiny"
              style={{ marginTop: 10 }}
              to="/knowledge"
            >
              Search knowledge
            </Link>
          </Card>
          <Card large title="Related records">
            {t.related.map((id) => (
              <div className="lineitem" key={id}>
                <Badge color="blue">{id}</Badge>
                <span className="small">Related investigation / source</span>
              </div>
            ))}
            {!t.related.length && (
              <p className="muted small">
                No linked incident or requirement yet.
              </p>
            )}
            <Link className="btn tiny" to="/knowledge">
              Search project knowledge
            </Link>
          </Card>
        </div>
      </div>
    </>
  );
}
