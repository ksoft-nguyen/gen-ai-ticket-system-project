import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Card, Kpi, PageTitle } from "./components";
import { CreateTicketDialog } from "./CreateTicketDialog";
import { useWorkspace } from "./WorkspaceProvider";

export function DashboardPage() {
  const { db } = useWorkspace(),
    [creating, setCreating] = useState(false);
  const tickets = db.tickets.filter((t) => t.project === db.project);
  const waiting = db.runs.filter(
    (r) =>
      r.status === "Waiting Review" && tickets.some((t) => t.id === r.ticketId),
  );
  return (
    <>
      <PageTitle
        title="Engineering Service Desk"
        subtitle="Your project-wide service requests, AI investigations and workflow verification checkpoints."
      >
        <Link className="btn" to="/workflows/runtime">
          ▷ Review workflows
        </Link>
        <button className="btn primary" onClick={() => setCreating(true)}>
          + Create Ticket
        </button>
      </PageTitle>
      <div className="grid grid-4" style={{ marginBottom: 17 }}>
        <Kpi
          label="Total project tickets"
          value={tickets.length}
          description="Realistic fictional SDLC tickets"
        />
        <Kpi
          label="Open / active"
          value={tickets.filter((t) => t.status !== "Resolved").length}
          description="Action required or underway"
        />
        <Kpi
          label="Awaiting human review"
          value={waiting.length}
          description="Workflow review gates"
        />
        <Kpi
          label="Published knowledge sources"
          value={
            db.sources.filter(
              (s) => s.project === db.project && s.status === "Published",
            ).length
          }
          description="Governed retrieval collections"
        />
      </div>
      <div className="grid dashboard-columns">
        <Card
          title="Recent Engineering Tickets"
          badge={
            <Link className="btn tiny" to="/tickets">
              View all
            </Link>
          }
        >
          <div className="tablewrap">
            <table className="table">
              <thead>
                <tr>
                  {["Ticket", "Priority", "Assigned team", "Status", ""].map(
                    (x, i) => (
                      <th key={i} scope="col">
                        {x || <span className="sr-only">Actions</span>}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <Link className="linkbtn" to={`/tickets/${t.id}`}>
                        {t.id}
                      </Link>
                      <div style={{ fontWeight: 650, marginTop: 4 }}>
                        {t.title}
                      </div>
                      <div className="muted small">
                        {t.type.replaceAll("_", " ")}
                      </div>
                    </td>
                    <td>
                      <Badge>{t.priority}</Badge>
                    </td>
                    <td>{t.assignee}</td>
                    <td>
                      <Badge>{t.status}</Badge>
                    </td>
                    <td>
                      <Link
                        className="btn tiny"
                        to={`/tickets/${t.id}`}
                        aria-label={`Open ${t.id}`}
                      >
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <div className="grid queue-column">
          <Card
            title="My Review Queue"
            badge={<Badge>{waiting.length + " waiting"}</Badge>}
          >
            {waiting.length ? (
              waiting.map((r) => {
                const t = tickets.find((t) => t.id === r.ticketId)!;
                return (
                  <div className="lineitem" key={r.id}>
                    <div className="dot amber" />
                    <div style={{ flex: 1 }}>
                      <b style={{ fontSize: 12 }}>
                        {r.steps[r.current]?.name} · {t.id}
                      </b>
                      <div className="small muted" style={{ margin: "5px 0" }}>
                        {t.title}
                      </div>
                      <Link
                        className="btn tiny"
                        to={`/workflows/runtime/${r.id}`}
                      >
                        Review markdown
                      </Link>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="mutedbox">
                No reviews awaiting in this project.
              </div>
            )}
          </Card>
          <Card title="First MVP end-to-end flow">
            {[
              "Create SDLC ticket",
              "Run AI triage",
              "Retrieve approved knowledge",
              "Human verify Markdown output",
              "Approve / Request Rework",
              "Prepare authorized Jira draft",
            ].map((s, i) => (
              <div className="lineitem" key={s}>
                <span className="pill teal">{i + 1}</span>
                <span style={{ fontSize: 12 }}>{s}</span>
              </div>
            ))}
            <Link
              className="btn primary"
              style={{ marginTop: 15 }}
              to={`/tickets/${tickets[0]?.id ?? ""}`}
            >
              Explore sample flow
            </Link>
          </Card>
        </div>
      </div>
      <div className="info" style={{ marginTop: 16 }}>
        All records, teams, log extracts and approvals are synthetic examples
        inspired by common SDLC operations. This prototype represents only MVP
        scope. External systems, LLM calls, access grants and Jira mutations are
        simulated; real permissions and execution checks belong in NestJS.
      </div>
      {creating && <CreateTicketDialog onClose={() => setCreating(false)} />}
    </>
  );
}
