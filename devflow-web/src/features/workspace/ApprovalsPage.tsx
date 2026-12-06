import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Kpi, PageTitle } from "./components";
import type { WorkflowTemplate } from "./model";
import { TemplateReviewDialog } from "./TemplatesPage";
import { useWorkspace } from "./WorkspaceProvider";

export function ApprovalsPage() {
  const { db } = useWorkspace(),
    [reviewing, setReviewing] = useState<WorkflowTemplate | null>(null);
  const reviews = db.runs.filter(
      (r) =>
        r.status === "Waiting Review" &&
        db.tickets.find((t) => t.id === r.ticketId)?.project === db.project,
    ),
    templates = db.templates.filter((t) => t.status === "Review Requested"),
    drafts = db.jira.filter(
      (j) => j.project === db.project && j.status === "Waiting Approval",
    );
  return (
    <>
      <PageTitle
        title="Human Approval & Rework Inbox"
        subtitle="One place to verify AI outputs, workflow templates and Jira action drafts before changes advance."
      >
        <Link className="btn" to="/workflows/runtime">
          Workflow review
        </Link>
      </PageTitle>
      <div className="grid grid-3" style={{ marginBottom: 17 }}>
        <Kpi label="Workflow step reviews" value={reviews.length} />
        <Kpi label="Template publication reviews" value={templates.length} />
        <Kpi label="Jira write approvals" value={drafts.length} />
      </div>
      <section className="card pad">
        <h2>Pending reviews</h2>
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                {["Review ID", "Subject", "Category", "Status", "Action"].map(
                  (x) => (
                    <th scope="col" key={x}>
                      {x}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {reviews.map((r) => (
                <tr key={r.id}>
                  <td>{r.id}</td>
                  <td>
                    <b>
                      {r.ticketId} · {r.steps[r.current]?.name}
                    </b>
                    <div className="small muted">
                      {db.tickets.find((t) => t.id === r.ticketId)?.title}
                    </div>
                  </td>
                  <td>Workflow step · Markdown</td>
                  <td>
                    <Badge>Waiting Review</Badge>
                  </td>
                  <td>
                    <Link
                      className="btn tiny primary"
                      to={`/workflows/runtime/${r.id}`}
                    >
                      Review document
                    </Link>
                  </td>
                </tr>
              ))}
              {templates.map((t) => (
                <tr key={t.id}>
                  <td>{t.id}</td>
                  <td>
                    {t.name} v{t.version}
                  </td>
                  <td>Template publication</td>
                  <td>
                    <Badge>{t.status}</Badge>
                  </td>
                  <td>
                    <button
                      className="btn tiny"
                      onClick={() => setReviewing(t)}
                    >
                      Review
                    </button>
                  </td>
                </tr>
              ))}
              {drafts.map((j) => (
                <tr key={j.id}>
                  <td>{j.id}</td>
                  <td>{j.title}</td>
                  <td>Jira MCP action</td>
                  <td>
                    <Badge>{j.status}</Badge>
                  </td>
                  <td>
                    <Link className="btn tiny" to="/integrations/jira">
                      Review Jira draft
                    </Link>
                  </td>
                </tr>
              ))}
              {!reviews.length && !templates.length && !drafts.length && (
                <tr>
                  <td colSpan={5}>Nothing waiting for review.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="info" style={{ marginTop: 16 }}>
          Only a configured approver may authorize the real business action. The
          role picker here only simulates reviewer perspective; it is not
          authentication.
        </div>
      </section>
      {reviewing && (
        <TemplateReviewDialog
          template={reviewing}
          onClose={() => setReviewing(null)}
        />
      )}
    </>
  );
}
