import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Badge } from "./components";
import {
  downloadFile,
  record,
  validateWorkflow,
  type WorkflowNode,
  type WorkflowTemplate,
} from "./model";
import { useTemplateActions } from "./TemplatesPage";
import { useWorkspace } from "./WorkspaceProvider";

export function DesignerPage() {
  const { db } = useWorkspace(),
    { id } = useParams();
  const template = id ? db.templates.find((t) => t.id === id) : db.templates[0];
  if (!template)
    return (
      <div className="empty">
        <h1>Template unavailable</h1>
        <Link to="/workflows/templates">Open template registry</Link>
      </div>
    );
  return <Designer key={template.id} template={template} />;
}
function Designer({ template: t }: { template: WorkflowTemplate }) {
  const { db, update, notify } = useWorkspace(),
    { create } = useTemplateActions(),
    navigate = useNavigate();
  const [selected, setSelected] = useState(
    t.nodes.find((n) => !["start", "end"].includes(n.type))?.id ?? "start",
  );
  const [query, setQuery] = useState(""),
    [zoom, setZoom] = useState(0.77);
  const editable = t.status === "Draft",
    node = t.nodes.find((n) => n.id === selected) ?? t.nodes[0]!;
  function change(edit: (draft: WorkflowTemplate) => void) {
    if (!editable) return;
    update((d) => edit(d.templates.find((template) => template.id === t.id)!));
  }
  function validate() {
    const error = validateWorkflow(t);
    notify(
      error ??
        "Template structure valid: start, end and references are present.",
    );
    return !error;
  }
  function add(type: string) {
    const id = `step-${crypto.randomUUID().slice(0, 8)}`;
    change((draft) => {
      const end = draft.nodes.find((n) => n.type === "end")!,
        last = draft.nodes.filter((n) => n.type !== "end").at(-1)!;
      let x = last.x + 180;
      if (x > 1050) x = 230 + (draft.nodes.length % 4) * 170;
      const next = {
        id,
        name:
          type === "human"
            ? "HUMAN REVIEW"
            : type === "gateway"
              ? "DECISION GATE"
              : type === "ai"
                ? "AI TASK"
                : type === "integration"
                  ? "INTEGRATION DRAFT"
                  : "BUSINESS TASK",
        type,
        x,
        y: 230 + (draft.nodes.length % 2) * 115,
      };
      const beforeEnd = draft.edges.findIndex(([, b]) => b === end.id);
      if (beforeEnd >= 0) {
        const from = draft.edges[beforeEnd]![0]!;
        draft.edges.splice(beforeEnd, 1, [from, id], [id, end.id]);
      }
      draft.nodes.splice(
        draft.nodes.findIndex((n) => n.id === end.id),
        0,
        next,
      );
      end.x = Math.min(1244, x + 195);
    });
    setSelected(id);
    notify("Node added to draft");
  }
  function remove() {
    if (["start", "end"].includes(node.type)) {
      notify("Start/end nodes cannot be removed.");
      return;
    }
    change((draft) => {
      const incoming = draft.edges.filter(([, b]) => b === node.id),
        outgoing = draft.edges.filter(([a]) => a === node.id);
      draft.edges = draft.edges.filter(
        ([a, b]) => a !== node.id && b !== node.id,
      );
      for (const [a] of incoming)
        for (const [, b] of outgoing) if (a && b) draft.edges.push([a, b]);
      draft.nodes = draft.nodes.filter((n) => n.id !== node.id);
    });
    setSelected("start");
  }
  function requestReview() {
    if (!editable || !validate()) return;
    update((d) => {
      d.templates.find((template) => template.id === t.id)!.status =
        "Review Requested";
      record(d, "Requested publication review", t.id, "Review Requested");
    });
    notify("Publication review requested; approval required");
  }
  return (
    <div className="full-design">
      <div className="designer-top">
        <div className="row designer-title">
          <span className="pill blue">WORKFLOW DESIGNER</span>
          <strong>{t.name}</strong>
          <span className="small muted mono">v{t.version}</span>
          <Badge>{t.status}</Badge>
        </div>
        <div className="actions">
          <Link className="btn tiny" to="/workflows/templates">
            Registry
          </Link>
          <button className="btn tiny" onClick={validate}>
            ✓ Validate
          </button>
          <button
            className="btn tiny"
            onClick={() =>
              downloadFile(
                `devflow-${t.id}.json`,
                JSON.stringify(t, null, 2),
                "application/json",
              )
            }
          >
            ↓ Export
          </button>
          <button className="btn tiny" onClick={() => setZoom(0.77)}>
            Fit
          </button>
          <button className="btn tiny" onClick={() => create(t)}>
            Clone Draft
          </button>
          {editable && (
            <button className="btn tiny primary" onClick={requestReview}>
              Request Publication Review
            </button>
          )}
        </div>
      </div>
      <div className="designer-body">
        <aside className="designer-left">
          <div className="between">
            <h2 style={{ margin: 0 }}>Flows</h2>
            <button className="btn tiny primary" onClick={() => create()}>
              + New
            </button>
          </div>
          <div className="small muted" style={{ margin: "10px 0 15px" }}>
            Published templates are immutable. Clone to edit.
          </div>
          <input
            className="input"
            type="search"
            aria-label="Search workflow templates"
            placeholder="Search workflow templates…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {db.templates
            .filter((t) => t.name.toLowerCase().includes(query.toLowerCase()))
            .map((tpl) => (
              <button
                className={`designer-template template-button ${tpl.id === t.id ? "active" : ""}`}
                key={tpl.id}
                onClick={() => navigate(`/workflows/designer/${tpl.id}`)}
              >
                <strong>{tpl.name}</strong>
                <span className="between">
                  <span className="muted small">
                    v{tpl.version} · {tpl.type}
                  </span>
                  <Badge>{tpl.status}</Badge>
                </span>
              </button>
            ))}
          <div className="divider" />
          <h3>Available shapes</h3>
          <div className="mutedbox">
            Start / End Event
            <br />
            AI Task
            <br />
            Human Review
            <br />
            Business Task
            <br />
            Integration Draft
            <br />
            Exclusive Gateway
          </div>
          {editable && (
            <div className="grid grid-2" style={{ gap: 7, marginTop: 12 }}>
              {[
                ["ai", "AI Task"],
                ["human", "Review"],
                ["task", "Task"],
                ["gateway", "Gateway"],
                ["integration", "Integration"],
              ].map(([type, label]) => (
                <button
                  className="btn tiny"
                  key={type}
                  onClick={() => add(type!)}
                >
                  + {label}
                </button>
              ))}
            </div>
          )}
        </aside>
        <section className="designer-main" aria-label="Workflow canvas">
          <div className="flowheader">
            <div>
              <strong>{t.name}</strong>
              <div className="small muted">
                Generic template · {t.nodes.length} nodes · {t.edges.length}{" "}
                connections
              </div>
            </div>
            <div className="flowleg">
              <span>○ Start/End</span>
              <span>▢ Task</span>
              <span>◇ Gateway</span>
              <span>Border highlight = Selected</span>
            </div>
          </div>
          <div className="flowboard" style={{ height: "calc(100% - 59px)" }}>
            <div className="zoom-controls">
              <button
                className="btn tiny"
                aria-label="Zoom in"
                onClick={() => setZoom(Math.min(1.6, zoom + 0.15))}
              >
                ＋
              </button>
              <button
                className="btn tiny"
                aria-label="Zoom out"
                onClick={() => setZoom(Math.max(0.5, zoom - 0.15))}
              >
                －
              </button>
              <span className="pill">{Math.round(zoom * 100)}%</span>
            </div>
            <svg
              viewBox="0 0 1300 650"
              xmlns="http://www.w3.org/2000/svg"
              aria-label={`${t.name} workflow`}
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: "top left",
              }}
            >
              <defs>
                <marker
                  id="flow-arrow"
                  markerWidth="9"
                  markerHeight="9"
                  refX="8"
                  refY="4"
                  orient="auto"
                >
                  <path d="M 0 0 L 8 4 L 0 8 z" fill="#263947" />
                </marker>
              </defs>
              {t.edges.map(([a, b], i) => {
                const from = t.nodes.find((n) => n.id === a),
                  to = t.nodes.find((n) => n.id === b);
                if (!from || !to) return null;
                const event = ["start", "end"].includes(from.type),
                  x =
                    from.x + (event ? 40 : from.type === "gateway" ? 96 : 150),
                  y = from.y + (event ? 20 : 38),
                  targetY =
                    to.y + (["start", "end"].includes(to.type) ? 20 : 38),
                  middle = (x + to.x) / 2;
                return (
                  <path
                    key={i}
                    d={`M ${x} ${y} H ${middle} V ${targetY} H ${to.x}`}
                    fill="none"
                    stroke="#293943"
                    strokeWidth="2.4"
                    markerEnd="url(#flow-arrow)"
                  />
                );
              })}
              {t.nodes.map((n) => (
                <CanvasNode
                  key={n.id}
                  node={n}
                  selected={n.id === node.id}
                  onSelect={() => setSelected(n.id)}
                />
              ))}
            </svg>
          </div>
        </section>
        <aside
          className="designer-props"
          aria-label="Node properties"
          tabIndex={0}
        >
          <div className="tagline">NODE PROPERTIES</div>
          <div style={{ marginTop: 17 }}>
            <div className="field">
              <label htmlFor="node-id">Node identifier</label>
              <input
                id="node-id"
                className="input mono"
                value={node.id}
                disabled
              />
            </div>
            <NodeName
              key={`${t.id}-${node.id}-${node.name}`}
              node={node}
              editable={editable}
              onSave={(name) => {
                change((draft) => {
                  draft.nodes.find((n) => n.id === node.id)!.name = name;
                });
                notify("Node label saved");
              }}
            />
            <div className="field">
              <label htmlFor="node-type">Operation type</label>
              <input
                id="node-type"
                className="input"
                value={node.type.toUpperCase()}
                disabled
              />
            </div>
            <div className="field">
              <div className="property-label">Human verification required?</div>
              <div className="mutedbox">
                {node.type === "human"
                  ? "Yes — explicit review gate"
                  : node.type === "ai"
                    ? "Yes — output review policy"
                    : "Configured by template policy"}
              </div>
            </div>
            <div className="field">
              <div className="property-label">Expected result</div>
              <div className="mutedbox">
                Structured Input.md / Output.md with source citations,
                uncertainty, acceptance checks and review history.
              </div>
            </div>
            {editable ? (
              <button className="btn danger" onClick={remove}>
                Remove selected node
              </button>
            ) : (
              <div className="info">
                Published version is read-only. Clone this template to change
                its design.
              </div>
            )}
            <div className="divider" />
            <div className="small muted">
              MVP canvas supports editing task labels, adding task nodes, and
              automatically joining the final branch. Advanced BPMN behaviors
              are intentionally out of scope.
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
function NodeName({
  node,
  editable,
  onSave,
}: {
  node: WorkflowNode;
  editable: boolean;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(node.name);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave(name.trim().toUpperCase());
      }}
    >
      <div className="field">
        <label htmlFor="node-name">Node name</label>
        <input
          id="node-name"
          className="input"
          value={name}
          disabled={!editable}
          required
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      {editable && (
        <button className="btn primary" style={{ marginBottom: 15 }}>
          Save node name
        </button>
      )}
    </form>
  );
}
function CanvasNode({
  node: n,
  selected,
  onSelect,
}: {
  node: WorkflowNode;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <g
      className={`canvas-node ${selected ? "active" : ""}`}
      role="button"
      aria-label={`${n.name}, ${n.type}`}
      aria-pressed={selected}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      {["start", "end"].includes(n.type) ? (
        <>
          <circle
            cx={n.x + 20}
            cy={n.y + 20}
            r="20"
            fill="#fff"
            stroke={selected ? "#255fc3" : "#263d4d"}
            strokeWidth="3"
          />
          <text
            x={n.x + 20}
            y={n.y + 62}
            textAnchor="middle"
            className="node-text"
          >
            {n.name}
          </text>
        </>
      ) : n.type === "gateway" ? (
        <>
          <path
            className="node-rect"
            d={`M ${n.x + 48} ${n.y} L ${n.x + 96} ${n.y + 38} L ${n.x + 48} ${n.y + 76} L ${n.x} ${n.y + 38} Z`}
          />
          <text
            x={n.x + 48}
            y={n.y + 45}
            textAnchor="middle"
            style={{ fontSize: 19, fontWeight: 800 }}
          >
            ×
          </text>
        </>
      ) : (
        <>
          <rect
            x={n.x}
            y={n.y}
            width="150"
            height="76"
            rx="10"
            className="node-rect"
          />
          <text
            x={n.x + 75}
            y={n.y + 30}
            className="node-text"
            textAnchor="middle"
          >
            {n.name.split(" ").slice(0, 2).join(" ")}
          </text>
          <text
            x={n.x + 75}
            y={n.y + 48}
            textAnchor="middle"
            style={{ fill: "#7891a0", fontSize: 10 }}
          >
            {n.type.toUpperCase()}
          </text>
        </>
      )}
    </g>
  );
}
