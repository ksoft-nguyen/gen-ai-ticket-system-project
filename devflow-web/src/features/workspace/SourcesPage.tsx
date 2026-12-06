import { useState, type FormEvent } from "react";
import { Badge, Facts, Kpi, Modal, PageTitle } from "./components";
import { canReview, formatDate, record, type Source } from "./model";
import { useWorkspace } from "./WorkspaceProvider";

export function SourcesPage() {
  const { db } = useWorkspace(),
    [query, setQuery] = useState(""),
    [creating, setCreating] = useState(false),
    [selected, setSelected] = useState<Source | null>(null);
  const sources = db.sources.filter((s) => s.project === db.project),
    filtered = sources.filter((s) =>
      `${s.name} ${s.type}`.toLowerCase().includes(query.toLowerCase()),
    );
  return (
    <>
      <PageTitle
        title="Knowledge Sources & Connectors"
        subtitle="Govern documentation, codebase metadata, Jenkins logs and ticket knowledge before the AI uses them."
      >
        <button className="btn primary" onClick={() => setCreating(true)}>
          + Register Source
        </button>
      </PageTitle>
      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        <Kpi label="Registered sources" value={sources.length} />
        <Kpi
          label="Published sources"
          value={sources.filter((s) => s.status === "Published").length}
        />
        <Kpi
          label="Pending publication review"
          value={sources.filter((s) => s.status === "Pending Review").length}
        />
      </div>
      <section className="card pad">
        <div className="between" style={{ marginBottom: 15 }}>
          <h2 style={{ margin: 0 }}>Project source catalog</h2>
          <input
            className="input"
            type="search"
            aria-label="Search sources"
            style={{ maxWidth: 270 }}
            value={query}
            placeholder="Search sources…"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="tablewrap">
          <table className="table">
            <thead>
              <tr>
                {[
                  "Source",
                  "Classification",
                  "Owner",
                  "Records",
                  "Updated",
                  "Publication",
                  "Actions",
                ].map((x) => (
                  <th scope="col" key={x}>
                    {x}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div className="row">
                      <div className="source-icon" aria-hidden="true">
                        {s.type === "Documentation"
                          ? "▤"
                          : s.type === "CI/CD Logs"
                            ? "⌘"
                            : s.type === "Codebase"
                              ? "⌗"
                              : "▦"}
                      </div>
                      <div>
                        <b>{s.name}</b>
                        <div className="muted small">
                          {s.type} · {s.id}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>{s.classification}</td>
                  <td>{s.owner}</td>
                  <td>{s.documents}</td>
                  <td>{formatDate(s.updated, db.locale)}</td>
                  <td>
                    <Badge>{s.status}</Badge>
                  </td>
                  <td>
                    <button className="btn tiny" onClick={() => setSelected(s)}>
                      {s.status === "Pending Review" ? "Review" : "Details"}
                    </button>
                  </td>
                </tr>
              ))}
              {!filtered.length && (
                <tr>
                  <td colSpan={7}>No matching sources.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="warning" style={{ marginTop: 17 }}>
          Raw client recordings, credentials and confidential code must not be
          ingested without authorization, classification, redaction and an
          explicit publication gate.
        </div>
      </section>
      {creating && <RegisterSourceDialog onClose={() => setCreating(false)} />}{" "}
      {selected && (
        <SourceDialog source={selected} onClose={() => setSelected(null)} />
      )}
    </>
  );
}
function RegisterSourceDialog({ onClose }: { onClose: () => void }) {
  const { db, update, notify } = useWorkspace();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget),
      name = String(form.get("name") ?? "").trim();
    if (!name || !form.get("consent")) {
      notify("Provide the source name and confirm processing authorization.");
      return;
    }
    const id = `SRC-${crypto.randomUUID().slice(0, 8)}`;
    update((d) => {
      d.sources.push({
        id,
        project: db.project,
        name,
        type: String(form.get("type")),
        status: "Pending Review",
        owner: db.role,
        documents: 0,
        updated: "Today",
        classification: String(form.get("classification")),
      });
      record(d, "Requested knowledge source publication", id, "Pending Review");
    });
    onClose();
    notify("Source submitted for human review");
  }
  return (
    <Modal
      title="Register Knowledge Source"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" type="submit" form="register-source">
            Submit for Review
          </button>
        </>
      }
    >
      <form id="register-source" onSubmit={submit}>
        <div className="field">
          <label htmlFor="source-name">Source name</label>
          <input
            id="source-name"
            name="name"
            className="input"
            required
            maxLength={200}
            placeholder="e.g. UAT Deployment Runbooks"
          />
        </div>
        <div className="field">
          <label htmlFor="source-type">Source type</label>
          <select id="source-type" name="type" className="select">
            {[
              "Documentation",
              "Codebase",
              "CI/CD Logs",
              "Tickets",
              "Meeting Transcript",
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="source-class">Classification</label>
          <select id="source-class" name="classification" className="select">
            <option>Internal</option>
            <option>Restricted</option>
          </select>
        </div>
        <label className="check">
          <input type="checkbox" name="consent" required />
          Authorized processing scope and ownership have been confirmed
        </label>
        <div className="warning">
          New sources remain Pending Review and cannot be queried by AI until
          published.
        </div>
      </form>
    </Modal>
  );
}
function SourceDialog({
  source: s,
  onClose,
}: {
  source: Source;
  onClose: () => void;
}) {
  const { db, update, notify } = useWorkspace(),
    [verified, setVerified] = useState(false),
    [redacted, setRedacted] = useState(false);
  const pending = s.status === "Pending Review";
  function approve() {
    if (!canReview(db.role)) {
      notify("Select Tech Lead/Admin demo role.");
      return;
    }
    if (!verified || !redacted) {
      notify("Check both source quality controls.");
      return;
    }
    update((d) => {
      d.sources.find((source) => source.id === s.id)!.status = "Published";
      record(d, "Published knowledge source", s.id, "Published");
    });
    onClose();
    notify("Source published in synthetic knowledge catalog");
  }
  return (
    <Modal
      title={pending ? "Knowledge publication review" : "Source Configuration"}
      onClose={onClose}
      footer={
        pending ? (
          <>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn teal" onClick={approve}>
              Approve publication
            </button>
          </>
        ) : undefined
      }
    >
      <h2>{s.name}</h2>
      {pending ? (
        <>
          <p className="small muted">
            Check consent, source scope, classification and indexing permissions
            before publishing.
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={verified}
              onChange={(e) => setVerified(e.target.checked)}
            />
            Ownership and processing authorization verified
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={redacted}
              onChange={(e) => setRedacted(e.target.checked)}
            />
            Sensitive content and secrets reviewed
          </label>
        </>
      ) : (
        <>
          <div className="mutedbox">
            <Facts
              rows={[
                ["Type", s.type],
                ["Owner", s.owner],
                ["Classification", s.classification],
                ["Records", String(s.documents)],
                ["Publication", s.status],
              ]}
            />
          </div>
          <p className="small muted" style={{ marginTop: 15 }}>
            In production: connector identity, allowed paths, scan schedules,
            ingestion stages, lineage, versioning, authorized access and
            revocation controls will be managed here.
          </p>
        </>
      )}
    </Modal>
  );
}
