import { Link } from "react-router-dom";
import type { Citation, TicketContext } from "../api/copilot-dtos";
export function TicketContextRail({
  projectId,
  projectKey,
  projectName,
  ticket,
  citations,
  onDetach,
  busy,
}: {
  projectId: string;
  projectKey: string;
  projectName: string;
  ticket?: TicketContext | null;
  citations: { answerId: string; citation: Citation }[];
  onDetach: () => void;
  busy: boolean;
}) {
  return (
    <aside className="cp-rail" aria-label="Workspace context">
      <h3>Workspace context</h3>
      <div className="cp-context-card">
        <div className="row" style={{ marginBottom: 8 }}>
          <span className="pill blue">{projectKey}</span>
          <strong style={{ fontSize: 12 }}>{projectName}</strong>
        </div>
        <div className="cp-kv">
          <span className="muted">Access</span>
          <strong>Project-scoped</strong>
        </div>
        <div className="cp-kv">
          <span className="muted">References</span>
          <strong>{citations.length} sources</strong>
        </div>
        <div className="cp-kv">
          <span className="muted">Mode</span>
          <strong>Guidance only</strong>
        </div>
      </div>
      <h3>Ticket context</h3>
      <div className="cp-context-card">
        {ticket ? (
          <>
            <div style={{ fontSize: 11, color: "#2559a8", fontWeight: 750 }}>
              {ticket.ticketKey}
            </div>
            <strong style={{ fontSize: 12, display: "block", margin: "8px 0" }}>
              {ticket.title}
            </strong>
            <span className="pill blue">{ticket.status}</span>
            <Link
              className="cp-rail-link"
              to={`/tickets/${encodeURIComponent(ticket.id)}`}
            >
              Open ticket details →
            </Link>
            <button className="cp-rail-link" onClick={onDetach} disabled={busy}>
              Remove ticket context ×
            </button>
          </>
        ) : (
          <p className="muted" style={{ fontSize: 11.5 }}>
            No ticket attached.
          </p>
        )}
      </div>
      <h3>Useful resources</h3>
      <div className="cp-context-card">
        {citations.length ? (
          citations
            .slice(0, 3)
            .map(({ answerId, citation }) => (
              <Resource
                key={citation.id}
                projectId={projectId}
                answerId={answerId}
                citation={citation}
              />
            ))
        ) : (
          <p className="muted small">Sources appear with your answers.</p>
        )}
        <Link className="cp-rail-link" to="/knowledge">
          All approved knowledge →
        </Link>
      </div>
      <details className="cp-action-help">
        <summary>About actions</summary>
        <p>
          Ticket drafts need your confirmation. Approvals and external actions
          follow the project workflow.
        </p>
      </details>
    </aside>
  );
}
import { SourceCitationChip as Resource } from "./SourceCitationChip";
