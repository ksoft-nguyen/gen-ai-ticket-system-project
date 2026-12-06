import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Badge, Card, Modal, PageTitle } from "./components";
import { formatDate, type Knowledge } from "./model";
import { useWorkspace } from "./WorkspaceProvider";

export function KnowledgePage() {
  const { db } = useWorkspace(),
    [query, setQuery] = useState(""),
    [search, setSearch] = useState(""),
    [mode, setMode] = useState("Hybrid"),
    [evidence, setEvidence] = useState<Knowledge | null>(null);
  const words = search
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length > 2);
  const docs = db.knowledge
    .filter(
      (k) =>
        k.project === db.project &&
        db.sources.some(
          (s) =>
            s.project === db.project &&
            s.name === k.source &&
            s.status === "Published",
        ),
    )
    .map((k) => ({
      k,
      score: words.reduce(
        (n, word) =>
          n +
          (`${k.title} ${k.summary} ${k.tags.join(" ")}`
            .toLowerCase()
            .includes(word)
            ? 1
            : 0),
        0,
      ),
    }))
    .filter(
      ({ k, score }) =>
        !search ||
        (mode === "Keyword"
          ? `${k.id} ${k.title} ${k.summary} ${k.tags.join(" ")}`
              .toLowerCase()
              .includes(search.toLowerCase())
          : score > 0),
    )
    .sort((a, b) => b.score - a.score)
    .map(({ k }) => k);
  function submit(event: FormEvent) {
    event.preventDefault();
    setSearch(query.trim());
  }
  const city = db.project === "CITY";
  return (
    <>
      <PageTitle
        title="AI Knowledge Assistant"
        subtitle="Search only approved project knowledge. Compare lexical, semantic, and simple graph-informed evidence in one reviewable view."
      >
        <Link className="btn" to="/knowledge/sources">
          Manage knowledge sources
        </Link>
      </PageTitle>
      <div className="grid knowledge-columns">
        <Card
          large
          title="Knowledge search"
          badge={<Badge color="green">Project scoped</Badge>}
        >
          <form className="row" onSubmit={submit}>
            <input
              className="input"
              type="search"
              aria-label="Search approved knowledge"
              placeholder={
                city
                  ? "Search CityOS operations, requirements or release controls"
                  : "e.g. Why does Payment API fail to connect to PostgreSQL in UAT?"
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className="btn primary">Search</button>
          </form>
          <div className="filterbar" style={{ marginTop: 12 }}>
            {["Keyword", "Vector", "Hybrid", "Graph"].map((v) => (
              <button
                className={`btn tiny ${mode === v ? "active" : ""}`}
                key={v}
                aria-pressed={mode === v}
                onClick={() => setMode(v)}
              >
                {v}
              </button>
            ))}
            <span className="small muted">Synthetic retrieval previews</span>
          </div>
          <div className="divider" />
          <div className="between" style={{ marginBottom: 13 }}>
            <b style={{ fontSize: 13 }}>Evidence results</b>
            <span className="small muted" aria-live="polite">
              {docs.length} records
            </span>
          </div>
          {docs.map((k) => (
            <div className="messagebox" key={k.id}>
              <div className="between">
                <Badge color="blue">{k.id}</Badge>
                <span className="small muted">
                  {k.type} · {formatDate(k.updated, db.locale)}
                </span>
              </div>
              <h3 style={{ margin: "10px 0 6px" }}>{k.title}</h3>
              <p className="small muted" style={{ marginBottom: 9 }}>
                {k.summary}
              </p>
              <div className="between">
                <span className="small muted">
                  Published source: {k.source}
                </span>
                <button className="btn tiny" onClick={() => setEvidence(k)}>
                  Open evidence
                </button>
              </div>
            </div>
          ))}
          {!docs.length && (
            <div className="empty">
              No approved project evidence matches the current keywords.
            </div>
          )}
        </Card>
        <div className="grid queue-column">
          <Card large title="Grounded AI answer (illustration)">
            {docs.length ? (
              <>
                <div className="info">
                  <b>Potential reason:</b>{" "}
                  {city
                    ? "Ingress configuration or workload readiness may be involved in the service failure."
                    : "Configuration or connectivity between Payment API and its UAT PostgreSQL service may be involved."}{" "}
                  This is a hypothesis, not a confirmed root cause.
                </div>
                <div className="divider" />
                <h3>Suggested checks</h3>
                {(city
                  ? [
                      "Inspect ingress upstream error details",
                      "Verify pod readiness and available service endpoints",
                      "Compare the release with approved configuration",
                      "Use a verified runbook and assign the owning support team",
                    ]
                  : [
                      "Inspect current deployment error details",
                      "Compare UAT connection strings with authorized configuration",
                      "Check network restrictions and service DNS",
                      "Use a verified runbook and assign the owning support team",
                    ]
                ).map((text, i) => (
                  <div className="lineitem" key={text}>
                    <span className="pill">{i + 1}</span>
                    <span className="small">{text}</span>
                  </div>
                ))}
                <div className="divider" />
                <h3>Evidence references</h3>
                {docs.slice(0, 3).map((k) => (
                  <button
                    className="evidence-reference textline small"
                    key={k.id}
                    onClick={() => setEvidence(k)}
                  >
                    [{k.id}] {k.title}
                  </button>
                ))}
              </>
            ) : (
              <div className="mutedbox">
                No matching approved evidence is available for an answer.
              </div>
            )}
            <p className="small muted" style={{ marginTop: 12 }}>
              This response is a fixed UI example. A production LLM must ground
              claims in retrieved, authorized and versioned knowledge.
            </p>
          </Card>
          <Card
            large
            title="Graph context"
            badge={<Badge color="purple">Neo4j projection</Badge>}
          >
            <div
              className="mutedbox"
              style={{ textAlign: "center", padding: "24px 10px" }}
            >
              <b>{city ? "CityOS API" : "Payment API"}</b>
              <div className="graph-relation">↓ DEPENDS_ON</div>
              <b>{city ? "API Ingress" : "UAT PostgreSQL"}</b>
              <div className="graph-relation">↓ OWNED_BY</div>
              <b>{city ? "API Platform" : "Platform Support"}</b>
            </div>
            <p className="small muted" style={{ marginTop: 12 }}>
              Relationship diagram is synthetic and must be verified before use
              as authoritative ownership data.
            </p>
          </Card>
        </div>
      </div>
      {evidence && (
        <Modal
          title={`Evidence · ${evidence.id}`}
          onClose={() => setEvidence(null)}
        >
          <Badge color="blue">{evidence.type}</Badge>
          <h2 style={{ marginTop: 12 }}>{evidence.title}</h2>
          <p>{evidence.summary}</p>
          <div className="divider" />
          <div className="mutedbox">
            Project {evidence.project} · Source {evidence.source} · Last updated{" "}
            {formatDate(evidence.updated, db.locale)}
            <br />
            Visibility: published for authorized project users
          </div>
          <p className="small muted" style={{ marginTop: 14 }}>
            For the prototype, only a brief synthetic excerpt is available. Real
            source access must be rechecked before opening the original
            document.
          </p>
        </Modal>
      )}
    </>
  );
}
