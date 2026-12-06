import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { MarkdownDocumentReader } from "../../workflow-runtime";
import { Badge } from "../components";
import {
  useCommand,
  useResource,
  Resource,
  ErrorNotice,
  useLiveWorkspace,
} from "./context";
import { detailStatus } from "./detail-format";
import { list, str, type Row } from "./client";

export function ActionPlanEditor({
  attemptId,
  initialEdit = false,
}: {
  attemptId: string;
  initialEdit?: boolean;
}) {
  const query = useResource("attemptPlan", { attemptId }),
    [editing, setEditing] = useState(initialEdit),
    [saved, setSaved] = useState(false),
    { locale } = useLiveWorkspace();
  return (
    <Resource query={query}>
      {(plan) => (
        <section
          className="action-plan"
          aria-label="Action and remediation plan"
        >
          <div className="plan-heading">
            <div>
              <h3>Action & remediation plan</h3>
              <p className="muted small">
                {Number(plan.version)
                  ? `Revision ${str(plan.version)} · ${str(plan.authorName) || "Human revision"}`
                  : "Proposed plan · Review before use"}
              </p>
            </div>
            <div className="actions">
              <Badge>
                {plan.reviewStatus === "PENDING"
                  ? "Awaiting review"
                  : detailStatus(plan.reviewStatus) || "Draft"}
              </Badge>
              {Boolean(plan.editable) && !editing && (
                <button
                  className="btn"
                  onClick={() => {
                    setEditing(true);
                    setSaved(false);
                  }}
                >
                  Edit plan
                </button>
              )}
            </div>
          </div>
          {saved && (
            <p className="plan-saved" role="status">
              Plan revision saved. The updated package requires an independent
              review.
            </p>
          )}
          {editing && plan.editable ? (
            <PlanForm
              attemptId={attemptId}
              plan={plan}
              onCancel={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                setSaved(true);
              }}
            />
          ) : (
            <>
              <MarkdownDocumentReader
                className="plan-preview"
                content={str(plan.markdown)}
                allowLinks={false}
              />
              {!plan.editable && (
                <p className="small muted">
                  {str(plan.reviewStatus) === "APPROVED"
                    ? "Approved plan · Read only"
                    : "Editing is available to engineers on the current step while it awaits review."}
                </p>
              )}
            </>
          )}
          {Boolean(plan.reviewId) && (
            <Link
              className="btn tiny"
              to={`/approvals/${encodeURIComponent(str(plan.reviewId))}`}
            >
              Open review package →
            </Link>
          )}
          {list(plan.revisions).length > 0 && (
            <details className="detail-disclosure plan-history">
              <summary>
                Revision history <span>{list(plan.revisions).length}</span>
              </summary>
              {list(plan.revisions).map((revision) => (
                <details key={str(revision.version)} className="plan-revision">
                  <summary>
                    Revision {str(revision.version)} ·{" "}
                    {str(revision.changeNote)}{" "}
                    <span className="muted small">
                      {revision.createdAt
                        ? new Date(str(revision.createdAt)).toLocaleString(
                            locale,
                          )
                        : ""}
                    </span>
                  </summary>
                  <MarkdownDocumentReader
                    content={str(revision.markdown)}
                    allowLinks={false}
                  />
                </details>
              ))}
            </details>
          )}
        </section>
      )}
    </Resource>
  );
}
function PlanForm({
  attemptId,
  plan,
  onCancel,
  onSaved,
}: {
  attemptId: string;
  plan: Row;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [baseline] = useState({
      version: Number(plan.version),
      markdown: str(plan.markdown),
    }),
    [markdown, setMarkdown] = useState(baseline.markdown),
    [note, setNote] = useState(""),
    [preview, setPreview] = useState(false),
    input = useRef<HTMLTextAreaElement>(null),
    action = useCommand();
  useEffect(() => {
    input.current?.focus();
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (action.pending) return;
    try {
      await action.execute({
        operation: "reviseAttemptPlan",
        params: { attemptId },
        version: baseline.version,
        body: {
          expectedVersion: baseline.version,
          markdown: markdown.trim(),
          changeNote: note.trim(),
        },
      });
      onSaved();
    } catch {
      /* Keep the editor and user changes available after a conflict. */
    }
  }
  return (
    <form className="plan-editor" aria-label="Edit action plan" onSubmit={save}>
      <p className="small muted">
        Save a new revision for review. Original AI documents remain available.
      </p>
      {Number(plan.version) !== baseline.version && (
        <p role="alert" className="api-error">
          A newer revision is available. Your changes are retained; reload the
          plan before saving again.
        </p>
      )}
      <div className="plan-editor-tools">
        <label htmlFor={`plan-${attemptId}`}>Action plan (Markdown)</label>
        <button
          className="btn tiny"
          type="button"
          aria-pressed={preview}
          onClick={() => setPreview(!preview)}
        >
          {preview ? "Write" : "Preview"}
        </button>
        <span className="muted small">
          {markdown.length.toLocaleString()}/30,000
        </span>
      </div>
      {preview && (
        <MarkdownDocumentReader
          className="plan-preview"
          content={markdown}
          allowLinks={false}
        />
      )}
      <textarea
        id={`plan-${attemptId}`}
        ref={input}
        className="textarea plan-input"
        value={markdown}
        onChange={(event) => setMarkdown(event.target.value)}
        hidden={preview}
        required
        minLength={18}
        maxLength={30000}
        rows={13}
      />
      <label className="plan-change-label" htmlFor={`plan-note-${attemptId}`}>
        Change summary
      </label>
      <input
        id={`plan-note-${attemptId}`}
        className="input"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="What changed and why?"
        minLength={8}
        maxLength={500}
        required
      />
      <ErrorNotice error={action.error} />
      <div className="actions plan-form-actions">
        <button
          className="btn primary"
          type="submit"
          disabled={
            action.pending ||
            markdown.trim() === baseline.markdown ||
            markdown.trim().length < 18 ||
            note.trim().length < 8
          }
        >
          {action.pending ? "Saving…" : "Save plan revision"}
        </button>
        <button
          className="btn"
          type="button"
          onClick={onCancel}
          disabled={action.pending}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
