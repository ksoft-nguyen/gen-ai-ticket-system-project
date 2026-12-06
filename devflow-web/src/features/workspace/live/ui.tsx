import { useId, useState, type ReactNode, type FormEvent } from "react";
import { MarkdownDocumentReader } from "../../workflow-runtime";
import { useNavigate } from "react-router-dom";
import { Badge, Modal } from "../components";
import { useCommand, useResource, Resource, useLiveWorkspace } from "./context";
import { row, list, items, key, str, type Row, type Command } from "./client";
import type { Operation } from "../../../shared/api/generated/workspace-operations";

export type Field = {
  name: string;
  label: string;
  kind?:
    "textarea" | "select" | "json" | "number" | "datetime-local" | "checkbox";
  options?: string[] | Row[];
  required?: boolean;
  value?: unknown;
  hint?: string;
};
export function Fields({ fields }: { fields: Field[] }) {
  const prefix = useId();
  return (
    <>
      {fields.map((f) => (
        <div
          className={`field ${["textarea", "json", "checkbox"].includes(f.kind ?? "") ? "field-wide" : ""}`}
          key={f.name}
        >
          <label htmlFor={prefix + f.name}>{f.label}</label>
          {f.kind === "select" ? (
            <select
              className="select"
              id={prefix + f.name}
              name={f.name}
              required={f.required}
              defaultValue={str(f.value)}
            >
              {!f.required && <option value="">None</option>}
              {f.options?.map((o) =>
                typeof o === "string" ? (
                  <option key={o} value={o}>
                    {o.replaceAll("_", " ")}
                  </option>
                ) : (
                  <option key={key(o)} value={key(o)}>
                    {str(
                      o.name ?? o.title ?? o.displayName ?? o.ticketKey ?? o.id,
                    )}
                  </option>
                ),
              )}
            </select>
          ) : f.kind === "textarea" || f.kind === "json" ? (
            <textarea
              className="input"
              rows={f.kind === "json" ? 12 : 4}
              id={prefix + f.name}
              name={f.name}
              required={f.required}
              defaultValue={
                f.kind === "json"
                  ? JSON.stringify(f.value ?? {}, null, 2)
                  : str(f.value)
              }
            />
          ) : (
            <input
              className="input"
              id={prefix + f.name}
              name={f.name}
              type={f.kind ?? "text"}
              required={f.required}
              defaultChecked={f.kind === "checkbox" && f.value === true}
              defaultValue={f.kind === "checkbox" ? undefined : str(f.value)}
            />
          )}
          {f.hint && <small className="muted">{f.hint}</small>}
        </div>
      ))}
    </>
  );
}
export function CommandForm({
  title,
  fields = [],
  input,
  build,
  submit = "Save",
  onDone,
  children,
  canSubmit = true,
}: {
  title: string;
  fields?: Field[];
  input: Command;
  build?: (values: Row) => Row;
  submit?: string;
  onDone?: (result: Row) => void;
  children?: ReactNode;
  canSubmit?: boolean;
}) {
  const action = useCommand(),
    [parseError, setParseError] = useState("");
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canSubmit || action.pending) return;
    setParseError("");
    const data = new FormData(e.currentTarget),
      values: Row = {};
    try {
      for (const f of fields) {
        const v = data.get(f.name);
        if (f.kind === "checkbox") values[f.name] = v === "on";
        else if (v !== null && (v !== "" || f.required))
          values[f.name] =
            f.kind === "json"
              ? JSON.parse(String(v))
              : f.kind === "number"
                ? Number(v)
                : String(v);
      }
      const result = await action.execute({
        ...input,
        body: { ...input.body, ...(build ? build(values) : values) },
      });
      onDone?.(result);
    } catch (e) {
      if (!action.error)
        setParseError(e instanceof Error ? e.message : "Unable to save");
    }
  }
  return (
    <form
      className={`api-form ${fields.length > 5 ? "api-form-columns" : ""}`}
      aria-label={title}
      onSubmit={send}
    >
      <Fields fields={fields} />
      {children}
      {(action.error || parseError) && (
        <p className="api-error" role="alert">
          {action.error instanceof Error ? action.error.message : parseError}
        </p>
      )}
      <button className="btn primary" disabled={action.pending || !canSubmit}>
        {action.pending ? "Saving…" : submit}
      </button>
      {action.result && !onDone && <p role="status">Saved successfully.</p>}
    </form>
  );
}
export function ActionButton({
  input,
  children,
  onDone,
  disabled = false,
}: {
  input: Command;
  children: ReactNode;
  onDone?: (r: Row) => void;
  disabled?: boolean;
}) {
  const a = useCommand();
  return (
    <span className="api-action">
      <button
        className="btn"
        disabled={disabled || a.pending}
        onClick={() =>
          void a
            .execute(input)
            .then(onDone)
            .catch(() => {})
        }
      >
        {a.pending ? "Working…" : children}
      </button>
      {Boolean(a.error) && (
        <span role="alert" className="api-error">
          {a.error instanceof Error ? a.error.message : "Request failed"}
        </span>
      )}
    </span>
  );
}
export type Column = { label: string; render: (r: Row) => ReactNode };
export const column = (name: string, label = name): Column => ({
  label,
  render: (r) =>
    /At$/.test(name) && r[name] ? (
      <WorkspaceDate value={r[name]} />
    ) : (
      str(r[name]) || "—"
    ),
});
export function WorkspaceDate({ value }: { value: unknown }) {
  const { locale } = useLiveWorkspace(),
    date = new Date(str(value));
  return (
    <>
      {Number.isFinite(date.getTime())
        ? new Intl.DateTimeFormat(locale, {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "UTC",
          }).format(date)
        : str(value)}
    </>
  );
}
export const statusColumn: Column = {
  label: "Status",
  render: (r) => <Badge>{str(r.status ?? r.state)}</Badge>,
};
export function Table({
  rows,
  columns,
  empty = "No records found.",
}: {
  rows: Row[];
  columns: Column[];
  empty?: string;
}) {
  return rows.length ? (
    <div
      className="tablewrap"
      tabIndex={0}
      role="group"
      aria-label="Scrollable records"
    >
      <table className="table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.label} scope="col">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={key(r) || i}>
              {columns.map((c) => (
                <td key={c.label}>{c.render(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <p className="muted">{empty}</p>
  );
}
export function Listing({
  operation,
  params = {},
  query = {},
  columns,
  renderRows,
}: {
  renderRows?: (rows: Row[]) => ReactNode;
  operation: Operation;
  params?: Row;
  query?: Row;
  columns: Column[];
}) {
  const [cursors, setCursors] = useState<string[]>([""]),
    cursor = cursors.at(-1) ?? "",
    resource = useResource(operation, params, { ...query, limit: 30, cursor });
  return (
    <Resource query={resource}>
      {(data) => (
        <>
          {renderRows ? (
            renderRows(items(data))
          ) : (
            <Table rows={items(data)} columns={columns} />
          )}
          {(cursors.length > 1 || Boolean(row(data.page).nextCursor)) && (
            <div className="actions api-pagination">
              <button
                className="btn"
                disabled={cursors.length === 1}
                onClick={() => setCursors(cursors.slice(0, -1))}
              >
                Previous
              </button>
              <span>Page {cursors.length}</span>
              <button
                className="btn"
                disabled={!row(data.page).nextCursor}
                onClick={() =>
                  setCursors([...cursors, str(row(data.page).nextCursor)])
                }
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </Resource>
  );
}
export function Details({ value }: { value: unknown }) {
  return (
    <dl className="api-details">
      {Object.entries(row(value))
        .filter(([k]) => !["capabilities", "tenantId", "projectId"].includes(k))
        .map(([name, v]) => (
          <div key={name}>
            <dt>{name.replaceAll("_", " ").replace(/([A-Z])/g, " $1")}</dt>
            <dd>
              {Array.isArray(v) &&
              v.every((item) => typeof item !== "object") ? (
                v.length ? (
                  <ul>
                    {v.map((item, i) => (
                      <li key={i}>{str(item)}</li>
                    ))}
                  </ul>
                ) : (
                  "—"
                )
              ) : typeof v === "object" && v !== null ? (
                <details className="metadata-disclosure">
                  <summary>View details</summary>
                  <pre tabIndex={0}>{JSON.stringify(v, null, 2)}</pre>
                </details>
              ) : (
                str(v) || "—"
              )}
            </dd>
          </div>
        ))}
    </dl>
  );
}
export function useDialog() {
  const [dialog, setDialog] = useState<{
    title: string;
    content: ReactNode;
  } | null>(null);
  return {
    open: (title: string, content: ReactNode) => setDialog({ title, content }),
    close: () => setDialog(null),
    element: dialog ? (
      <Modal title={dialog.title} onClose={() => setDialog(null)}>
        {dialog.content}
      </Modal>
    ) : null,
  };
}
export function Job({
  jobId,
  projectId,
}: {
  jobId: string;
  projectId: string;
}) {
  const job = useResource("job", { jobId, projectId });
  return (
    <Resource query={job}>
      {(data) => (
        <section className="api-job">
          <h2>Background job</h2>
          <Badge>{str(data.state)}</Badge>
          {Boolean(data.errorCode) && <p role="alert">{str(data.errorCode)}</p>}
          {row(data.result).content ? (
            <>
              <details className="detail-disclosure">
                <summary>Preview export</summary>
                <pre className="api-document" tabIndex={0}>
                  {str(row(data.result).content)}
                </pre>
              </details>
              <Download
                value={str(row(data.result).content)}
                name="audit.csv"
              />
            </>
          ) : row(data.result).answer ? (
            <>
              <MarkdownDocumentReader content={str(row(data.result).answer)} />
              <Table
                rows={list(row(data.result).citations)}
                columns={[
                  column("sourceId", "Source"),
                  column("documentVersionId", "Document version"),
                  column("citationLocator", "Citation"),
                ]}
              />
            </>
          ) : (
            <Details value={data.result} />
          )}
        </section>
      )}
    </Resource>
  );
}
export function Download({
  value,
  name = "document.json",
  label = "Download",
}: {
  value: string;
  name?: string;
  label?: string;
}) {
  return (
    <button
      className="btn"
      onClick={() => {
        const u = URL.createObjectURL(new Blob([value]));
        const a = document.createElement("a");
        a.href = u;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(u), 1000);
      }}
    >
      {label}
    </button>
  );
}
export const ticketTypes = [
  "SOFTWARE_SUPPORT",
  "APPLICATION_ACCESS",
  "DEVICE_PROVISIONING",
];
export const classifications = ["INTERNAL", "RESTRICTED", "SYNTHETIC"];
export function TicketChoice({ onSelect }: { onSelect: (id: string) => void }) {
  const navigate = useNavigate();
  return (
    <button
      className="btn"
      onClick={() => {
        onSelect("");
        navigate("/tickets");
      }}
    >
      Choose a ticket
    </button>
  );
}
export function asLines(value: unknown) {
  return str(value)
    .split("\n")
    .map((v) => v.trim())
    .filter(Boolean);
}
export { row, list, items, key, str };
