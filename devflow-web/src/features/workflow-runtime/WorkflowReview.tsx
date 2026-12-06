import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { components } from "../../shared/api/generated/business-api";
import { api } from "../../shared/api/api-client";
import { MarkdownDocumentReader } from "./components/MarkdownDocumentReader";
type Ticket = components["schemas"]["Ticket"];
type ReviewInput = components["schemas"]["ReviewInput"];
export function WorkflowReview({ ticket }: { ticket: Ticket }) {
  const [selected, setSelected] = useState("");
  const [kind, setKind] = useState<"input" | "output" | "review">("output");
  const [checks, setChecks] = useState({
    input_understood: false,
    evidence_verified: false,
    output_complete: false,
  });
  const [feedback, setFeedback] = useState("");
  const cache = useQueryClient();
  const attempt =
    ticket.attempts.find((a) => a.id === selected) ??
    ticket.attempts.find((a) => a.id === ticket.currentAttemptId);
  const mutation = useMutation({
    mutationFn: (input: ReviewInput) =>
      api<Ticket>(
        `/tickets/${ticket.id}/reviews/${attempt?.reviewId}/decisions`,
        { method: "POST", body: JSON.stringify(input) },
      ),
    onSuccess: async () => {
      setChecks({
        input_understood: false,
        evidence_verified: false,
        output_complete: false,
      });
      setSelected("");
      setFeedback("");
      await cache.invalidateQueries({ queryKey: ["ticket", ticket.id] });
    },
  });
  function decide(decision: ReviewInput["decision"]) {
    if (attempt?.artifactHash)
      mutation.mutate({
        stepAttemptId: attempt.id,
        expectedArtifactHash: attempt.artifactHash,
        checklistVersion: 1,
        decision,
        checklistResults: checks,
        feedback,
      });
  }
  return (
    <>
      <div className="workflow-meta">
        Template {ticket.templateVersion} · Binding {ticket.bindingVersion}
      </div>
      <section className="panel">
        <h2>Step 1 · Incident triage</h2>
        <label htmlFor="attempt">Attempt history</label>
        <select
          id="attempt"
          value={attempt?.id ?? ""}
          onChange={(e) => {
            setSelected(e.target.value);
            setChecks({
              input_understood: false,
              evidence_verified: false,
              output_complete: false,
            });
          }}
        >
          {ticket.attempts.map((a) => (
            <option key={a.id} value={a.id}>
              Attempt {a.number} · {a.state.replaceAll("_", " ")}
            </option>
          ))}
        </select>
        {attempt?.result ? (
          <>
            <div
              className="document-tabs"
              role="group"
              aria-label="Review documents"
            >
              {(["input", "output", "review"] as const).map((k) => (
                <button
                  className={kind === k ? "active" : "quiet"}
                  key={k}
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                >
                  {k === "review"
                    ? "Review-Package.md"
                    : `${k === "input" ? "Input" : "Output"}.md`}
                </button>
              ))}
            </div>
            <MarkdownDocumentReader content={attempt.result.documents[kind]} />
            <p className="hash">{attempt.artifactHash}</p>
          </>
        ) : (
          <p role="status">
            Waiting for the mock AI worker to prepare review documents.
          </p>
        )}
      </section>
      {attempt?.state === "WAITING_REVIEW" &&
        attempt.id === ticket.currentAttemptId && (
          <section className="panel">
            <h2>Review decision</h2>
            <p>
              Decisions are verified by the business API. Use the reviewer
              identity.
            </p>
            <fieldset>
              <legend>Acceptance checklist</legend>
              {Object.entries(checks).map(([key, value]) => (
                <label className="checkbox" key={key}>
                  <input
                    type="checkbox"
                    checked={value}
                    onChange={(e) =>
                      setChecks({ ...checks, [key]: e.target.checked })
                    }
                  />
                  {key.replaceAll("_", " ")}
                </label>
              ))}
            </fieldset>
            <label htmlFor="feedback">
              Feedback (required for rework or rejection)
            </label>
            <textarea
              id="feedback"
              value={feedback}
              maxLength={4000}
              onChange={(e) => setFeedback(e.target.value)}
            />
            <div className="actions">
              <button
                disabled={mutation.isPending}
                onClick={() => decide("APPROVE")}
              >
                Approve
              </button>
              <button
                className="secondary"
                disabled={mutation.isPending}
                onClick={() => decide("REQUEST_REWORK")}
              >
                Request rework
              </button>
              <button
                className="danger"
                disabled={mutation.isPending}
                onClick={() => decide("REJECT")}
              >
                Reject
              </button>
            </div>
            {mutation.error && <p role="alert">{mutation.error.message}</p>}
          </section>
        )}
    </>
  );
}
