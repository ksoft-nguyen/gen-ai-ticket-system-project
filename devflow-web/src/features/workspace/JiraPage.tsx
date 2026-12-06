import { useState } from "react";
import { Badge, Card, Facts, Modal, PageTitle } from "./components";
import { canReview, record, type JiraDraft } from "./model";
import { useWorkspace } from "./WorkspaceProvider";

export function JiraPage() {
  const { db, update, notify } = useWorkspace(),
    [selected, setSelected] = useState<{
      draft: JiraDraft;
      authorize: boolean;
    } | null>(null);
  const drafts = db.jira.filter((j) => j.project === db.project);
  function create() {
    const t = db.tickets.find(
      (t) => t.project === db.project && t.type === "SOFTWARE_SUPPORT",
    );
    if (!t) {
      notify("Create a support ticket first.");
      return;
    }
    const id = `JDR-${crypto.randomUUID().slice(0, 8)}`;
    update((d) => {
      d.jira.push({
        id,
        ticketId: t.id,
        project: db.project,
        issueType: "Task",
        title: `Investigate ${t.title}`,
        status: "Draft",
        owner: t.assignee,
        result: "",
      });
      record(d, "Generated Jira draft", id, "Draft");
    });
    notify("Jira draft generated locally");
  }
  function request(id: string) {
    update((d) => {
      const j = d.jira.find((j) => j.id === id)!;
      if (j.status !== "Draft") return;
      j.status = "Waiting Approval";
      record(d, "Requested Jira write approval", id, "Waiting Approval");
    });
    notify("Jira draft sent to simulated approval inbox");
  }
  return (
    <>
      <PageTitle
        title="Jira MCP Integration"
        subtitle="Generate structured task drafts from verified SDLC investigation results. External create/update always requires a separate human decision."
      >
        <button className="btn primary" onClick={create}>
          + Generate Draft from Ticket
        </button>
      </PageTitle>
      <div className="grid knowledge-columns">
        <Card
          large
          title="Jira Draft Queue"
          badge={<Badge color="purple">Simulated connector</Badge>}
        >
          {drafts.map((j) => (
            <div className="messagebox" key={j.id}>
              <div className="between">
                <b>
                  {j.id} · {j.title}
                </b>
                <Badge>{j.status}</Badge>
              </div>
              <div className="muted small" style={{ margin: "8px 0" }}>
                {j.issueType} · {j.project} · Source {j.ticketId} · Assignee{" "}
                {j.owner}
              </div>
              {j.result && (
                <div className="success small" style={{ marginBottom: 10 }}>
                  Simulated issue: <strong>{j.result}</strong>
                </div>
              )}
              <div className="actions">
                <button
                  className="btn tiny"
                  onClick={() => setSelected({ draft: j, authorize: false })}
                >
                  Preview fields
                </button>
                {j.status === "Draft" ? (
                  <button
                    className="btn tiny primary"
                    onClick={() => request(j.id)}
                  >
                    Request write approval
                  </button>
                ) : j.status === "Waiting Approval" ? (
                  <button
                    className="btn tiny teal"
                    onClick={() => setSelected({ draft: j, authorize: true })}
                  >
                    Review & Authorize
                  </button>
                ) : null}
              </div>
            </div>
          ))}
          {!drafts.length && (
            <div className="empty">No Jira drafts in this project yet.</div>
          )}
          <div className="warning" style={{ marginTop: 16 }}>
            The prototype never invokes Jira MCP. A production integration must
            re-check reviewer identity, exact payload version, permissions and
            idempotency before any write.
          </div>
        </Card>
        <div className="grid queue-column">
          <Card large title="Connector configuration (MVP)">
            <Facts
              rows={[
                ["Provider", "Jira Cloud MCP"],
                ["Mode", "Review-before-write"],
                ["Project mapping", `${db.project} → ${db.project}`],
                [
                  "Allowed operations",
                  "Search issues, prepare drafts, approved create",
                ],
                ["Credential state", "Not connected (demo)"],
              ]}
            />
          </Card>
          <Card large title="Write safety process">
            {[
              "AI prepares issue draft",
              "Business Backend validates target/project",
              "Tech Lead reviews exact fields",
              "Jira adapter executes once",
              "Reconcile external issue ID",
              "Audit the action and evidence",
            ].map((text, i) => (
              <div className="lineitem" key={text}>
                <span className="pill">{i + 1}</span>
                <span className="small">{text}</span>
              </div>
            ))}
          </Card>
        </div>
      </div>
      {selected && (
        <JiraDialog
          draft={selected.draft}
          authorize={selected.authorize}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
function JiraDialog({
  draft: j,
  authorize,
  onClose,
}: {
  draft: JiraDraft;
  authorize: boolean;
  onClose: () => void;
}) {
  const { db, update, notify } = useWorkspace(),
    [note, setNote] = useState("");
  function approve() {
    if (!canReview(db.role)) {
      notify("Select the Tech Lead/Admin demo role for write approval.");
      return;
    }
    if (db.jira.find((d) => d.id === j.id)?.status !== "Waiting Approval") {
      notify("Only a pending draft may be approved.");
      return;
    }
    const issue = `${j.project}-${Math.max(100, ...db.jira.map((d) => Number(d.result.split("-")[1]) || 0)) + 1}`;
    update((d) => {
      const draft = d.jira.find((d) => d.id === j.id)!;
      if (draft.status !== "Waiting Approval") return;
      draft.status = "Executed (Simulated)";
      draft.result = issue;
      record(
        d,
        `Authorized simulated Jira create${note.trim() ? `: ${note.trim()}` : ""}`,
        issue,
        "Executed (Simulated)",
      );
    });
    onClose();
    notify(`Simulated Jira issue created: ${issue}`);
  }
  return (
    <Modal
      title={
        authorize
          ? "Authorize external Jira action"
          : "Jira issue payload preview"
      }
      onClose={onClose}
      footer={
        authorize ? (
          <>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn teal" onClick={approve}>
              Approve (simulate create)
            </button>
          </>
        ) : undefined
      }
    >
      {authorize && (
        <div className="warning">
          This prototype will only simulate Jira creation. No external request
          will be sent.
        </div>
      )}
      <h2 style={{ marginTop: authorize ? 14 : 0 }}>{j.title}</h2>
      <div className="mutedbox">
        <Facts
          rows={[
            ["Project", j.project],
            ["Issue type", j.issueType],
            ["Assignee team", j.owner],
            ["Linked ticket", j.ticketId],
            ["Status", j.status],
          ]}
        />
      </div>
      {authorize ? (
        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="jira-note">Review note</label>
          <textarea
            id="jira-note"
            className="textarea"
            rows={3}
            value={note}
            maxLength={4000}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Verified issue type, project, owner and content"
          />
        </div>
      ) : (
        <>
          <h3 style={{ marginTop: 17 }}>Suggested description</h3>
          <p className="small">
            Investigate the engineering support ticket. Review available
            evidence, verify suspected causes and document the resolution. All
            proposed changes require authorized human approval.
          </p>
        </>
      )}
    </Modal>
  );
}
