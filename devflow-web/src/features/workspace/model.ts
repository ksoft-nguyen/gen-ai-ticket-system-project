import seed from "./seed.json";

export type Ticket = (typeof seed.tickets)[number];
export type WorkflowStep = (typeof seed.runs)[number]["steps"][number];
export type WorkflowRun = (typeof seed.runs)[number] & {
  snapshots?: Record<
    string,
    {
      number: number;
      input: string;
      output: string;
      package: string;
      feedback: string;
      decision: string;
    }[]
  >;
};
export type WorkflowNode = {
  id: string;
  name: string;
  type: string;
  x: number;
  y: number;
};
export type WorkflowTemplate = {
  id: string;
  name: string;
  type: string;
  version: string;
  status: string;
  summary: string;
  trigger?: string;
  inputRequirements?: string[];
  expectedOutputs?: string[];
  reviewPolicy?: string;
  roles?: string[];
  owner?: string;
  nodes: WorkflowNode[];
  edges: string[][];
};
export type Source = (typeof seed.sources)[number];
export type Knowledge = (typeof seed.knowledge)[number];
export type JiraDraft = (typeof seed.jira)[number];
export type Workspace = Omit<typeof seed, "templates" | "runs"> & {
  locale: "en-US" | "en-GB";
  templates: WorkflowTemplate[];
  runs: WorkflowRun[];
};
export const STORAGE_KEY = "devflow-web-v12-workspace";
export const freshWorkspace = (): Workspace =>
  structuredClone({ ...seed, locale: "en-US" as const });
export function loadWorkspace(): Workspace {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    );
    const reference = freshWorkspace();
    if (value && typeof value === "object") {
      const saved = value as Workspace;
      // A damaged or older preview must not prevent the application from opening.
      const valid = (Object.keys(reference) as (keyof Workspace)[]).every(
        (key) =>
          Array.isArray(reference[key])
            ? Array.isArray(saved[key])
            : typeof saved[key] === "string",
      );
      if (
        valid &&
        ["PAY", "CITY"].includes(saved.project) &&
        saved.tickets.every(
          (t) => Array.isArray(t.evidence) && Array.isArray(t.timeline),
        ) &&
        saved.templates.every(
          (t) => Array.isArray(t.nodes) && Array.isArray(t.edges),
        ) &&
        saved.runs.every(
          (r) => Array.isArray(r.steps) && Array.isArray(r.history),
        )
      )
        return saved;
    }
  } catch {
    /* Private browsing and corrupt storage use the sample dataset. */
  }
  return freshWorkspace();
}
export const canReview = (role: string) =>
  role === "Tech Lead" || role === "Admin";
export function record(
  db: Workspace,
  action: string,
  object: string,
  outcome: string,
) {
  db.audit.unshift({
    time: new Intl.DateTimeFormat(db.locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Ho_Chi_Minh",
    }).format(new Date()),
    actor: db.role,
    action,
    object,
    outcome,
  });
}
export function downloadFile(
  name: string,
  content: string,
  type = "text/plain",
) {
  const url = URL.createObjectURL(
    new Blob([content], { type: `${type};charset=utf-8` }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
export function formatDate(raw: string, locale: string) {
  if (raw === "Today") return raw;
  const date = new Date(`${raw} 00:00:00 GMT`);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(locale, {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }).format(date)
    : raw;
}
export function validateWorkflow(t: WorkflowTemplate): string | null {
  const start = t.nodes.filter((n) => n.type === "start");
  const end = t.nodes.filter((n) => n.type === "end");
  const ids = new Set(t.nodes.map((n) => n.id));
  if (start.length !== 1 || end.length !== 1)
    return "A workflow requires one start and one end event.";
  if (
    ids.size !== t.nodes.length ||
    t.edges.some(([a, b]) => !a || !b || !ids.has(a) || !ids.has(b))
  )
    return "Connections must reference distinct, existing nodes.";
  const visited = new Set<string>();
  const visiting = new Set<string>();
  function visit(id: string): boolean {
    if (visiting.has(id)) return false;
    if (visited.has(id)) return true;
    visiting.add(id);
    for (const [a, b] of t.edges) if (a === id && b && !visit(b)) return false;
    visiting.delete(id);
    visited.add(id);
    return true;
  }
  if (!visit(start[0]!.id))
    return "Workflow connections must not contain a cycle.";
  if (visited.size !== ids.size)
    return "Every node must be reachable from the start event.";
  const reachesEnd = (id: string): boolean =>
    id === end[0]!.id ||
    t.edges.some(([a, b]) => a === id && !!b && reachesEnd(b));
  if (!t.nodes.every((n) => reachesEnd(n.id)))
    return "Every branch must reach the end event.";
  return null;
}
