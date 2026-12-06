import { useState } from "react";
import { row, str, type Row } from "./client";

export interface BpmnBusinessObject {
  $type: string;
  id: string;
  name?: string;
  isExecutable?: boolean;
  get(name: string): unknown;
}
export interface BpmnElement {
  id: string;
  type: string;
  businessObject: BpmnBusinessObject;
  labelTarget?: unknown;
}
const capabilities = [
  ["summarize", "Summarize the request"],
  ["classify", "Classify and identify missing information"],
  ["similar", "Suggest related tickets"],
  ["retrieve", "Retrieve approved knowledge"],
  ["hypothesize", "Propose evidence-backed hypotheses"],
  ["plan", "Propose a resolution plan"],
  ["render_markdown", "Render review documents"],
  ["rework", "Apply reviewer feedback"],
];
const required = ["summarize", "classify", "render_markdown", "rework"];
function configOf(bo: BpmnBusinessObject): Row {
  try {
    return row(JSON.parse(str(bo.get("devflow:config")) || "{}"));
  } catch {
    return {};
  }
}

export function BpmnExecutionProperties({
  element,
  editable,
  update,
  onPending,
}: {
  element: BpmnElement | null;
  editable: boolean;
  update: (properties: Row) => void;
  onPending: (pending: boolean) => void;
}) {
  const bo = element?.businessObject;
  const process = bo?.$type === "bpmn:Process";
  const supported =
    !!bo &&
    ["bpmn:Task", "bpmn:UserTask", "bpmn:ServiceTask"].includes(bo.$type);
  const config = bo ? configOf(bo) : {};
  const kind = bo
    ? str(bo.get("devflow:kind")) ||
      (bo.$type === "bpmn:UserTask"
        ? "human"
        : bo.$type === "bpmn:ServiceTask"
          ? "ai"
          : "task")
    : "";
  const operation = bo
    ? str(bo.get("devflow:operation")) ||
      str(config.operation) ||
      (bo.$type === "bpmn:UserTask" ? "human-review" : "")
    : "";
  const [raw, setRaw] = useState(() =>
    process
      ? str(bo?.get("devflow:reviewPolicy")) || "{}"
      : JSON.stringify(config, null, 2),
  );
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  if (!bo)
    return (
      <p className="small muted">
        Select a process or task to configure execution.
      </p>
    );
  function applyConfig(changes: Row) {
    const next = { ...config, ...changes };
    update({
      "devflow:config": JSON.stringify(next),
      ...(changes.operation ? { "devflow:operation": changes.operation } : {}),
    });
  }
  return (
    <section className="bpmn-execution" aria-label="DevFlow execution settings">
      <h3>DevFlow execution</h3>
      <p className="small muted">
        Every executable step produces a package for independent human review.
      </p>
      {process ? (
        <label className="bpmn-check">
          <input
            type="checkbox"
            checked={bo.isExecutable === true}
            disabled={!editable}
            onChange={(e) => update({ isExecutable: e.target.checked })}
          />
          Eligible for execution
        </label>
      ) : supported ? (
        <>
          <label>
            Step kind
            <select
              className="select"
              aria-label="DevFlow step kind"
              value={kind}
              disabled={!editable || pending}
              onChange={(e) => {
                const next = e.target.value;
                const op =
                  next === "ai"
                    ? "investigate"
                    : next === "integration"
                      ? "action-draft"
                      : "human-review";
                const nextConfig = {
                  ...config,
                  operation: op,
                  ...(next === "ai"
                    ? { aiCapabilities: capabilities.map(([id]) => id) }
                    : {}),
                };
                update({
                  "devflow:kind": next,
                  "devflow:operation": op,
                  "devflow:config": JSON.stringify(nextConfig),
                });
              }}
            >
              {(bo.$type === "bpmn:UserTask"
                ? [["human", "Human review"]]
                : bo.$type === "bpmn:ServiceTask"
                  ? [
                      ["ai", "AI investigation"],
                      ["integration", "Integration draft"],
                    ]
                  : [
                      ["task", "Business task"],
                      ["human", "Human review"],
                      ["ai", "AI investigation"],
                      ["integration", "Integration draft"],
                    ]
              ).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Executor
            <select
              className="select"
              aria-label="DevFlow executor"
              disabled={!editable || pending}
              value={operation}
              onChange={(e) => applyConfig({ operation: e.target.value })}
            >
              <option value="">Choose an executor…</option>
              {(kind === "ai"
                ? [
                    ["investigate", "AI investigation"],
                    ["incident-triage", "Incident triage"],
                  ]
                : kind === "integration"
                  ? [["action-draft", "Prepare action draft"]]
                  : [
                      ["human-review", "Human review package"],
                      ["action-draft", "Prepare action draft"],
                    ]
              ).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {kind === "ai" && (
            <fieldset disabled={!editable || pending}>
              <legend>AI capabilities</legend>
              {capabilities.map(([id, label]) => {
                const selected = Array.isArray(config.aiCapabilities)
                  ? config.aiCapabilities.map(str)
                  : capabilities.map(([key]) => key!);
                return (
                  <label className="bpmn-check" key={id}>
                    <input
                      type="checkbox"
                      aria-label={label}
                      checked={selected.includes(id!)}
                      disabled={
                        required.includes(id!) && selected.includes(id!)
                      }
                      onChange={(e) =>
                        applyConfig({
                          aiCapabilities: e.target.checked
                            ? [...selected, id]
                            : selected.filter((c) => c !== id),
                        })
                      }
                    />
                    {label}
                    {required.includes(id!) && (
                      <span className="small muted">required</span>
                    )}
                  </label>
                );
              })}
            </fieldset>
          )}
        </>
      ) : (
        <p className="bpmn-profile-note">
          This BPMN element can be modeled and saved. Events with triggers,
          gateways and subprocesses require runtime support before publication.
        </p>
      )}
      {(supported || process) && (
        <details>
          <summary>
            {process ? "Review policy JSON" : "Advanced configuration"}
          </summary>
          <label className="small">
            {process ? "Review policy" : "Executor configuration"}
            <textarea
              className="input mono"
              aria-label={
                process
                  ? "Process review policy JSON"
                  : "Executor configuration JSON"
              }
              value={raw}
              disabled={!editable}
              rows={7}
              onChange={(e) => {
                setRaw(e.target.value);
                setPending(true);
                onPending(true);
              }}
            />
          </label>
          <button
            type="button"
            className="btn tiny"
            disabled={!editable || !pending}
            onClick={() => {
              try {
                const parsed: unknown = JSON.parse(raw);
                if (
                  !parsed ||
                  typeof parsed !== "object" ||
                  Array.isArray(parsed)
                )
                  throw Error("Configuration must be a JSON object.");
                if (raw.length > 12000)
                  throw Error("Configuration is too large.");
                update(
                  process
                    ? { "devflow:reviewPolicy": JSON.stringify(parsed) }
                    : {
                        "devflow:config": JSON.stringify(parsed),
                        "devflow:operation": str(row(parsed).operation),
                      },
                );
                setPending(false);
                onPending(false);
                setError("");
              } catch (err) {
                setError(err instanceof Error ? err.message : "Invalid JSON");
              }
            }}
          >
            Apply configuration
          </button>
          {pending && (
            <p className="small">
              Apply this JSON before saving or selecting another element.
            </p>
          )}
          {error && (
            <p role="alert" className="api-error">
              {error}
            </p>
          )}
        </details>
      )}
    </section>
  );
}
