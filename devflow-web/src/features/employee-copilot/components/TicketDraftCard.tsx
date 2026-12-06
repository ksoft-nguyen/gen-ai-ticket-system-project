import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Modal } from "../../workspace";
import { copilot } from "../api/copilot-client";
import type { TicketDraft, TicketFields } from "../api/copilot-dtos";
export function TicketDraftCard({
  projectId,
  userId,
  draftId,
  archived = false,
}: {
  projectId: string;
  userId: string;
  draftId: string;
  archived?: boolean;
}) {
  const [review, setReview] = useState(false),
    query = useQuery({
      queryKey: ["copilot", projectId, userId, "draft", draftId],
      queryFn: ({ signal }) => copilot.draft(projectId, draftId, signal),
      retry: false,
    });
  return (
    <div className="cp-draft">
      <div className="cp-draft-label">
        Suggested action · Requires your confirmation
      </div>
      <strong style={{ display: "block", fontSize: 12.5, margin: "7px 0" }}>
        Create engineering support ticket
      </strong>
      {query.isPending ? (
        <p className="small" role="status">
          Loading ticket draft…
        </p>
      ) : query.error ? (
        <p className="small" role="status">
          This draft is unavailable or has expired. Ask for a fresh draft.
        </p>
      ) : query.data?.state === "CONFIRMED" ? (
        <>
          <p className="small" role="status">
            Ticket submitted. The standard business workflow controls all
            further actions.
          </p>
          <Link
            className="btn primary tiny"
            to={`/tickets/${encodeURIComponent(query.data.confirmedTicketId!)}`}
          >
            Open created ticket →
          </Link>
        </>
      ) : (
        <>
          <p className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
            Not submitted · Review required. No ticket has been created. Review
            fields in the standard request form.
          </p>
          <button
            className="btn primary tiny"
            disabled={
              archived || query.data?.state !== "PENDING_USER_CONFIRMATION"
            }
            onClick={() => setReview(true)}
          >
            Review ticket draft →
          </button>
        </>
      )}
      {review && query.data && (
        <Modal
          title="Create Engineering Ticket"
          onClose={() => setReview(false)}
        >
          <DraftReviewForm
            key={`${query.data.id}:${query.data.version}`}
            projectId={projectId}
            draft={query.data}
          />
        </Modal>
      )}
    </div>
  );
}
function DraftReviewForm({
  projectId,
  draft,
}: {
  projectId: string;
  draft: TicketDraft;
}) {
  const [fields, setFields] = useState<TicketFields>(draft.payload),
    client = useQueryClient(),
    navigate = useNavigate(),
    mounted = useRef(true),
    command = useRef({ fingerprint: "", key: crypto.randomUUID() });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const confirm = useMutation({
    mutationFn: () => {
      const fingerprint = JSON.stringify(fields);
      if (command.current.fingerprint !== fingerprint)
        command.current = { fingerprint, key: crypto.randomUUID() };
      return copilot.confirm(projectId, draft, fields, command.current.key);
    },
    onSuccess: async (result) => {
      await client.invalidateQueries({ queryKey: ["copilot", projectId] });
      await client.invalidateQueries({ queryKey: ["workspace", projectId] });
      if (mounted.current)
        navigate(`/tickets/${encodeURIComponent(result.ticket.id)}`);
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!confirm.isPending) confirm.mutate();
  }
  function update(name: keyof TicketFields, value: string) {
    setFields((f) => {
      const next = { ...f, [name]: value };
      if (name === "firstObservedAt" && !value) delete next.firstObservedAt;
      return next;
    });
  }
  return (
    <form
      className="api-form"
      aria-label="Review ticket draft"
      onSubmit={submit}
    >
      <div className="info">
        This is a draft. Verify the description, impact and evidence before
        creating the ticket. Access requests and equipment remain subject to the
        standard approval workflow.
      </div>
      <div className="field">
        <label htmlFor="draft-type">Service category</label>
        <select
          className="select"
          id="draft-type"
          value={fields.type}
          onChange={(e) => update("type", e.target.value)}
        >
          <option value="SOFTWARE_SUPPORT">Software & DevOps Support</option>
          <option value="APPLICATION_ACCESS">
            Engineering Application Access
          </option>
          <option value="DEVICE_PROVISIONING">
            Engineering Device Provisioning
          </option>
        </select>
      </div>
      {[
        ["title", "Issue title"],
        ["description", "Business description"],
        ["service", "Affected service"],
        ["environment", "Environment"],
        ["impact", "Business impact"],
        ["expected", "Expected behaviour"],
        ["actual", "Actual result"],
      ].map(([name, label]) => (
        <div className="field" key={name}>
          <label htmlFor={`draft-${name}`}>{label}</label>
          {["description", "expected", "actual"].includes(name!) ? (
            <textarea
              className="textarea"
              id={`draft-${name}`}
              rows={name === "description" ? 5 : 3}
              value={fields[name as keyof TicketFields] || ""}
              required={name === "description"}
              minLength={name === "description" ? 18 : undefined}
              maxLength={name === "description" ? 10000 : 4000}
              onChange={(e) =>
                update(name as keyof TicketFields, e.target.value)
              }
            />
          ) : (
            <input
              className="input"
              id={`draft-${name}`}
              value={fields[name as keyof TicketFields] || ""}
              required={name === "title"}
              maxLength={name === "title" ? 200 : 4000}
              onChange={(e) =>
                update(name as keyof TicketFields, e.target.value)
              }
            />
          )}
        </div>
      ))}
      <div className="field">
        <label htmlFor="draft-observed">First observed (UTC)</label>
        <input
          id="draft-observed"
          className="input"
          type="datetime-local"
          value={fields.firstObservedAt?.slice(0, 16) || ""}
          onChange={(e) =>
            update(
              "firstObservedAt",
              e.target.value
                ? new Date(e.target.value + "Z").toISOString()
                : "",
            )
          }
        />
      </div>
      {confirm.error && (
        <p className="api-error" role="alert">
          {confirm.error.message}
        </p>
      )}
      <button
        className="btn primary"
        type="submit"
        disabled={confirm.isPending}
      >
        {confirm.isPending ? "Creating ticket…" : "Create Ticket"}
      </button>
    </form>
  );
}
