import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { MarkdownDocumentReader } from "../workflow-runtime";
import { Badge, Card, Modal, PageTitle } from "./components";
import { stepDocs } from "./documents";
import { canReview, downloadFile, record, type WorkflowRun } from "./model";
import { useWorkspace } from "./WorkspaceProvider";

const qualityChecks = [
  "The output answers the original request",
  "Evidence and source references are appropriate",
  "Uncertainty, risks and limitations are clear",
  "The recommended action is safe and realistic",
];
export function RuntimePage() {
  const { db } = useWorkspace(),
    { id } = useParams();
  const runs = db.runs.filter(
    (r) => db.tickets.find((t) => t.id === r.ticketId)?.project === db.project,
  );
  const run = id ? runs.find((r) => r.id === id) : runs[0];
  if (!run)
    return (
      <div className="empty">
        <h1>{id ? "Workflow unavailable" : "No workflow runs"}</h1>
        <p>
          {id
            ? "This workflow is not available in your selected workspace."
            : "Start a published workflow from a project ticket."}
        </p>
        <Link className="btn" to="/tickets">
          Open tickets
        </Link>
      </div>
    );
  return <RuntimeReview key={run.id} run={run} />;
}
function RuntimeReview({ run }: { run: WorkflowRun }) {
  const { db, update, notify } = useWorkspace(),
    navigate = useNavigate();
  const ticket = db.tickets.find((t) => t.id === run.ticketId)!,
    tpl = db.templates.find((t) => t.id === run.templateId)!;
  const [selected, setSelected] = useState(run.current),
    [tab, setTab] = useState<"input" | "output" | "package" | "compare">(
      "output",
    );
  const [checks, setChecks] = useState<boolean[]>([false, false, false, false]),
    [feedback, setFeedback] = useState("");
  const [focus, setFocus] = useState(false),
    [history, setHistory] = useState(false),
    [attemptNumber, setAttemptNumber] = useState<number | null>(null);
  const step = run.steps[selected]!;
  const snapshots = run.snapshots?.[step.id] ?? [];
  const snapshot =
    attemptNumber === null
      ? step.status === "Approved" || step.status === "Rejected"
        ? snapshots.find((a) => a.number === step.attempt)
        : undefined
      : snapshots.find((a) => a.number === attemptNumber);
  const docs = snapshot ?? stepDocs(db, run, ticket, step);
  const waiting =
    !snapshot &&
    selected === run.current &&
    step.status === "Waiting Review" &&
    run.status === "Waiting Review";
  const done = checks.filter(Boolean).length;
  useEffect(() => {
    document.body.classList.toggle("focus", focus);
    return () => document.body.classList.remove("focus");
  }, [focus]);
  function select(index: number) {
    setSelected(index);
    setTab("output");
    setChecks([false, false, false, false]);
    setFeedback("");
    setAttemptNumber(null);
  }
  function decide(decision: "approve" | "rework" | "reject") {
    if (!waiting) {
      notify("Only the current waiting step may be reviewed.");
      return;
    }
    if (!canReview(db.role)) {
      notify("Demo role must be Tech Lead/Admin for approval actions.");
      return;
    }
    if (decision === "approve" && done !== 4) {
      notify("Complete all four quality checks.");
      return;
    }
    if (decision !== "approve" && !feedback.trim()) {
      notify(
        decision === "rework"
          ? "Please enter actionable feedback for the worker."
          : "Please provide a rejection reason.",
      );
      return;
    }
    update((d) => {
      const r = d.runs.find((r) => r.id === run.id)!,
        s = r.steps[selected]!;
      if (
        r.current !== selected ||
        s.status !== "Waiting Review" ||
        s.attempt !== step.attempt
      )
        return;
      r.snapshots ??= {};
      r.snapshots[s.id] ??= [];
      r.snapshots[s.id]!.push({
        number: s.attempt,
        ...stepDocs(d, r, ticket, s),
        feedback: feedback.trim(),
        decision,
      });
      const stamp = new Intl.DateTimeFormat(d.locale, {
        timeStyle: "short",
        timeZone: "Asia/Ho_Chi_Minh",
      }).format(new Date());
      s.feedback = feedback.trim();
      if (decision === "approve") {
        s.status = "Approved";
        r.history.push(
          `${stamp} — ${s.name} approved by ${d.role} (attempt ${s.attempt})`,
        );
        record(d, "Approved step output", `${r.id}/${s.id}`, "Approved");
        if (r.current + 1 < r.steps.length) {
          r.current++;
          const next = r.steps[r.current]!;
          next.status = "Waiting Review";
          next.attempt = 1;
          r.history.push(
            `${stamp} — ${next.name} ready for review (synthetic output)`,
          );
        } else {
          r.status = "Completed";
          const t = d.tickets.find((t) => t.id === ticket.id)!;
          t.status = "Resolved";
          t.events.push("Workflow completed successfully");
          r.history.push(`${stamp} — Workflow completed`);
        }
      } else if (decision === "rework") {
        s.attempt++;
        r.history.push(
          `${stamp} — Rework requested by ${d.role}: ${feedback.trim()}`,
        );
        record(d, "Requested AI rework", `${r.id}/${s.id}`, "Rework");
      } else {
        s.status = "Rejected";
        r.status = "Rejected";
        d.tickets.find((t) => t.id === ticket.id)!.status = "Rejected";
        r.history.push(
          `${stamp} — Step rejected by ${d.role}: ${feedback.trim()}`,
        );
        record(d, "Rejected step", `${r.id}/${s.id}`, "Rejected");
      }
      const t = d.tickets.find((t) => t.id === ticket.id)!;
      t.timeline.push({
        time: stamp,
        actor: d.role,
        event: `${s.name}: ${decision}`,
        details: feedback.trim() || "Quality criteria verified.",
      });
    });
    if (decision === "approve")
      setSelected(Math.min(run.current + 1, run.steps.length - 1));
    setChecks([false, false, false, false]);
    setFeedback("");
    setAttemptNumber(null);
    notify(
      decision === "approve"
        ? "Step approved; workflow advanced"
        : decision === "rework"
          ? "Rework request saved; new simulated attempt created"
          : "Workflow stopped with rejection",
    );
  }
  return (
    <>
      <PageTitle
        title="Workflow Runtime & Step Verification"
        subtitle="Inspect the exact published template attached to a ticket, review each AI worker’s Markdown deliverables and approve or request rework."
      >
        <Link className="btn" to={`/tickets/${ticket.id}`}>
          Ticket {ticket.id}
        </Link>
        <Link className="btn" to={`/workflows/designer/${run.templateId}`}>
          View Template
        </Link>
      </PageTitle>
      <div className="rt-banner">
        <div>
          <div className="small muted">WORKFLOW INSTANCE · {run.id}</div>
          <h2 style={{ fontSize: 22, margin: "5px 0", color: "white" }}>
            {ticket.title}
          </h2>
          <div className="small muted">
            {tpl.name} · Published v{run.version} · {ticket.project} project ·{" "}
            {ticket.id}
          </div>
        </div>
        <div className="row">
          <Badge>{run.status}</Badge>
          <button className="btn tiny" onClick={() => setFocus(!focus)}>
            ⛶ {focus ? "Exit Focus" : "Focus reviewer"}
          </button>
        </div>
      </div>
      <div className="filterbar">
        <label className="small muted" htmlFor="running-workflow">
          Select a running workflow:
        </label>
        <select
          id="running-workflow"
          className="select"
          style={{ width: "auto", maxWidth: 430 }}
          value={run.id}
          onChange={(e) => navigate(`/workflows/runtime/${e.target.value}`)}
        >
          {db.runs
            .filter(
              (r) =>
                db.tickets.find((t) => t.id === r.ticketId)?.project ===
                db.project,
            )
            .map((r) => (
              <option value={r.id} key={r.id}>
                {r.ticketId} ·{" "}
                {db.templates.find((t) => t.id === r.templateId)?.name}
              </option>
            ))}
        </select>
        <Badge color="blue">
          {run.steps.filter((s) => s.status === "Approved").length}/
          {run.steps.length} steps verified
        </Badge>
        <Badge color="">Version pinned</Badge>
      </div>
      <div className="reviewpage">
        <aside
          className="card pad"
          style={{ alignSelf: "start" }}
          aria-label="Execution steps"
        >
          <div className="sectiontitle">
            <h2>Execution steps</h2>
            <Badge color="">{run.steps.length}</Badge>
          </div>
          <div className="muted small" style={{ marginBottom: 14 }}>
            Step order and names follow template v{run.version}; each result has
            its own review.
          </div>
          {run.steps.map((s, i) => (
            <button
              type="button"
              key={s.id}
              aria-pressed={selected === i}
              className={`step step-button ${selected === i ? "sel" : ""} ${s.status === "Approved" ? "done" : s.status === "Waiting Review" ? "review" : ""}`}
              onClick={() => select(i)}
            >
              <span className="row">
                <span className="num">{i + 1}</span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <b style={{ fontSize: 12 }}>{s.name}</b>
                  <span className="cap display-block">
                    {s.type} · Attempt {s.attempt}
                  </span>
                </span>
              </span>
              <span
                className="display-block"
                style={{ margin: "9px 0 0 34px" }}
              >
                <Badge>{s.status}</Badge>
              </span>
            </button>
          ))}
          <div className="divider" />
          <button
            className="btn"
            style={{ width: "100%" }}
            onClick={() => setHistory(true)}
          >
            View execution history
          </button>
        </aside>
        <div style={{ minWidth: 0 }}>
          <div
            className="card"
            style={{ padding: "14px 16px", marginBottom: 13 }}
          >
            <div className="between">
              <div>
                <span className="tagline">
                  CURRENT STEP · {selected + 1}/{run.steps.length}
                </span>
                <h2 style={{ margin: "7px 0 6px" }}>{step.name}</h2>
                <div className="small muted">
                  {step.type} · Attempt {snapshot?.number ?? step.attempt} ·{" "}
                  {snapshot?.decision ?? step.status}
                </div>
              </div>
              <Badge>{snapshot ? "Historical attempt" : step.status}</Badge>
            </div>
            <div className="flowleg" style={{ marginTop: 10 }}>
              {run.steps.map((s, i) => (
                <button
                  className="flow-step"
                  key={s.id}
                  onClick={() => select(i)}
                >
                  {i + 1}. {s.name}{" "}
                  {s.status === "Approved"
                    ? "✓"
                    : s.status === "Waiting Review"
                      ? "●"
                      : "○"}
                </button>
              ))}
            </div>
          </div>
          <div className="docframe">
            <div className="dochead">
              <div>
                <strong>Document Review Workspace</strong>
                <div className="muted small">
                  Non-technical reading view · {step.name}
                </div>
              </div>
              <div className="actions">
                <button
                  className="btn tiny"
                  onClick={() =>
                    downloadFile(
                      `${ticket.id}-${step.id}-${tab}-attempt-${snapshot?.number ?? step.attempt}.md`,
                      tab === "compare"
                        ? `${docs.input}\n\n---\n\n${docs.output}`
                        : docs[tab],
                      "text/markdown",
                    )
                  }
                  disabled={step.attempt === 0}
                >
                  ↓ Download .md
                </button>
                <button className="btn tiny" onClick={() => setFocus(!focus)}>
                  ⛶ {focus ? "Exit Focus" : "Focus"}
                </button>
              </div>
            </div>
            {!!snapshots.length && (
              <div className="attempt-select">
                <label htmlFor="preview-attempt">Attempt history</label>
                <select
                  id="preview-attempt"
                  className="select"
                  value={attemptNumber ?? "current"}
                  onChange={(e) => {
                    setAttemptNumber(
                      e.target.value === "current"
                        ? null
                        : Number(e.target.value),
                    );
                    setChecks([false, false, false, false]);
                    setFeedback("");
                  }}
                >
                  <option value="current">
                    Current attempt {step.attempt}
                  </option>
                  {snapshots.map((s) => (
                    <option key={s.number} value={s.number}>
                      Attempt {s.number} · {s.decision}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div
              className="doc-tabs"
              role="group"
              aria-label="Review documents"
            >
              {(
                [
                  ["input", "Input.md"],
                  ["output", "Output.md"],
                  ["package", "Review-Package.md"],
                  ["compare", "Side-by-side Compare"],
                ] as const
              ).map(([key, label]) => (
                <button
                  className={`doc-tab ${tab === key ? "active" : ""}`}
                  key={key}
                  aria-pressed={tab === key}
                  onClick={() => setTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            {step.attempt === 0 ? (
              <div className="empty">
                This step has not executed yet. Review the current step to
                advance the workflow.
              </div>
            ) : tab === "compare" ? (
              <div className="layout-columns">
                <MarkdownDocumentReader
                  className="docviewer"
                  content={docs.input}
                />
                <MarkdownDocumentReader
                  className="docviewer"
                  content={docs.output}
                />
              </div>
            ) : (
              <MarkdownDocumentReader
                className="docviewer"
                content={docs[tab]}
              />
            )}
            <div className="quality-panel">
              <div className="between">
                <h2 style={{ margin: 0 }}>Quality verification checklist</h2>
                <Badge color={done === 4 ? "green" : "amber"}>
                  {done}/4 verified
                </Badge>
              </div>
              <p className="small muted" style={{ marginTop: 8 }}>
                This checklist evaluates the selected execution attempt, not the
                entire workflow.
              </p>
              <div className="grid grid-2" style={{ gap: 3 }}>
                {qualityChecks.map((text, i) => (
                  <label className="check" key={text}>
                    <input
                      type="checkbox"
                      checked={checks[i]}
                      disabled={!waiting}
                      onChange={(e) =>
                        setChecks(
                          checks.map((v, index) =>
                            index === i ? e.target.checked : v,
                          ),
                        )
                      }
                    />
                    {text}
                  </label>
                ))}
              </div>
              <div className="field" style={{ marginTop: 13, marginBottom: 0 }}>
                <label htmlFor="review-feedback">
                  Reviewer notes / rework instructions
                </label>
                <textarea
                  id="review-feedback"
                  className="feedback"
                  value={
                    waiting ? feedback : (snapshot?.feedback ?? step.feedback)
                  }
                  disabled={!waiting}
                  maxLength={4000}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder="e.g. Please verify the database host against the latest UAT configuration and cite the relevant Jenkins log evidence."
                />
              </div>
            </div>
            <div className="review-footer">
              <div className="small muted">
                {waiting
                  ? `${done}/4 checks complete. Human approval is required to advance.`
                  : snapshot
                    ? "Historical attempt. Documents are preserved as reviewed."
                    : `Step is ${step.status}. Historical outputs remain available.`}
              </div>
              <div className="actions">
                {waiting ? (
                  <>
                    <button
                      className="btn danger"
                      onClick={() => decide("reject")}
                    >
                      Reject
                    </button>
                    <button className="btn" onClick={() => decide("rework")}>
                      ↻ Request Rework
                    </button>
                    <button
                      className="btn teal"
                      disabled={done !== 4}
                      onClick={() => decide("approve")}
                    >
                      ✓ Approve & Next Step
                    </button>
                  </>
                ) : (
                  <button className="btn" onClick={() => setTab("package")}>
                    Open review package
                  </button>
                )}
              </div>
            </div>
          </div>
          <Card
            title="Review & attempt history"
            badge={<Badge color="">Immutable audit concept</Badge>}
            className="runtime-history"
          >
            {run.history
              .slice()
              .reverse()
              .map((entry, i) => (
                <div className="lineitem" key={`${entry}-${i}`}>
                  <span className="dot green" />
                  <div className="small">{entry}</div>
                </div>
              ))}
          </Card>
        </div>
      </div>
      {history && (
        <Modal
          title="Workflow execution history"
          onClose={() => setHistory(false)}
        >
          {run.history.map((entry, i) => (
            <div className="textline small" key={i}>
              {entry}
            </div>
          ))}
        </Modal>
      )}
    </>
  );
}
