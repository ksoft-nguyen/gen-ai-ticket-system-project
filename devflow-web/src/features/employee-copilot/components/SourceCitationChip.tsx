import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Modal, useLiveWorkspace } from "../../workspace";
import { MarkdownDocumentReader } from "../../workflow-runtime";
import { copilot } from "../api/copilot-client";
import type { Citation } from "../api/copilot-dtos";
export function SourceCitationChip({
  projectId,
  answerId,
  citation,
}: {
  projectId: string;
  answerId: string;
  citation: Citation;
}) {
  const { locale } = useLiveWorkspace();
  const client = useQueryClient(),
    [preview, setPreview] = useState<Citation | null>(null),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  async function open() {
    setPending(true);
    setError("");
    setPreview(null);
    try {
      setPreview(await copilot.citation(projectId, answerId, citation.id));
    } catch {
      setError("The cited source is unavailable or no longer authorized.");
      await client.invalidateQueries({ queryKey: ["copilot", projectId] });
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button
        className="cp-source"
        onClick={() => void open()}
        disabled={pending}
      >
        {pending
          ? "Checking source…"
          : `${citation.kind === "ticket" ? citation.ticketKey : citation.documentId?.split(":").at(-1) || citation.sourceId || "Source"} · ${citation.title}`}
      </button>
      {error && (
        <span className="cp-source-error" role="status">
          {error}
        </span>
      )}
      {preview && (
        <Modal title="Verified source" onClose={() => setPreview(null)}>
          <h2>{preview.title}</h2>
          <p className="small muted">
            {preview.sourceId || preview.ticketKey} · Version{" "}
            {preview.sourceVersion || preview.documentVersionId || "Current"}
            {preview.location ? " · " + preview.location : ""}
          </p>
          {preview.updatedAt && (
            <p className="small muted">
              Last updated: {new Date(preview.updatedAt).toLocaleString(locale)}
            </p>
          )}
          {preview.kind === "ticket" ? (
            <>
              <p>Status: {preview.status}</p>
              <Link
                className="btn primary"
                to={`/tickets/${encodeURIComponent(preview.ticketId!)}`}
              >
                Open ticket details →
              </Link>
            </>
          ) : (
            <MarkdownDocumentReader
              content={preview.excerpt || "No preview available."}
              allowLinks={false}
            />
          )}
        </Modal>
      )}
    </>
  );
}
