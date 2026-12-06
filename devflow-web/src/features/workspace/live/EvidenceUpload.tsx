import { useState, type FormEvent } from "react";
import { useLiveWorkspace, ErrorNotice } from "./context";
import { evidenceUpload } from "./client";
import { str, classifications } from "./ui";
export function UploadEvidence({ ticketId }: { ticketId: string }) {
  const { refresh } = useLiveWorkspace(),
    [error, setError] = useState<unknown>(null),
    [pending, setPending] = useState(false),
    [message, setMessage] = useState("");
  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget),
      file = values.get("file");
    if (!(file instanceof File) || !file.size) return;
    setPending(true);
    setError(null);
    setMessage("");
    try {
      await evidenceUpload(ticketId, file, str(values.get("classification")));
      await refresh();
      setMessage("Evidence uploaded and verified.");
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  return (
    <form className="api-form" onSubmit={upload}>
      <label>
        Attachment
        <input
          type="file"
          name="file"
          accept="text/plain,application/pdf,image/png,image/jpeg"
          required
        />
      </label>
      <label>
        Attachment classification
        <select className="select" name="classification">
          {classifications.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <small>
        Maximum 10 MB. PDF and image uploads require the configured scanner.
      </small>
      <button className="btn" disabled={pending}>
        {pending ? "Uploading…" : "Upload attachment"}
      </button>
      <ErrorNotice error={error} />
      {message && <p role="status">{message}</p>}
    </form>
  );
}
