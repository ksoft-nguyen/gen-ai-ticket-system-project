import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageTitle, Card, Kpi } from "../components";
import { MarkdownDocumentReader } from "../../workflow-runtime";
import {
  useLiveWorkspace,
  useResource,
  Resource,
  ErrorNotice,
  canManage,
} from "./context";
import { command, read, type Row } from "./client";
import {
  CommandForm,
  ActionButton,
  Listing,
  Table,
  Details,
  Job,
  column,
  statusColumn,
  useDialog,
  classifications,
  row,
  list,
  items,
  key,
  str,
} from "./ui";
export function Knowledge() {
  const { projectId } = useLiveWorkspace(),
    [query, setQuery] = useState(""),
    [mode, setMode] = useState("Keyword"),
    [result, setResult] = useState<Row | null>(null),
    [error, setError] = useState<unknown>(null),
    [pending, setPending] = useState(false),
    [jobId, setJobId] = useState(""),
    dialog = useDialog();
  async function search(answer = false) {
    setPending(true);
    setError(null);
    setResult(null);
    setJobId("");
    try {
      const value = await command({
        operation: answer ? "knowledgeAnswer" : "knowledgeSearch",
        params: { projectId },
        body: { query, mode },
      });
      if (answer) setJobId(key(value));
      else setResult(value);
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <PageTitle title="AI Knowledge Assistant">
        <button
          className="btn"
          onClick={() => dialog.open("Knowledge graph", <Graph />)}
        >
          Graph context
        </button>
        <Link className="btn" to="/knowledge/sources">
          Manage knowledge sources
        </Link>
      </PageTitle>
      <div className="grid knowledge-columns">
        <Card title="Knowledge search" large>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <label htmlFor="knowledge-query" className="sr-only">
              Question or search phrase
            </label>
            <div className="row">
              <input
                id="knowledge-query"
                className="input"
                required
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g. Why does Payment API fail to connect to PostgreSQL in UAT?"
              />
              <button className="btn primary" disabled={pending}>
                Search knowledge
              </button>
            </div>
            <div
              className="filterbar"
              role="group"
              aria-label="Retrieval modes"
              style={{ marginTop: 12 }}
            >
              {["Keyword", "Vector", "Hybrid", "Graph"].map((m) => (
                <button
                  className={`btn tiny ${m === mode ? "active" : ""}`}
                  type="button"
                  aria-pressed={m === mode}
                  key={m}
                  onClick={() => setMode(m)}
                >
                  {m}
                </button>
              ))}
            </div>
            <label className="sr-only">
              Retrieval mode
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                {["Keyword", "Vector", "Hybrid", "Graph"].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          </form>
          <ErrorNotice error={error} />
          {pending && <p role="status">Searching approved knowledge…</p>}
          <div className="divider" />
          <div className="between" style={{ marginBottom: 13 }}>
            <b style={{ fontSize: 13 }}>Evidence results</b>
            <span className="small muted">
              {result
                ? `${items(result).length} records`
                : "Search published knowledge"}
            </span>
          </div>
          {result ? (
            items(result).map((r) => (
              <div className="messagebox" key={key(r)}>
                <div className="between">
                  <span className="pill blue">{key(r)}</span>
                  <span className="small muted">
                    {str(r.classification)} · Score {str(r.score)}
                  </span>
                </div>
                <h3 style={{ margin: "10px 0 6px" }}>
                  {str(r.title ?? r.documentTitle ?? r.documentId)}
                </h3>
                {Boolean(r.excerpt ?? r.chunkText) && (
                  <p className="small muted" style={{ marginBottom: 9 }}>
                    {str(r.excerpt ?? r.chunkText)}
                  </p>
                )}
                <div className="between">
                  <span className="small muted">
                    Published source: {str(r.sourceId)}
                  </span>
                  <button
                    className="btn tiny"
                    onClick={() =>
                      dialog.open(
                        "Document evidence",
                        <DocumentEvidence chunk={r} />,
                      )
                    }
                  >
                    Open source document
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="empty">
              Search approved knowledge to see results.
            </div>
          )}
          {result && !items(result).length && (
            <div className="empty">
              No approved evidence matches this query.
            </div>
          )}
        </Card>
        <div className="knowledge-side">
          <Card title="Grounded AI answer" large>
            {jobId ? (
              <Job projectId={projectId} jobId={jobId} />
            ) : (
              <div className="empty">
                Enter a question to generate an answer.
              </div>
            )}
            <button
              className="btn primary"
              disabled={pending || !query.trim()}
              onClick={() => void search(true)}
            >
              Generate grounded answer
            </button>
            {result && items(result).length > 0 && (
              <details className="detail-disclosure">
                <summary>Evidence references · {items(result).length}</summary>
                {items(result).map((r) => (
                  <div className="textline small" key={key(r)}>
                    {str(r.title ?? r.documentId)}
                  </div>
                ))}
              </details>
            )}
          </Card>
        </div>
      </div>
      {dialog.element}
    </>
  );
}

function Graph() {
  const { projectId } = useLiveWorkspace(),
    q = useResource("graph", { projectId });
  return <Resource query={q}>{(d) => <Details value={d} />}</Resource>;
}
function DocumentEvidence({ chunk }: { chunk: Row }) {
  const source = useResource("source", { sourceId: chunk.sourceId });
  const q = useQuery({
    queryKey: [
      "workspace",
      "document-evidence",
      chunk.id,
      chunk.documentVersionId,
    ],
    queryFn: () =>
      read("documentVersion", {
        documentId: chunk.documentId,
        versionId: chunk.documentVersionId,
      }),
    retry: false,
  });
  return (
    <>
      <Resource query={source}>{() => null}</Resource>
      <Resource query={q}>
        {(d) => (
          <>
            <h3>{str(row(d.document).title)}</h3>
            <Details
              value={{
                source: source.data?.name,
                classification: chunk.classification,
                version: row(d.version).id,
                contentHash: row(d.version).contentHash,
                citation: chunk.citationLocator,
              }}
            />
            <MarkdownDocumentReader
              content={list(d.chunks)
                .map((c) => str(c.chunkText))
                .join("\n\n")}
            />
          </>
        )}
      </Resource>
    </>
  );
}
export function Sources() {
  const { projectId, role } = useLiveWorkspace(),
    [sourceId, setSourceId] = useState(""),
    dialog = useDialog(),
    sources = useResource("sources", { projectId }, { limit: 100 });
  return (
    <>
      <PageTitle title="Knowledge Sources & Connectors">
        {canManage(role) && (
          <button
            className="btn primary"
            onClick={() =>
              dialog.open(
                "Register source",
                <CommandForm
                  title="Register source"
                  input={{ operation: "createSource", params: { projectId } }}
                  fields={[
                    { name: "name", label: "Source name", required: true },
                    {
                      name: "type",
                      label: "Source type",
                      required: true,
                      value: "Documentation",
                    },
                    {
                      name: "classification",
                      label: "Classification",
                      kind: "select",
                      required: true,
                      options: classifications,
                      value: "INTERNAL",
                    },
                  ]}
                  onDone={(r) => {
                    setSourceId(key(r));
                    dialog.close();
                  }}
                />,
              )
            }
          >
            Register source
          </button>
        )}
      </PageTitle>
      <Resource query={sources}>
        {(data) => (
          <div className="grid grid-3 source-metrics">
            <Kpi label="Registered sources" value={items(data).length} />
            <Kpi
              label="Published sources"
              value={
                items(data).filter((s) =>
                  ["PUBLISHED", "APPROVED"].includes(str(s.status)),
                ).length
              }
            />
            <Kpi
              label="Pending publication review"
              value={
                items(data).filter((s) =>
                  ["PENDING", "PENDING_REVIEW"].includes(str(s.status)),
                ).length
              }
            />
          </div>
        )}
      </Resource>
      <Card title="Project source catalog">
        <Listing
          operation="sources"
          params={{ projectId }}
          columns={[
            column("name", "Source"),
            column("type", "Type"),
            column("classification", "Classification"),
            statusColumn,
            {
              label: "Versions",
              render: (r) => (
                <button className="btn" onClick={() => setSourceId(key(r))}>
                  Manage source
                </button>
              ),
            },
          ]}
        />
      </Card>
      {sourceId && <SourceDetail key={sourceId} id={sourceId} />}
      {dialog.element}
    </>
  );
}
function SourceDetail({ id }: { id: string }) {
  const { projectId, role } = useLiveWorkspace(),
    query = useResource("source", { sourceId: id }),
    [jobId, setJobId] = useState(""),
    dialog = useDialog();
  return (
    <Resource query={query}>
      {(source) => (
        <Card title={str(source.name)}>
          <Details
            value={{
              classification: source.classification,
              status: source.status,
            }}
          />
          {canManage(role) && (
            <button
              className="btn"
              onClick={() =>
                dialog.open(
                  "Add source version",
                  <CommandForm
                    title="Add source version"
                    input={{
                      operation: "sourceVersion",
                      params: { sourceId: id },
                    }}
                    fields={[
                      {
                        name: "sourceVersion",
                        label: "New version label",
                        required: true,
                      },
                      {
                        name: "classification",
                        label: "Classification",
                        kind: "select",
                        options: classifications,
                        value: source.classification,
                        required: true,
                      },
                      {
                        name: "externalKey",
                        label: "Document key",
                        required: true,
                      },
                      {
                        name: "title",
                        label: "Document title",
                        required: true,
                      },
                      {
                        name: "sourceUri",
                        label: "Source reference",
                        required: true,
                        value: "manual://runbook",
                      },
                      {
                        name: "content",
                        label: "Document content (Markdown)",
                        kind: "textarea",
                        required: true,
                      },
                      {
                        name: "processingAuthorized",
                        label: "I authorize processing this document",
                        kind: "checkbox",
                        required: true,
                      },
                    ]}
                    build={(v) => ({
                      sourceVersion: v.sourceVersion,
                      classification: v.classification,
                      processingAuthorized: v.processingAuthorized,
                      manifest: {
                        documents: [
                          {
                            externalKey: v.externalKey,
                            title: v.title,
                            sourceUri: v.sourceUri,
                            content: v.content,
                          },
                        ],
                      },
                    })}
                    submit="Create immutable version"
                    onDone={dialog.close}
                  />,
                )
              }
            >
              Add document version
            </button>
          )}
          <Table
            rows={list(source.versions)}
            columns={[
              column("sourceVersion", "Version"),
              statusColumn,
              column("classification", "Classification"),
              {
                label: "Actions",
                render: (v) => (
                  <div className="actions">
                    {canManage(role) && (
                      <>
                        <ActionButton
                          input={{
                            operation: "ingest",
                            params: { versionId: key(v) },
                          }}
                          disabled={v.status !== "DRAFT"}
                          onDone={(r) => setJobId(key(r))}
                        >
                          Ingest
                        </ActionButton>
                        <ActionButton
                          input={{
                            operation: "reviewSource",
                            params: { versionId: key(v) },
                          }}
                          disabled={v.status !== "PENDING_REVIEW"}
                          onDone={(r) =>
                            dialog.open(
                              "Publication review requested",
                              <Link to={"/approvals/" + key(r)}>
                                Open review package
                              </Link>,
                            )
                          }
                        >
                          Request publication review
                        </ActionButton>
                        {v.status === "PUBLISHED" && (
                          <button
                            className="btn"
                            onClick={() =>
                              dialog.open(
                                "Revoke published source",
                                <CommandForm
                                  title="Revoke published source"
                                  input={{
                                    operation: "revokeSource",
                                    params: { versionId: key(v) },
                                  }}
                                  fields={[
                                    {
                                      name: "reason",
                                      label: "Revocation reason",
                                      required: true,
                                      kind: "textarea",
                                    },
                                  ]}
                                  submit="Revoke publication"
                                  onDone={dialog.close}
                                />,
                              )
                            }
                          >
                            Revoke
                          </button>
                        )}
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
          {jobId && <Job projectId={projectId} jobId={jobId} />}
          {dialog.element}
        </Card>
      )}
    </Resource>
  );
}
