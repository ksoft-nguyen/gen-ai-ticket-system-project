import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge, PageTitle } from "./components";
import { CreateTicketDialog } from "./CreateTicketDialog";
import { formatDate } from "./model";
import { useWorkspace } from "./WorkspaceProvider";

export function WorkspaceTicketsPage() {
  const { db } = useWorkspace();
  const [query, setQuery] = useState(""),
    [status, setStatus] = useState("ALL"),
    [creating, setCreating] = useState(false);
  const tickets = db.tickets.filter(
    (t) =>
      t.project === db.project &&
      `${t.title} ${t.id} ${t.description}`
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (status === "ALL" || t.status === status),
  );
  return (
    <>
      <PageTitle
        title="Tickets & Service Requests"
        subtitle="Explore realistic SDLC incidents, defects, release changes, application access and device requests with full evidence and expected results."
      >
        <Link className="btn" to="/workflows/templates">
          Workflow templates
        </Link>
        <button className="btn primary" onClick={() => setCreating(true)}>
          + New Ticket
        </button>
      </PageTitle>
      <div className="card pad">
        <div className="filterbar">
          <input
            className="input"
            type="search"
            aria-label="Search tickets"
            value={query}
            placeholder="Search ID, issue or description"
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            className="select"
            aria-label="Ticket status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="ALL">All statuses</option>
            {[
              "Open",
              "Waiting Review",
              "Pending Approval",
              "In Progress",
              "Resolved",
              "Rejected",
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <Badge color="blue">{db.project} project</Badge>
        </div>
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                {[
                  "ID / Request",
                  "Category",
                  "Priority",
                  "Assigned team",
                  "Workflow",
                  "Status",
                  "Actions",
                ].map((x) => (
                  <th key={x} scope="col">
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tickets.map((t) => (
                <tr key={t.id}>
                  <td>
                    <Link className="linkbtn" to={`/tickets/${t.id}`}>
                      {t.id}
                    </Link>
                    <div style={{ fontWeight: 650, margin: "5px 0" }}>
                      {t.title}
                    </div>
                    <div className="small muted">
                      {t.requester} · {formatDate(t.created, db.locale)} ·{" "}
                      {t.environment}
                    </div>
                    <div className="small muted" style={{ marginTop: 5 }}>
                      {t.impact.slice(0, 94)}
                    </div>
                  </td>
                  <td>{t.type.replaceAll("_", " ")}</td>
                  <td>
                    <Badge>{t.priority}</Badge>
                  </td>
                  <td>{t.assignee}</td>
                  <td>
                    <span className="small">
                      {db.templates.find((tpl) => tpl.id === t.template)
                        ?.name ?? "Not attached"}
                    </span>
                  </td>
                  <td>
                    <Badge>{t.status}</Badge>
                  </td>
                  <td>
                    <Link className="btn tiny" to={`/tickets/${t.id}`}>
                      Details
                    </Link>
                  </td>
                </tr>
              ))}
              {!tickets.length && (
                <tr>
                  <td colSpan={7}>No matching tickets</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {creating && <CreateTicketDialog onClose={() => setCreating(false)} />}
    </>
  );
}
