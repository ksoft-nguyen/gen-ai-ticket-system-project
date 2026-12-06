import { useState } from "react";
import { Badge, Card, Facts, Modal, PageTitle } from "./components";
import { downloadFile } from "./model";
import { useWorkspace } from "./WorkspaceProvider";

export function AuditPage() {
  const { db } = useWorkspace();
  function exportCsv() {
    const cell = (value: string) =>
      `"${(/^[=+@\t\r-]/.test(value) ? "'" + value : value).replaceAll('"', '""')}"`;
    const csv = [
      "time,actor,action,object,outcome",
      ...db.audit.map((a) =>
        [a.time, a.actor, a.action, a.object, a.outcome].map(cell).join(","),
      ),
    ].join("\n");
    downloadFile("devflow-audit-demo.csv", csv, "text/csv");
  }
  return (
    <>
      <PageTitle
        title="Audit & Workflow History"
        subtitle="Trace review decisions, workflow transitions, knowledge changes and external action requests."
      >
        <button className="btn" onClick={exportCsv}>
          ↓ Export CSV
        </button>
      </PageTitle>
      <Card
        title="System decision log"
        badge={<Badge color="">Synthetic events</Badge>}
      >
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                {[
                  "Time",
                  "Actor",
                  "Action",
                  "Object / Correlation",
                  "Outcome",
                ].map((x) => (
                  <th scope="col" key={x}>
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {db.audit.map((a, i) => (
                <tr key={i}>
                  <td>{a.time}</td>
                  <td>{a.actor}</td>
                  <td>
                    <b>{a.action}</b>
                  </td>
                  <td>
                    <span className="mono small">{a.object}</span>
                  </td>
                  <td>
                    <Badge>{a.outcome}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="info" style={{ marginTop: 16 }}>
          Production audit should capture immutable actor identity, timestamp,
          previous/new state, artifact hashes, evidence references, correlation
          IDs and tenant boundaries.
        </div>
      </Card>
    </>
  );
}
export function SettingsPage() {
  const { db } = useWorkspace(),
    [editing, setEditing] = useState(false);
  return (
    <>
      <PageTitle
        title="Project & User Management"
        subtitle="MVP access model, SDLC project workspace and reviewer responsibility."
      >
        <button className="btn" onClick={() => setEditing(true)}>
          Edit settings (preview)
        </button>
      </PageTitle>
      <div className="grid grid-2">
        <Card large title="Project context">
          <Facts
            rows={[
              [
                "Current project",
                db.project === "PAY" ? "Payments Engineering" : "CityOS SDLC",
              ],
              ["Project key", db.project],
              ["Ticket access", "Project-scoped"],
              ["Default workflow", "Published version binding"],
              ["Knowledge visibility", "Approved and scoped"],
              ["Review policy", "Human approval per configured step"],
            ]}
          />
        </Card>
        <Card large title="Demo user roles">
          {[
            ["Requester", "Submit requests, view own tickets and replies"],
            ["Support Engineer", "Triage, investigate and draft actions"],
            ["Tech Lead", "Review AI outputs, approve/rework workflows"],
            ["Admin", "Manage project scope, templates and sources"],
          ].map(([role, desc]) => (
            <div className="lineitem" key={role}>
              <span className="mini-avatar">
                {role!.slice(0, 2).toUpperCase()}
              </span>
              <div>
                <b style={{ fontSize: 12 }}>{role}</b>
                <div className="small muted" style={{ marginTop: 3 }}>
                  {desc}
                </div>
              </div>
            </div>
          ))}
        </Card>
      </div>
      <Card
        large
        title="Minimum access control matrix"
        badge={<Badge color="blue">Design reference</Badge>}
        className="runtime-history"
      >
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                {["Action", "Requester", "Support", "Tech Lead", "Admin"].map(
                  (x) => (
                    <th scope="col" key={x}>
                      {x}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {[
                ["Create own ticket", "✓", "✓", "✓", "✓"],
                ["View project ticket", "Own", "Assigned", "Scoped", "Scoped"],
                ["Execute AI investigation", "—", "✓", "✓", "✓"],
                ["Approve worker output", "—", "—", "✓", "✓"],
                ["Approve Jira mutation", "—", "—", "Authorized", "Authorized"],
                ["Publish workflow template", "—", "—", "Review", "✓"],
                ["Manage knowledge source", "—", "Assigned", "Review", "✓"],
              ].map((row) => (
                <tr key={row[0]}>
                  {row.map((text, i) => (
                    <td className={i ? "rolecell" : ""} key={i}>
                      {text}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {editing && (
        <Modal title="Project settings" onClose={() => setEditing(false)}>
          <div className="info">
            Project settings are intentionally read-only in this demo. In
            production, only an authenticated administrator may alter RBAC and
            project memberships.
          </div>
        </Modal>
      )}
    </>
  );
}
