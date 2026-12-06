import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Badge, Modal, PageTitle } from "./components";
import {
  canReview,
  record,
  validateWorkflow,
  type WorkflowTemplate,
} from "./model";
import { useWorkspace } from "./WorkspaceProvider";

export function useTemplateActions() {
  const { update, notify } = useWorkspace(),
    navigate = useNavigate();
  function create(source?: WorkflowTemplate) {
    const id = `tpl-${crypto.randomUUID().slice(0, 8)}`;
    const template: WorkflowTemplate = source
      ? {
          ...structuredClone(source),
          id,
          name: `${source.name} (copy)`,
          version: "0.1",
          status: "Draft",
        }
      : {
          id,
          name: "New Engineering Workflow",
          type: "Custom",
          version: "0.1",
          status: "Draft",
          summary: "Unpublished workflow definition",
          nodes: [
            { id: "start", name: "START", type: "start", x: 90, y: 255 },
            { id: "task1", name: "REVIEW TASK", type: "human", x: 365, y: 235 },
            { id: "end", name: "END", type: "end", x: 700, y: 255 },
          ],
          edges: [
            ["start", "task1"],
            ["task1", "end"],
          ],
        };
    update((d) => {
      d.templates.push(template);
      record(
        d,
        source ? "Cloned workflow template" : "Created workflow template",
        id,
        "Draft",
      );
    });
    navigate(`/workflows/designer/${id}`);
    notify(source ? "Template cloned as an editable draft" : "Draft created");
  }
  return { create };
}
export function TemplatesPage() {
  const { db } = useWorkspace(),
    [showAll, setShowAll] = useState(false),
    { create } = useTemplateActions();
  const templates = db.templates.filter(
    (t) => showAll || t.status === "Published",
  );
  return (
    <>
      <PageTitle
        title="Workflow Template Registry"
        subtitle="Eight realistic, versioned SDLC workflow templates, each with triggers, inputs, outputs and review policy. Published versions are immutable."
      >
        <button
          className="btn"
          aria-pressed={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? "Published only" : "Include drafts"}
        </button>
        <button className="btn primary" onClick={() => create()}>
          + Create Template
        </button>
      </PageTitle>
      <div className="grid grid-2">
        {templates.map((t) => (
          <section className="card pad-lg" key={t.id}>
            <div className="between" style={{ marginBottom: 10 }}>
              <Badge color="blue">{t.type}</Badge>
              <Badge>{t.status}</Badge>
            </div>
            <h2 style={{ margin: "0 0 7px" }}>{t.name}</h2>
            <p className="small muted">{t.summary}</p>
            <div className="template-spec-grid">
              {[
                ["Typical trigger", t.trigger ?? "SDLC request"],
                [
                  "Required evidence",
                  t.inputRequirements?.slice(0, 2).join("; ") ||
                    "Project ticket context",
                ],
                [
                  "Expected outputs",
                  t.expectedOutputs?.slice(0, 2).join("; ") ||
                    "Reviewable step result",
                ],
                [
                  "Human verification",
                  t.reviewPolicy ?? "Review before progressing",
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <span className="tagline">{label}</span>
                  <p>{value}</p>
                </div>
              ))}
            </div>
            <div className="divider" />
            <div className="between">
              <span className="small muted">
                Version {t.version} · {t.nodes.length} nodes · {t.edges.length}{" "}
                links
              </span>
              <div className="actions">
                <Link className="btn tiny" to={`/workflows/designer/${t.id}`}>
                  View Designer
                </Link>
                <button className="btn tiny primary" onClick={() => create(t)}>
                  Clone as draft
                </button>
              </div>
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
export function TemplateReviewDialog({
  template,
  onClose,
}: {
  template: WorkflowTemplate;
  onClose: () => void;
}) {
  const { db, update, notify } = useWorkspace(),
    [feedback, setFeedback] = useState("");
  function decide(decision: "approve" | "rework") {
    if (!canReview(db.role)) {
      notify("Select the Tech Lead/Admin demo role to approve.");
      return;
    }
    if (template.status !== "Review Requested") {
      notify("Only templates awaiting review can be published.");
      return;
    }
    if (decision === "rework" && !feedback.trim()) {
      notify("Feedback is required for rework.");
      return;
    }
    const invalid = validateWorkflow(template);
    if (decision === "approve" && invalid) {
      notify(invalid);
      return;
    }
    update((d) => {
      const t = d.templates.find((t) => t.id === template.id)!;
      t.status = decision === "approve" ? "Published" : "Draft";
      if (feedback.trim())
        t.summary += ` · Review feedback: ${feedback.trim()}`;
      record(
        d,
        decision === "approve"
          ? "Published template"
          : "Requested template rework",
        t.id,
        t.status,
      );
    });
    onClose();
    notify(
      decision === "approve"
        ? "Template published"
        : "Template returned for rework",
    );
  }
  return (
    <Modal
      title="Template Publication Review"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={() => decide("rework")}>
            Request Rework
          </button>
          <button className="btn teal" onClick={() => decide("approve")}>
            Approve & Publish
          </button>
        </>
      }
    >
      <p>
        <strong>
          {template.name} v{template.version}
        </strong>
      </p>
      <p className="muted small">
        Publishing makes the template version available to project task runtime.
        Please inspect the design first.
      </p>
      <div className="mutedbox">
        {template.nodes.length} nodes · {template.edges.length} connectors ·{" "}
        {template.type}
      </div>
      <Link
        className="btn tiny"
        style={{ marginTop: 12 }}
        to={`/workflows/designer/${template.id}`}
        onClick={onClose}
      >
        Inspect design
      </Link>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="template-feedback">
          Review feedback (required for rework)
        </label>
        <textarea
          id="template-feedback"
          className="textarea"
          rows={3}
          value={feedback}
          maxLength={4000}
          onChange={(e) => setFeedback(e.target.value)}
          placeholder="Provide change requests or approval notes"
        />
      </div>
    </Modal>
  );
}
