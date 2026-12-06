import { Link } from "react-router-dom";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, Badge } from "../components";
import { MarkdownDocumentReader } from "../../workflow-runtime";
import { textArtifact, type Row } from "./client";
import { ErrorNotice } from "./context";
import { row, list, str, key, Table, column } from "./ui";

export function AiInvestigation({
  analysis,
  compact = false,
}: {
  analysis: unknown;
  compact?: boolean;
}) {
  const data = row(analysis),
    report = row(data.report),
    summary = row(report.summary),
    classification = row(report.classification);
  if (!data.contractVersion) return null;
  return (
    <Card title="AI assessment" badge={<Badge>Needs verification</Badge>}>
      <p className="small muted">
        Unverified proposal · Human review required.
      </p>
      {compact ? (
        <p className="ticket-description">
          {str(
            list(report.hypotheses)[0]?.statement || summary.one_line_summary,
          )}
        </p>
      ) : (
        <>
          <h3>{str(summary.one_line_summary)}</h3>
          <p>{str(summary.problem_statement)}</p>
        </>
      )}
      <div className="actions">
        <Badge>{str(classification.category)}</Badge>
        <Badge>{str(classification.subtype)}</Badge>
      </div>
      <details className="detail-disclosure">
        <summary>Findings, hypotheses & proposed actions</summary>
        <h3>Needs clarification</h3>
        <ul>
          {[
            ...new Set([
              ...listStrings(classification.missing_fields),
              ...listStrings(summary.missing_information),
              ...listStrings(report.open_questions),
            ]),
          ].map((q) => (
            <li key={q}>{q}</li>
          ))}
        </ul>
        <h3>Observed findings</h3>
        {list(report.observations).map((o, i) => (
          <blockquote key={i}>
            <b>Observed</b>
            <p>{str(o.claim)}</p>
            <q>{str(o.quote)}</q>
            <small> Evidence: {str(o.evidence_id)}</small>
          </blockquote>
        ))}
        <h3>Possible causes</h3>
        {list(report.hypotheses).map((h, i) => (
          <section className="mutedbox" key={i}>
            <Badge>Hypothesis</Badge>
            <p>{str(h.statement)}</p>
            <p>
              Evidence strength: {str(h.evidence_strength)} · Verification
              required
            </p>
            <p>{str(h.verification_action)}</p>
            <ul>
              {listStrings(h.counterevidence).map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
          </section>
        ))}
        {list(data.relatedTickets).length > 0 && (
          <>
            <h3>Possible related tickets</h3>
            <p>These are suggestions, not confirmed duplicates.</p>
            <ul>
              {list(data.relatedTickets).map((candidate) => (
                <li key={str(candidate.ticket_id)}>
                  <Link
                    to={
                      "/tickets/" + encodeURIComponent(str(candidate.ticket_id))
                    }
                  >
                    {str(candidate.title)}
                  </Link>{" "}
                  — {str(candidate.reason)}
                </li>
              ))}
            </ul>
          </>
        )}
        <h3>Proposed next actions</h3>
        <Table
          rows={list(report.steps)}
          columns={[
            column("description", "Proposed action"),
            column("risk_level", "Safety classification"),
            column("expected_result", "Expected result"),
          ]}
        />
        {listStrings(report.change_summary).length > 0 && (
          <>
            <h3>Changes after review feedback</h3>
            <ul>
              {listStrings(report.change_summary).map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
          </>
        )}
        <details>
          <summary>Model, evidence and artifact provenance</summary>
          <p>
            Prompt: {str(row(data.provenance).promptVersion)} · Retrieval:{" "}
            {str(row(data.provenance).retrievalMode)}
          </p>
          <p>
            Provider: {str(row(data.usage).provider)} · Model:{" "}
            {str(row(data.usage).model)} · Duration:{" "}
            {str(row(data.usage).durationMs)} ms
          </p>
          <p>
            Observed input/output tokens:{" "}
            {str(row(data.usage).input_tokens) || "Not reported"} /{" "}
            {str(row(data.usage).output_tokens) || "Not reported"}
          </p>
        </details>
      </details>
    </Card>
  );
}
function listStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(str) : [];
}
export function AttemptComparison({
  attempts,
  currentId,
}: {
  attempts: Row[];
  currentId: string;
}) {
  const selectedNumber = Number(
    attempts.find((a) => key(a) === currentId)?.number ?? 0,
  );
  const previous = attempts
      .filter((a) => Number(a.number) < selectedNumber && a.result)
      .sort((a, b) => Number(a.number) - Number(b.number)),
    [selected, setSelected] = useState(""),
    previousId = selected || key(previous.at(-1) ?? {});
  const current = useQuery({
    queryKey: ["workspace", "compare-output", currentId],
    queryFn: () => textArtifact(currentId, "output"),
    enabled: !!previousId,
    retry: false,
  });
  const before = useQuery({
    queryKey: ["workspace", "compare-output", previousId],
    queryFn: () => textArtifact(previousId, "output"),
    enabled: !!previousId,
    retry: false,
  });
  if (!previousId) return null;
  return (
    <Card title="Compare immutable attempts">
      <label>
        Previous attempt
        <select
          className="select"
          value={previousId}
          onChange={(e) => setSelected(e.target.value)}
        >
          {previous.map((a) => (
            <option value={key(a)} key={key(a)}>
              Attempt {str(a.number)} · {str(a.state)}
            </option>
          ))}
        </select>
      </label>
      <ErrorNotice error={before.error ?? current.error} />
      <div className="api-two">
        <section>
          <h3>Previous output</h3>
          <MarkdownDocumentReader
            content={before.data ?? "Loading previous document…"}
          />
        </section>
        <section>
          <h3>Current output</h3>
          <MarkdownDocumentReader
            content={current.data ?? "Loading current document…"}
          />
        </section>
      </div>
    </Card>
  );
}
