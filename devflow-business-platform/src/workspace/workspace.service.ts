import { compileBpmn, legacyBpmn, type BpmnIssue } from "./bpmn.js";
import { RequestActions, requestStatus } from "./request-actions.js";
import {
  membership,
  canReadTicket,
  canDecideReview,
  canExecuteDemoRequest,
} from "./authorization.js";
import { knowledgeScore } from "./knowledge-search.js";
import { BPMN_EXECUTION_PROFILE } from "../contracts/bpmn.js";
import { workspaceStepResultSchema } from "../contracts/workspace.js";
import { createHash, randomUUID } from "node:crypto";
import { artifactHash } from "../workflow/workflow.service.js";
import {
  DomainError,
  canonicalDigest,
  projectRole,
  visibleToUser,
} from "../common.js";
import {
  object,
  rows,
  text,
  type Row,
  type WorkspaceActor,
  type WorkspaceStore,
} from "./types.js";
export const digest = canonicalDigest;
const contentHash = (content: unknown): string =>
  "sha256:" + createHash("sha256").update(text(content)).digest("hex");
export function normalize(input: Row): Row {
  return Object.fromEntries(
    Object.entries(input).map(([k, v]) => [
      k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()),
      v,
    ]),
  );
}
function fail(code: string, message: string, status = 409): never {
  throw new DomainError(code, message, status);
}
function reviewSummary(review: Row): Row {
  const summary = { ...review };
  delete summary.target_snapshot;
  return summary;
}
function needsRequesterInformation(ticket: Row, analysis?: Row): boolean {
  if (text(ticket.type) === "SOFTWARE_SUPPORT")
    return ["service", "environment", "impact"].some(
      (field) => !text(ticket[field]).trim(),
    );
  const report = object(analysis?.report),
    summary = object(report.summary),
    classification = object(report.classification),
    hasText = (value: unknown) =>
      Array.isArray(value) &&
      value.some((item) => typeof item === "string" && item.trim().length > 0);
  return (
    hasText(summary.missing_information) ||
    hasText(classification.missing_fields)
  );
}
const successful = (ticket: Row) =>
  ["RESOLVED", "CLOSED"].includes(text(ticket.status));
const terminal = (ticket: Row) =>
  successful(ticket) || ticket.status === "REJECTED";
const uid = () => randomUUID();
const writeOps = new Set([
  "requestCreate",
  "requestRevise",
  "requestSubmit",
  "requestDecide",
  "requestExecute",
  "reviseAttemptPlan",
  "createTicket",
  "patchTicket",
  "clarifyTicket",
  "evidence",
  "completeEvidence",
  "linkTicket",
  "start",
  "decision",
  "retry",
  "createTemplate",
  "cloneTemplate",
  "saveDefinition",
  "saveBpmn",
  "reviewTemplate",
  "createBinding",
  "knowledgeAnswer",
  "createSource",
  "sourceVersion",
  "ingest",
  "reviewSource",
  "revokeSource",
  "createDraft",
  "reviseDraft",
  "reviewDraft",
  "reconcile",
  "auditExport",
  "membership",
  "createTeam",
  "teamMember",
  "removeTeamMember",
  "project",
  "createConnector",
]);
export function validateLinearDefinition(definition: Row): string[] {
  const nodes = rows(definition.nodes),
    edges = rows(definition.edges),
    errors: string[] = [];
  const ids = new Set(nodes.map((n) => text(n.id)));
  if (ids.size !== nodes.length) errors.push("Node identifiers must be unique");
  const start = nodes.filter((n) => n.kind === "start"),
    end = nodes.filter((n) => n.kind === "end");
  if (start.length !== 1 || end.length !== 1)
    errors.push("Exactly one start and end required");
  for (const n of nodes) {
    const aiCaps = object(n.config).aiCapabilities;
    const allowedCaps = [
      "summarize",
      "classify",
      "similar",
      "retrieve",
      "hypothesize",
      "plan",
      "render_markdown",
      "rework",
    ];
    if (
      aiCaps !== undefined &&
      (!Array.isArray(aiCaps) ||
        aiCaps.some((cap) => !allowedCaps.includes(text(cap))) ||
        !["summarize", "classify", "render_markdown", "rework"].every((cap) =>
          aiCaps.includes(cap),
        ))
    )
      errors.push(
        "AI capabilities must use the allowlist and include summary, classification, rendering and rework",
      );
    const incoming = edges.filter((e) => e.to === n.id).length,
      outgoing = edges.filter((e) => e.from === n.id).length;
    if (
      incoming !== (n.kind === "start" ? 0 : 1) ||
      outgoing !== (n.kind === "end" ? 0 : 1)
    )
      errors.push(
        "Linear incoming/outgoing connections required: " + text(n.id),
      );
    if (n.kind === "gateway")
      errors.push("Gateways are not executable in the MVP");
    if (
      !["start", "end", "ai", "human", "task", "integration"].includes(
        text(n.kind),
      )
    )
      errors.push("Unsupported node kind");
    if (
      !["start", "end"].includes(text(n.kind)) &&
      ![
        "investigate",
        "human-review",
        "action-draft",
        "incident-triage",
      ].includes(text(object(n.config).operation))
    )
      errors.push("Unsupported executor operation");
  }
  if (edges.some((e) => !ids.has(text(e.from)) || !ids.has(text(e.to))))
    errors.push("Unknown edge node");
  let current = start[0]?.id;
  const visited = new Set<unknown>();
  while (current && !visited.has(current)) {
    visited.add(current);
    current = edges.find((e) => e.from === current)?.to;
  }
  if (current || visited.size !== nodes.length)
    errors.push("Cycles or unreachable nodes");
  return [...new Set(errors)];
}
async function definitionReport(definition: Row, checkStoredProjection = true) {
  let checked = definition;
  const issues: BpmnIssue[] = [];
  if (text(definition.bpmnXml)) {
    const compiled = await compileBpmn(text(definition.bpmnXml));
    checked = compiled.definition;
    issues.push(...compiled.issues);
    if (checkStoredProjection && digest(checked) !== digest(definition))
      issues.push({
        elementId: "",
        code: "BPMN_PROJECTION_MISMATCH",
        message:
          "Stored execution graph does not match its BPMN XML. Save the BPMN draft again.",
      });
  }
  const errors = [
    ...new Set([
      ...issues.map((i) => i.message),
      ...validateLinearDefinition(checked),
    ]),
  ];
  return {
    valid: !errors.length,
    errors,
    issues,
    profile: BPMN_EXECUTION_PROFILE,
    definitionHash: digest(checked),
    nodeCount: rows(checked.nodes).length,
    edgeCount: rows(checked.edges).length,
  };
}

export class WorkspaceService {
  constructor(
    private readonly store: WorkspaceStore,
    private readonly capabilitiesConfig: { answerEnabled?: boolean } = {},
  ) {}
  private async one(
    db: WorkspaceStore,
    table: string,
    where: Row,
  ): Promise<Row> {
    return (
      (await db.find(table, where))[0] ??
      fail("NOT_FOUND", "Resource unavailable", 404)
    );
  }
  private async scope(
    db: WorkspaceStore,
    actor: WorkspaceActor,
    projectId: string,
  ): Promise<{ project: Row; role: string }> {
    const project = await this.one(db, "projects", { id: projectId });
    if (project.tenant_id !== actor.tenantId)
      fail("NOT_FOUND", "Resource unavailable", 404);
    const role = await membership(db, actor, projectId);
    return { project, role };
  }
  private async visibleTicket(
    db: WorkspaceStore,
    actor: WorkspaceActor,
    t: Row,
  ): Promise<boolean> {
    return canReadTicket(db, actor, t);
  }
  private async ticket(
    db: WorkspaceStore,
    actor: WorkspaceActor,
    id: string,
  ): Promise<Row> {
    const t = await this.one(db, "tickets", { id });
    if (!(await this.visibleTicket(db, actor, t)))
      fail("NOT_FOUND", "Ticket unavailable", 404);
    return t;
  }
  private async visibleLinks(c: Context, links: Row[]): Promise<Row[]> {
    const visible: Row[] = [];
    for (const link of links) {
      const other = (
        await c.db.find("tickets", { id: link.related_ticket_id })
      )[0];
      if (other && (await this.visibleTicket(c.db, c.actor, other)))
        visible.push(link);
    }
    return visible;
  }
  private async reviewTicket(
    db: WorkspaceStore,
    review: Row,
  ): Promise<Row | undefined> {
    if (review.attempt_id) {
      const a = await this.one(db, "attempts", { id: review.attempt_id });
      const i = await this.one(db, "instances", { id: a.workflow_id });
      return this.one(db, "tickets", { id: i.ticket_id });
    }
    if (review.jira_draft_revision_id) {
      const revision = await this.one(db, "revisions", {
        id: review.jira_draft_revision_id,
      });
      const draft = await this.one(db, "drafts", { id: revision.draft_id });
      return this.one(db, "tickets", { id: draft.ticket_id });
    }
    return undefined;
  }
  private async visibleReviews(c: Context, candidates: Row[]): Promise<Row[]> {
    const visible: Row[] = [];
    for (const review of candidates) {
      const ticket = await this.reviewTicket(c.db, review);
      if (
        ticket
          ? await this.visibleTicket(c.db, c.actor, ticket)
          : review.requester_id === c.actor.userId ||
            ["APPROVER", "ADMIN"].includes(c.role)
      )
        visible.push(review);
    }
    return visible;
  }
  private async authorizeOperation(op: string, c: Context): Promise<void> {
    const admin = new Set([
      "membership",
      "memberships",
      "createTeam",
      "teamMember",
      "removeTeamMember",
      "project",
      "createConnector",
      "connectors",
      "testConnector",
      "audit",
      "auditExport",
      "createTemplate",
      "cloneTemplate",
      "saveDefinition",
      "saveBpmn",
      "validateBpmn",
      "reviewTemplate",
      "createBinding",
      "createSource",
      "sourceVersion",
      "ingest",
      "reviewSource",
      "revokeSource",
    ]);
    if (admin.has(op) && c.role !== "ADMIN")
      fail("FORBIDDEN", "Administrator permission required", 403);
    const { db, actor, params: p } = c;
    let ticketId = text(p.ticketId);
    if (p.instanceId)
      ticketId = text(
        (await this.one(db, "instances", { id: p.instanceId })).ticket_id,
      );
    if (p.stepId) {
      const step = await this.one(db, "steps", { id: p.stepId });
      ticketId = text(
        (await this.one(db, "instances", { id: step.instance_id })).ticket_id,
      );
    }
    if (p.attemptId) {
      const a = await this.one(db, "attempts", { id: p.attemptId });
      ticketId = text(
        (await this.one(db, "instances", { id: a.workflow_id })).ticket_id,
      );
    }
    let draftId = p.draftId;
    if (p.actionId) {
      const action = await this.one(db, "actions", { id: p.actionId });
      const revision = await this.one(db, "revisions", {
        id: action.draft_revision_id,
      });
      draftId = revision.draft_id;
    }
    if (p.revisionId)
      draftId = (await this.one(db, "revisions", { id: p.revisionId }))
        .draft_id;
    if (draftId)
      ticketId = text(
        (await this.one(db, "drafts", { id: draftId })).ticket_id,
      );
    if (p.reviewId) {
      const review = await this.one(db, "reviews", { id: p.reviewId });
      if (!(await this.visibleReviews(c, [review])).length)
        fail("NOT_FOUND", "Review unavailable", 404);
      const t = await this.reviewTicket(db, review);
      if (t) ticketId = text(t.id);
    }
    if (p.requestActionId)
      ticketId = text(
        (await this.one(db, "request_actions", { id: p.requestActionId }))
          .ticket_id,
      );
    if (
      op === "requestExecute" &&
      !["SUPPORT_ENGINEER", "ADMIN"].includes(c.role)
    )
      fail(
        "EXECUTION_FORBIDDEN",
        "Assigned support or administrator required",
        403,
      );
    if (ticketId) {
      const ticket = await this.ticket(db, actor, ticketId);
      if (ticket.project_id !== c.projectId)
        fail("NOT_FOUND", "Ticket unavailable", 404);
      if (
        op === "requestExecute" &&
        !(await canExecuteDemoRequest(db, actor, ticket))
      )
        fail(
          "EXECUTION_FORBIDDEN",
          "Assigned support or administrator required",
          403,
        );
      if (
        [
          "patchTicket",
          "clarifyTicket",
          "evidence",
          "completeEvidence",
          "evidenceUploadIntent",
          "linkTicket",
          "start",
          "retry",
          "reviseAttemptPlan",
          "createDraft",
          "reviseDraft",
          "reviewDraft",
          "requestCreate",
          "requestRevise",
          "requestSubmit",
        ].includes(op) &&
        c.role === "APPROVER" &&
        ticket.requester_id !== actor.userId
      )
        fail(
          "TICKET_WRITE_FORBIDDEN",
          "Approvers may review but cannot edit another requester intake or action",
          403,
        );
    }
    if (p.jobId) {
      const job = await this.one(db, "jobs", { id: p.jobId });
      if (job.requested_by !== actor.userId && c.role !== "ADMIN")
        fail("NOT_FOUND", "Job unavailable", 404);
    }
  }
  private async projectFor(
    db: WorkspaceStore,
    op: string,
    p: Row,
    b: Row,
  ): Promise<string> {
    if (p.projectId || b.project_id) return text(p.projectId ?? b.project_id);
    if (p.ticketId)
      return text(
        (await this.one(db, "tickets", { id: p.ticketId })).project_id,
      );
    const direct: Record<string, string> = {
      requestActionId: "request_actions",
      instanceId: "instances",
      stepId: "steps",
      reviewId: "reviews",
      sourceId: "sources",
      draftId: "drafts",
      actionId: "actions",
      teamId: "teams",
      connectorId: "connectors",
      templateId: "templates",
    };
    for (const [k, table] of Object.entries(direct))
      if (p[k])
        return text((await this.one(db, table, { id: p[k] })).project_id);
    if (p.attemptId) {
      const a = await this.one(db, "attempts", { id: p.attemptId });
      return text(
        (await this.one(db, "instances", { id: a.workflow_id })).project_id,
      );
    }
    if (p.revisionId) {
      const r = await this.one(db, "revisions", { id: p.revisionId });
      return text(
        (await this.one(db, "drafts", { id: r.draft_id })).project_id,
      );
    }
    if (p.versionId) {
      const table = ["ingest", "reviewSource", "revokeSource"].includes(op)
        ? "source_versions"
        : op === "documentVersion"
          ? "documents"
          : "template_versions";
      return text(
        (
          await this.one(db, table, {
            id: op === "documentVersion" ? p.documentId : p.versionId,
          })
        ).project_id,
      );
    }
    return fail("INVALID_SCOPE", "Project required", 400);
  }
  async handle(
    actor: WorkspaceActor,
    op: string,
    params: Row = {},
    body: Row = {},
    query: Row = {},
    headers: Row = {},
  ): Promise<unknown> {
    const b = normalize(body);
    const user = await this.one(this.store, "users", {
      id: actor.userId,
      tenant_id: actor.tenantId,
    });
    if (user.status !== "ACTIVE")
      fail("UNAUTHORIZED", "Identity is inactive", 401);
    if (op === "me" || op === "projects" || op === "templates") {
      const memberships = await this.store.find("memberships", {
        user_id: actor.userId,
        status: "ACTIVE",
      });
      const projects: Row[] = [];
      for (const m of memberships) {
        const p = await this.one(this.store, "projects", { id: m.project_id });
        if (p.tenant_id === actor.tenantId)
          projects.push({
            ...p,
            role: projectRole(m.role),
          });
      }
      if (op === "me")
        return {
          userId: actor.userId,
          tenantId: actor.tenantId,
          displayName: user.display_name,
          projects,
          preferences: user.preferences,
        };
      if (op === "projects") return this.page(projects, query);
      const versions: Row[] = [];
      for (const p of projects) {
        const vs = await this.store.find("template_versions", {
          project_id: p.id,
        });
        versions.push(
          ...vs.filter(
            (v) =>
              v.status === "PUBLISHED" ||
              (query.includeDrafts === "true" && p.role === "ADMIN") ||
              v.owner_id === actor.userId,
          ),
        );
      }
      return this.page(versions, query);
    }
    const projectId = await this.projectFor(this.store, op, params, b);
    const work = async (db: WorkspaceStore): Promise<unknown> => {
      const { project, role } = await this.scope(db, actor, projectId);
      const context = {
        db,
        actor,
        projectId,
        project,
        role,
        params,
        b,
        query,
        headers,
      };
      await this.authorizeOperation(op, context);
      if (!writeOps.has(op)) return this.execute(op, context);
      const key = text(headers.idempotencyKey);
      if (!key || key.length > 200)
        fail(
          "IDEMPOTENCY_REQUIRED",
          "A bounded Idempotency-Key is required",
          400,
        );
      const recordId = digest([actor.tenantId, actor.userId, op, key]);
      const hash = digest([params, b]);
      const prior = (await db.find("idempotency", { id: recordId }))[0];
      if (prior) {
        if (prior.request_hash !== hash)
          fail("IDEMPOTENCY_CONFLICT", "Key already used with different input");
        if (op === "reviseAttemptPlan")
          await this.actionPlan({
            ...context,
            params: { ...params, editPlan: false },
          });
        return prior.response;
      }
      const result = await this.execute(op, context);
      await db.insert("idempotency", {
        id: recordId,
        tenant_id: actor.tenantId,
        actor_id: actor.userId,
        operation: op,
        request_hash: hash,
        response: result,
      });
      return result;
    };
    return writeOps.has(op)
      ? this.store.transaction(actor.tenantId + ":" + projectId, work)
      : work(this.store);
  }
  private page(items: Row[], query: Row, sortBy = "created_at"): Row {
    let result = [...items].sort(
      (a, b) =>
        text(b[sortBy]).localeCompare(text(a[sortBy])) ||
        text(b.id).localeCompare(text(a.id)),
    );
    for (const key of [
      "status",
      "type",
      "priority",
      "assigneeTeamId",
      "ticketId",
      "actorId",
      "action",
      "subjectId",
    ])
      if (query[key]) {
        const field =
          (
            {
              assigneeTeamId: "assignee_team_id",
              ticketId: "ticket_id",
              actorId: "actor_id",
              subjectId: "object_id",
            } as Record<string, string>
          )[key] ?? key;
        result = result.filter((r) => r[field] === query[key]);
      }
    if (query.targetType) {
      const field = (
        {
          attempt: "attempt_id",
          template: "template_version_id",
          source: "source_version_id",
          jira: "jira_draft_revision_id",
        } as Record<string, string>
      )[text(query.targetType)]!;
      result = result.filter((r) => r[field]);
    }
    if (query.q)
      result = result.filter((r) =>
        JSON.stringify(r).toLowerCase().includes(text(query.q).toLowerCase()),
      );
    if (query.cursor) {
      let cursor: Row;
      try {
        cursor = object(
          JSON.parse(Buffer.from(text(query.cursor), "base64url").toString()),
        );
      } catch {
        fail("INVALID_CURSOR", "Invalid pagination cursor", 400);
      }
      const i = result.findIndex((r) => r.id === cursor.id);
      if (i < 0)
        fail(
          "INVALID_CURSOR",
          "Cursor no longer exists in the selected scope",
          400,
        );
      result = result.slice(i + 1);
    }
    const limit = Math.min(Number(query.limit) || 30, 100),
      itemsPage = result.slice(0, limit),
      last = itemsPage.at(-1);
    return {
      items: itemsPage,
      page: {
        hasMore: result.length > limit,
        nextCursor:
          result.length > limit && last
            ? Buffer.from(JSON.stringify({ id: last.id })).toString("base64url")
            : null,
      },
    };
  }
  private base(c: Context): Row {
    return { id: uid(), tenant_id: c.actor.tenantId, project_id: c.projectId };
  }
  // Both paths run under the same project transaction as the final approval or execution.
  private async finishTicket(
    c: Context,
    ticket: Row,
    legacy = false,
  ): Promise<void> {
    if (terminal(ticket)) return;
    const where = { ticket_id: ticket.id };
    const instances = await c.db.find("instances", where);
    if (instances.some((i) => i.status !== "COMPLETED")) return;
    const actions = await c.db.find("request_actions", where);
    const needsExecution =
      !legacy &&
      ["APPLICATION_ACCESS", "DEVICE_PROVISIONING"].includes(text(ticket.type));
    const pending =
      (needsExecution && !actions.length) ||
      actions.some((a) => a.state !== "EXECUTED");
    if (pending && !instances.length) return;
    const status = pending ? "IN_PROGRESS" : legacy ? "CLOSED" : "RESOLVED";
    const changed = await c.db.update(
      "tickets",
      { id: ticket.id, version: ticket.version },
      {
        status,
        version: Number(ticket.version) + 1,
        updated_at: new Date().toISOString(),
      },
    );
    if (!changed.length)
      fail("PRECONDITION_FAILED", "Ticket changed during completion", 412);
    if (pending) return;
    const details = {
      status,
      workflowId: instances[0]?.id ?? null,
      actionIds: actions.map((a) => a.id),
    };
    await this.activity(c, ticket.id, "Ticket resolved", details);
    await this.audit(c, "Ticket resolved", "ticket", ticket.id, details);
  }
  private async audit(
    c: Context,
    action: string,
    type: string,
    id: unknown,
    details: Row = {},
  ): Promise<void> {
    await c.db.insert("audit", {
      ...this.base(c),
      actor_id: c.actor.userId,
      action,
      object_type: type,
      object_id: id,
      details,
      correlation_id: text(c.headers.correlationId) || uid(),
    });
  }
  private async activity(
    c: Context,
    ticketId: unknown,
    event: string,
    details: Row = {},
  ): Promise<void> {
    await c.db.insert("activity", {
      ...this.base(c),
      ticket_id: ticketId,
      actor_id: c.actor.userId,
      event_type: event,
      details,
      correlation_id: text(c.headers.correlationId) || uid(),
    });
  }
  private precondition(c: Context, row: Row): void {
    const expected = text(c.headers.ifMatch).replace(/^"|"$/g, "");
    if (!expected)
      fail("PRECONDITION_REQUIRED", "If-Match resource version required", 428);
    if (expected !== String(row.version))
      fail("PRECONDITION_FAILED", "Resource has changed", 412);
  }
  private async event(
    c: Context,
    type: string,
    aggregate: Row,
    payload: Row,
  ): Promise<void> {
    const messageId = uid();
    await c.db.insert("outbox", {
      id: messageId,
      envelope: {
        schema_version: "2.0",
        event_type: type,
        message_id: messageId,
        producer: "devflow-business-platform",
        tenant_id: c.actor.tenantId,
        project_id: c.projectId,
        aggregate_id: aggregate.id,
        aggregate_version: aggregate.version ?? 1,
        occurred_at: new Date().toISOString(),
        correlation_id: text(c.headers.correlationId) || uid(),
        causation_id: text(c.headers.idempotencyKey),
        payload,
      },
    });
  }
  private async job(c: Context, kind: string, input: Row): Promise<Row> {
    const job = await c.db.insert("jobs", {
      ...this.base(c),
      requested_by: c.actor.userId,
      kind,
      input,
    });
    await this.event(c, "job.requested.v2", job, { job_id: job.id });
    return job;
  }
  private async request(
    c: Context,
    target: string,
    row: Row,
    snapshot: Row,
    requester: string,
  ): Promise<Row> {
    const prior = await c.db.find("reviews", {
      [target]: row.id,
      status: "PENDING",
    });
    if (prior.length) fail("REVIEW_EXISTS", "A review is already pending");
    const r = await c.db.insert("reviews", {
      ...this.base(c),
      [target]: row.id,
      target_hash: digest(snapshot),
      target_snapshot: snapshot,
      checklist_version_id: "quality-v2",
      version: 1,
      status: "PENDING",
      requester_id: requester,
      expected_role: "APPROVER",
    });
    await this.audit(c, "Review requested", target, row.id);
    return r;
  }
  private async execute(op: string, c: Context): Promise<unknown> {
    const { db, actor, projectId, params: p, b, query: q } = c;
    const resource = async (table: string, id: unknown) => {
      const row = await this.one(db, table, { id });
      if (row.project_id !== undefined && row.project_id !== projectId)
        fail("NOT_FOUND", "Resource unavailable", 404);
      return row;
    };
    const ticket = async () => {
      const t = await this.ticket(db, actor, text(p.ticketId));
      if (t.project_id !== projectId)
        fail("NOT_FOUND", "Ticket unavailable in selected project", 404);
      return t;
    };
    const scoped = async (table: string) =>
      db.find(table, { tenant_id: actor.tenantId, project_id: projectId });
    if (
      [
        "projectRequestActions",
        "requestCatalog",
        "requestActions",
        "requestCreate",
        "requestRevise",
        "requestSubmit",
        "requestDecide",
        "requestExecute",
      ].includes(op)
    ) {
      if (op === "requestCreate" && terminal(await ticket()))
        fail("TICKET_CLOSED", "Cannot add an action to a finished ticket");
      const result = await new RequestActions(
        db,
        actor,
        projectId,
        c.role,
      ).handle(op, p, b, c.headers);
      if (op === "requestExecute" && result.state === "EXECUTED")
        await this.finishTicket(
          c,
          await this.ticket(db, actor, text(result.ticket_id)),
        );
      return result;
    }
    switch (op) {
      case "ticketDetail": {
        const t = await ticket();
        const i = (await db.find("instances", { ticket_id: t.id }))[0];
        return {
          ...t,
          requester_name: (
            await db.find("users", {
              id: t.requester_id,
              tenant_id: actor.tenantId,
            })
          )[0]?.display_name,
          evidence: await db.find("evidence", { ticket_id: t.id }),
          activity: await db.find("activity", { ticket_id: t.id }),
          links: await this.visibleLinks(
            c,
            await db.find("links", { ticket_id: t.id }),
          ),
          jira_connectors: (await scoped("connectors"))
            .filter((connector) => connector.provider === "JIRA")
            .map((connector) => ({
              id: connector.id,
              name: "Jira / " + text(object(connector.config).jiraProjectKey),
              mode: connector.mode,
            })),
          workflow: i ? await this.instanceView(c, i) : null,
          capabilities: this.capabilities(c, t),
        };
      }
      case "teams":
        return this.page(
          await Promise.all(
            (await scoped("teams")).map(async (team) => ({
              ...team,
              members: await db.find("team_members", { team_id: team.id }),
            })),
          ),
          q,
        );
      case "tickets": {
        const visible: Row[] = [];
        const history = q.status === "SUCCESSFUL";
        const workflows = new Map<unknown, unknown>();
        if (history)
          for (const i of await scoped("instances"))
            if (i.status === "COMPLETED") workflows.set(i.ticket_id, i.id);
        for (const t of await scoped("tickets")) {
          if (history && !successful(t)) continue;
          if (await this.visibleTicket(db, actor, t))
            visible.push(
              history ? { ...t, workflow_id: workflows.get(t.id) ?? null } : t,
            );
        }
        return history
          ? this.page(visible, { ...q, status: undefined }, "updated_at")
          : this.page(visible, q);
      }
      case "dashboard": {
        const ts: Row[] = [];
        for (const t of await scoped("tickets"))
          if (await this.visibleTicket(db, actor, t)) ts.push(t);
        const reviews = (
          await this.visibleReviews(c, await scoped("reviews"))
        ).filter((r) => r.status === "PENDING");
        let pendingActions = 0;
        for (const action of await db.find("request_actions", {
          tenant_id: actor.tenantId,
          project_id: projectId,
          state: "PENDING_APPROVAL",
        })) {
          const actionTicket = await this.one(db, "tickets", {
            id: action.ticket_id,
          });
          if (await this.visibleTicket(db, actor, actionTicket))
            pendingActions++;
        }
        return {
          totalTickets: ts.length,
          activeTickets: ts.filter(
            (t) => !["RESOLVED", "CLOSED", "REJECTED"].includes(text(t.status)),
          ).length,
          awaitingReview: reviews.length + pendingActions,
          publishedSources: (await scoped("source_versions")).filter(
            (s) => s.status === "PUBLISHED",
          ).length,
          recentTickets: this.page(ts, { limit: 10 }).items,
          reviewQueue: reviews.slice(0, 10).map(reviewSummary),
        };
      }
      case "createTicket": {
        if (b.assignee_team_id) {
          if (c.role !== "ADMIN")
            fail(
              "ASSIGNMENT_FORBIDDEN",
              "Only an administrator may assign tickets",
              403,
            );
          await resource("teams", b.assignee_team_id);
        }
        const current = (
          await db.find("counters", { project_id: projectId })
        )[0];
        const value = current ? Number(current.value) + 1 : 3001;
        if (current)
          await db.update("counters", { project_id: projectId }, { value });
        else await db.insert("counters", { project_id: projectId, value });
        const t = await db.insert("tickets", {
          id: uid(),
          tenant_id: actor.tenantId,
          project_id: projectId,
          requester_id: actor.userId,
          status: "OPEN",
          version: 1,
          ticket_key:
            (b.type === "SOFTWARE_SUPPORT" ? "INC" : "REQ") + "-" + value,
          correlation_id: text(c.headers.correlationId) || uid(),
          sla_target: new Date(Date.now() + 24 * 3600000).toISOString(),
          ...b,
        });
        await this.activity(c, t.id, "Ticket created");
        await this.audit(c, "Ticket created", "ticket", t.id);
        return { ...t, capabilities: this.capabilities(c, t) };
      }
      case "patchTicket": {
        const t = await ticket();
        this.precondition(c, t);
        if (b.assignee_team_id !== undefined) {
          if (c.role !== "ADMIN")
            fail(
              "ASSIGNMENT_FORBIDDEN",
              "Only an administrator may change assignment",
              403,
            );
          if (b.assignee_team_id) await resource("teams", b.assignee_team_id);
        }
        if (
          (await db.find("instances", { ticket_id: t.id })).length ||
          ["RESOLVED", "REJECTED", "CLOSED"].includes(text(t.status))
        )
          fail("TICKET_CLOSED", "Closed intake cannot change");
        const changed = (
          await db.update(
            "tickets",
            { id: t.id, version: t.version },
            {
              ...b,
              version: Number(t.version) + 1,
              updated_at: new Date().toISOString(),
            },
          )
        )[0];
        await this.activity(c, t.id, "Ticket intake updated");
        await this.audit(c, "Ticket updated", "ticket", t.id);
        return changed;
      }
      case "clarifyTicket": {
        const t = await ticket();
        if (t.requester_id !== actor.userId)
          fail(
            "TICKET_WRITE_FORBIDDEN",
            "Only the requester may submit ticket clarification",
            403,
          );
        this.precondition(c, t);
        if (t.status !== "NEED_INFO")
          fail(
            "CLARIFICATION_NOT_REQUESTED",
            "This ticket is not waiting for requester information",
          );
        const clarification = text(b.message).trim();
        const description =
          text(t.description).trim() +
          "\n\nRequester clarification:\n" +
          clarification;
        if (description.length > 10000)
          fail(
            "TICKET_DESCRIPTION_TOO_LONG",
            "Clarification would exceed the ticket description limit",
            422,
          );
        const instances = await db.find("instances", { ticket_id: t.id });
        if (instances.length !== 1)
          fail(
            "WORKFLOW_NOT_RESUMABLE",
            "A single active workflow is required",
          );
        const instance = instances[0]!;
        if (instance.status !== "WAITING_REVIEW" || !instance.current_step_id)
          fail(
            "WORKFLOW_NOT_RESUMABLE",
            "The workflow is not waiting for clarification",
          );
        const step = await this.one(db, "steps", {
          id: instance.current_step_id,
          instance_id: instance.id,
        });
        const attempt = await this.one(db, "attempts", {
          id: instance.current_attempt_id,
          workflow_id: instance.id,
          step_id: step.id,
        });
        if (
          step.current_attempt_id !== attempt.id ||
          attempt.state !== "WAITING_REVIEW"
        )
          fail(
            "WORKFLOW_NOT_RESUMABLE",
            "The current workflow attempt is stale",
          );
        const pendingReview = (
          await db.find("reviews", {
            attempt_id: attempt.id,
            status: "PENDING",
          })
        )[0];
        if (!pendingReview)
          fail("WORKFLOW_NOT_RESUMABLE", "The current review is unavailable");
        const changed = (
          await db.update(
            "tickets",
            { id: t.id, version: t.version, status: "NEED_INFO" },
            {
              description,
              version: Number(t.version) + 1,
              updated_at: new Date().toISOString(),
            },
          )
        )[0];
        if (!changed)
          fail(
            "PRECONDITION_FAILED",
            "Ticket changed. Reload before clarifying",
            412,
          );
        await db.update(
          "reviews",
          { id: pendingReview.id, status: "PENDING" },
          {
            status: "SUPERSEDED",
            version: Number(pendingReview.version ?? 1) + 1,
          },
        );
        const next = await this.queueAttempt(c, instance, step, changed);
        await this.activity(c, t.id, "Clarification submitted", {
          attemptId: next.id,
          characterCount: clarification.length,
        });
        await this.audit(c, "Clarification submitted", "ticket", t.id, {
          attemptId: next.id,
          characterCount: clarification.length,
        });
        return {
          ticket: await this.one(db, "tickets", { id: t.id }),
          attemptId: next.id,
        };
      }
      case "activity": {
        const t = await ticket();
        return this.page(await db.find("activity", { ticket_id: t.id }), q);
      }
      case "evidence": {
        const t = await ticket();
        const ev = await db.insert("evidence", {
          ...this.base(c),
          ticket_id: t.id,
          uploaded_by: actor.userId,
          ...b,
          content_hash: b.excerpt ? contentHash(b.excerpt) : null,
          storage_key: b.excerpt ? null : "local",
          scan_state: b.excerpt ? "VERIFIED" : "PENDING",
        });
        await this.activity(c, t.id, "Evidence attached", {
          evidenceId: ev.id,
        });
        await this.audit(c, "Evidence registered", "evidence", ev.id);
        return {
          ...ev,
          ...(!b.excerpt
            ? {
                upload: {
                  method: "PUT",
                  url:
                    "/api/v1/tickets/" +
                    text(t.id) +
                    "/evidence/" +
                    text(ev.id) +
                    "/content",
                  authorization: "Bearer session required",
                },
              }
            : {}),
        };
      }
      case "evidenceUploadIntent": {
        const t = await ticket();
        const ev = await resource("evidence", p.evidenceId);
        if (ev.ticket_id !== t.id || !ev.storage_key)
          fail("NOT_FOUND", "Upload unavailable", 404);
        return ev;
      }
      case "completeEvidence": {
        const t = await ticket();
        const ev = await resource("evidence", p.evidenceId);
        if (ev.ticket_id !== t.id)
          fail("NOT_FOUND", "Evidence unavailable", 404);
        const inspection = object(c.headers.inspection);
        if (
          inspection.scanState !== "VERIFIED" ||
          inspection.contentHash !== b.content_hash
        )
          fail(
            "UNVERIFIED_OBJECT",
            "Verified content inspection required",
            422,
          );
        const completed = (
          await db.update(
            "evidence",
            { id: ev.id },
            {
              content_hash: inspection.contentHash,
              scan_state: "VERIFIED",
              size_bytes: inspection.sizeBytes,
            },
          )
        )[0];
        await this.audit(c, "Evidence upload verified", "evidence", ev.id);
        return completed;
      }
      case "getEvidence": {
        const t = await ticket();
        const ev = await resource("evidence", p.evidenceId);
        if (ev.ticket_id !== t.id || ev.scan_state !== "VERIFIED")
          fail("NOT_FOUND", "Evidence unavailable", 404);
        return ev;
      }
      case "linkTicket": {
        const t = await ticket(),
          other = await this.ticket(db, actor, text(b.related_ticket_id));
        if (other.project_id !== projectId || other.id === t.id)
          fail(
            "INVALID_LINK",
            "Related ticket must be distinct and in this project",
            422,
          );
        const link = await db.insert("links", {
          ticket_id: t.id,
          related_ticket_id: other.id,
          relation_type: b.relation_type,
        });
        await this.audit(c, "Ticket linked", "ticket", t.id);
        return link;
      }
      case "search": {
        const ts = object(await this.execute("tickets", c));
        const vs = (await scoped("template_versions")).filter(
          (v) => v.status === "PUBLISHED",
        );
        return { tickets: ts.items, templates: rows(this.page(vs, q).items) };
      }
      case "start": {
        const t = await ticket();
        if (terminal(t))
          fail("TICKET_CLOSED", "Cannot start a finished ticket");
        if ((await db.find("instances", { ticket_id: t.id })).length)
          fail("WORKFLOW_EXISTS", "A workflow already exists for this ticket");
        const binding = await this.one(db, "bindings", {
            project_id: projectId,
            ticket_type: t.type,
            active: true,
          }),
          v = await resource("template_versions", binding.template_version_id);
        if (v.status !== "PUBLISHED")
          fail("UNPUBLISHED", "A published template is required");
        const definition = object(v.definition),
          errors = (await definitionReport(definition)).errors;
        if (errors.length) fail("INVALID_DEFINITION", errors.join("; "), 422);
        const instance = await db.insert("instances", {
          id: uid(),
          ticket_id: t.id,
          tenant_id: actor.tenantId,
          project_id: projectId,
          template_version_id: v.id,
          template_version: text(v.id),
          binding_id: binding.id,
          binding_version: String(binding.binding_version),
          current_attempt_id: "",
          status: "RUNNING",
        });
        let cursor = rows(definition.nodes).find((n) => n.kind === "start")?.id;
        let index = 0;
        while (cursor) {
          const n = rows(definition.nodes).find((n) => n.id === cursor)!;
          if (!["start", "end"].includes(text(n.kind))) {
            const node = await this.one(db, "nodes", {
              template_version_id: v.id,
              node_key: n.id,
            });
            await db.insert("steps", {
              ...this.base(c),
              instance_id: instance.id,
              node_id: node.id,
              sequence_index: index++,
            });
          }
          cursor = rows(definition.edges).find((e) => e.from === cursor)?.to;
        }
        const steps = (
          await db.find("steps", { instance_id: instance.id })
        ).sort((a, b) => Number(a.sequence_index) - Number(b.sequence_index));
        if (!steps[0]) fail("EMPTY_WORKFLOW", "Execution step required", 422);
        await this.queueAttempt(c, instance, steps[0], t);
        await this.activity(c, t.id, "Workflow started", {
          instanceId: instance.id,
        });
        await this.audit(c, "Workflow started", "instance", instance.id);
        return this.instanceView(c, await resource("instances", instance.id));
      }
      case "instances": {
        const visible: Row[] = [];
        for (const i of await scoped("instances")) {
          const t = await this.one(db, "tickets", { id: i.ticket_id });
          if (await this.visibleTicket(db, actor, t)) visible.push(i);
        }
        return this.page(visible, q);
      }
      case "instance":
        return this.instanceView(c, await resource("instances", p.instanceId));
      case "history": {
        const i = await resource("instances", p.instanceId);
        await this.ticket(db, actor, text(i.ticket_id));
        return this.page(
          await db.find("activity", { ticket_id: i.ticket_id }),
          q,
        );
      }
      case "attempts": {
        const step = await resource("steps", p.stepId),
          i = await resource("instances", step.instance_id);
        await this.ticket(db, actor, text(i.ticket_id));
        return this.page(
          await Promise.all(
            (await db.find("attempts", { step_id: step.id })).map(async (a) =>
              (await this.attemptEvidenceVisible(c, a))
                ? a
                : {
                    ...a,
                    result: null,
                    input_snapshot: null,
                    evidenceUnavailable: true,
                  },
            ),
          ),
          q,
        );
      }
      case "attemptPlan":
      case "reviseAttemptPlan":
        return this.actionPlan({
          ...c,
          params: { ...p, editPlan: op === "reviseAttemptPlan" },
        });
      case "attempt":
      case "artifact": {
        const a = await resource("attempts", p.attemptId),
          i = await resource("instances", a.workflow_id);
        await this.ticket(db, actor, text(i.ticket_id));
        const visible = await this.attemptEvidenceVisible(c, a);
        if (!visible && op === "artifact")
          fail(
            "SOURCE_UNAVAILABLE",
            "Frozen evidence is no longer authorized",
            404,
          );
        const artifacts = visible
          ? await db.find("artifacts", { attempt_id: a.id })
          : [];
        if (op === "artifact")
          return (
            artifacts.find((a) => a.kind === p.kind) ??
            fail("NOT_FOUND", "Artifact unavailable", 404)
          ).markdown;
        return {
          ...a,
          ...(!visible
            ? { result: null, input_snapshot: null, evidenceUnavailable: true }
            : {}),
          artifacts,
          citations: await this.citationsFor(db, artifacts),
          review:
            (await db.find("reviews", { attempt_id: a.id }))
              .map(reviewSummary)
              .find((r) => r.status === "PENDING") ??
            (await db.find("reviews", { attempt_id: a.id }))
              .sort((a, b) =>
                text(b.created_at).localeCompare(text(a.created_at)),
              )
              .map(reviewSummary)[0] ??
            null,
        };
      }
      case "reviews": {
        const rr = await this.visibleReviews(c, await scoped("reviews"));
        return this.page(rr.map(reviewSummary), q);
      }
      case "review": {
        const r = await resource("reviews", p.reviewId);
        const ticket = r.attempt_id
          ? await this.reviewTicket(db, r)
          : undefined;
        const clarificationRequired = ticket?.status === "NEED_INFO";
        return {
          ...r,
          ...(r.attempt_id &&
          !(await this.attemptEvidenceVisible(
            c,
            await resource("attempts", r.attempt_id),
          ))
            ? {
                target_snapshot: {
                  evidenceUnavailable: true,
                  notice:
                    "Evidence access changed. Request a fresh attempt; approval is blocked.",
                },
              }
            : {}),
          checklist: await this.one(db, "checklists", {
            id: r.checklist_version_id,
          }),
          capabilities: {
            canApprove:
              !clarificationRequired &&
              (await canDecideReview(db, actor, r)) &&
              (!r.attempt_id ||
                (await this.attemptEvidenceVisible(
                  c,
                  await resource("attempts", r.attempt_id),
                ))),
            canReview:
              r.status === "PENDING" &&
              !clarificationRequired &&
              (await canDecideReview(db, actor, r)),
            requiresRequesterClarification: !!clarificationRequired,
          },
        };
      }
      case "decision":
        return this.decide(c, await resource("reviews", p.reviewId));
      case "retry": {
        const a = await resource("attempts", p.attemptId),
          i = await resource("instances", a.workflow_id),
          step = await resource("steps", a.step_id),
          t = await this.ticket(db, actor, text(i.ticket_id));
        if (
          a.state !== "FAILED" ||
          step.current_attempt_id !== a.id ||
          i.current_step_id !== step.id
        )
          fail("RETRY_FORBIDDEN", "Only the current failed attempt can retry");
        return this.queueAttempt(c, i, step, t, text(b.reason));
      }
      case "createTemplate": {
        const template = await db.insert("templates", {
          ...this.base(c),
          name: b.name,
          category: b.category,
          owner_id: actor.userId,
        });
        const definition = {
          nodes: [
            { id: "start", name: "START", kind: "start", config: {} },
            {
              id: "review",
              name: "HUMAN REVIEW",
              kind: "human",
              config: { operation: "human-review" },
            },
            { id: "end", name: "END", kind: "end", config: {} },
          ],
          edges: [
            { from: "start", to: "review" },
            { from: "review", to: "end" },
          ],
        };
        const v = await db.insert("template_versions", {
          id: uid(),
          tenant_id: actor.tenantId,
          project_id: projectId,
          owner_id: actor.userId,
          template_id: template.id,
          name: b.name,
          version: "0.1",
          status: "DRAFT",
          definition,
          definition_hash: digest(definition),
        });
        await this.graphRows(c, v, definition);
        await this.audit(c, "Template created", "template", template.id);
        return v;
      }
      case "templateVersions":
        return this.page(
          await db.find("template_versions", { template_id: p.templateId }),
          q,
        );
      case "templateVersion":
      case "templateBpmn":
      case "validateBpmn":
      case "exportTemplate": {
        const v = await resource("template_versions", p.versionId);
        if (op === "validateBpmn") {
          return definitionReport({ bpmnXml: text(b.xml) }, false);
        }
        if (op === "templateBpmn")
          return {
            xml:
              text(object(v.definition).bpmnXml) ||
              (await legacyBpmn(object(v.definition), text(v.name))),
            revision: v.revision,
            profile: BPMN_EXECUTION_PROFILE,
            status: v.status,
            capabilities: {
              canEditDraft: v.status === "DRAFT",
            },
          };
        return {
          ...v,
          nodes: await db.find("nodes", { template_version_id: v.id }),
          edges: await db.find("edges", { template_version_id: v.id }),
          capabilities: {
            canEditDraft: v.status === "DRAFT",
          },
        };
      }
      case "cloneTemplate": {
        const source = await resource("template_versions", p.versionId);
        const v = await db.insert("template_versions", {
          id: uid(),
          tenant_id: actor.tenantId,
          project_id: projectId,
          owner_id: actor.userId,
          template_id: source.template_id,
          name: b.name ?? source.name,
          version: b.version,
          status: "DRAFT",
          definition: source.definition,
          definition_hash: digest(source.definition),
          review_policy: source.review_policy,
        });
        await this.graphRows(c, v, object(v.definition));
        await this.audit(c, "Template cloned", "template_version", v.id, {
          sourceVersionId: source.id,
        });
        return v;
      }
      case "saveDefinition":
      case "saveBpmn": {
        const v = await resource("template_versions", p.versionId);
        this.precondition(c, { version: v.revision });
        if (v.status !== "DRAFT")
          fail(
            "IMMUTABLE_DEFINITION",
            "Clone published or pending templates before editing",
          );
        if (op === "saveDefinition" && text(object(v.definition).bpmnXml))
          fail(
            "BPMN_EDITOR_REQUIRED",
            "This version uses BPMN XML. Save it through the BPMN editor to preserve its model and layout.",
            422,
          );
        const definition =
          op === "saveBpmn"
            ? (await compileBpmn(text(b.xml))).definition
            : {
                nodes: b.nodes,
                edges: b.edges,
                reviewPolicy: b.review_policy ?? {},
              };
        await db.remove("edges", { template_version_id: v.id });
        await db.remove("nodes", { template_version_id: v.id });
        await this.graphRows(c, v, definition);
        const updated = (
          await db.update(
            "template_versions",
            { id: v.id },
            {
              definition,
              definition_hash: digest(definition),
              revision: Number(v.revision) + 1,
              updated_at: new Date().toISOString(),
            },
          )
        )[0]!;
        await this.audit(
          c,
          "Draft definition updated",
          "template_version",
          v.id,
        );
        return updated;
      }
      case "validateTemplate": {
        const v = await resource("template_versions", p.versionId);
        return definitionReport(object(v.definition));
      }
      case "reviewTemplate": {
        const v = await resource("template_versions", p.versionId);
        if (v.status !== "DRAFT")
          fail("INVALID_TEMPLATE_STATE", "Only a draft may be submitted");
        const errors = (await definitionReport(object(v.definition))).errors;
        if (errors.length) fail("INVALID_DEFINITION", errors.join("; "), 422);
        const review = await this.request(
          c,
          "template_version_id",
          v,
          object(v.definition),
          text(v.owner_id),
        );
        await db.update(
          "template_versions",
          { id: v.id },
          { status: "REVIEW_REQUESTED", definition_hash: review.target_hash },
        );
        return review;
      }
      case "bindings":
        return this.page(await scoped("bindings"), q);
      case "createBinding": {
        const v = await resource("template_versions", b.template_version_id);
        if (v.status !== "PUBLISHED")
          fail("UNPUBLISHED", "Binding requires a published version");
        const existing = await db.find("bindings", {
          project_id: projectId,
          ticket_type: b.ticket_type,
        });
        for (const row of existing.filter((r) => r.active))
          await db.update("bindings", { id: row.id }, { active: false });
        const binding = await db.insert("bindings", {
          ...this.base(c),
          template_version_id: v.id,
          ticket_type: b.ticket_type,
          binding_version:
            Math.max(0, ...existing.map((r) => Number(r.binding_version))) + 1,
          policy: b.policy ?? {},
        });
        await this.audit(c, "Binding changed", "binding", binding.id);
        return binding;
      }
      case "knowledgeSearch":
        return this.searchKnowledge(c, b);
      case "knowledgeAnswer": {
        if (!this.capabilitiesConfig.answerEnabled)
          fail(
            "AI_ANSWER_NOT_CONFIGURED",
            "Configure an AI_ANSWER_URL provider to generate grounded answers",
            503,
          );
        const evidence = await this.searchKnowledge(c, b);
        if (!rows(evidence.items).length)
          fail(
            "NO_APPROVED_EVIDENCE",
            "No approved evidence matches this request",
            422,
          );
        return this.job(c, "KNOWLEDGE_ANSWER", {
          query: b.query,
          mode: b.mode ?? "Keyword",
        });
      }
      case "graph":
        return fail(
          "CAPABILITY_UNAVAILABLE",
          "Graph retrieval is not enabled",
          503,
        );
      case "documentVersion": {
        const doc = await resource("documents", p.documentId),
          v = await resource("document_versions", p.versionId);
        if (v.document_id !== doc.id)
          fail("NOT_FOUND", "Document unavailable", 404);
        await this.publishedSource(c, v.source_version_id);
        return {
          document: doc,
          version: v,
          chunks: await db.find("chunks", { document_version_id: v.id }),
        };
      }
      case "sources":
        return this.page(await scoped("sources"), q);
      case "createSource": {
        if (b.connector_id) await resource("connectors", b.connector_id);
        const source = await db.insert("sources", {
          ...this.base(c),
          ...b,
          owner_id: actor.userId,
          source_version: "unpublished",
          status: "REVOKED",
          checksum: "0".repeat(64),
        });
        await this.audit(c, "Source registered", "source", source.id);
        return source;
      }
      case "source": {
        const s = await resource("sources", p.sourceId);
        return {
          ...s,
          versions: await db.find("source_versions", { source_id: s.id }),
        };
      }
      case "sourceVersion": {
        const source = await resource("sources", p.sourceId);
        const v = await db.insert("source_versions", {
          ...this.base(c),
          source_id: source.id,
          ...b,
          scope_hash: digest({
            manifest: b.manifest,
            classification: b.classification,
            projectId,
          }),
        });
        await this.audit(c, "Source version created", "source_version", v.id);
        return v;
      }
      case "ingest": {
        const v = await resource("source_versions", p.versionId);
        if (v.status !== "DRAFT" || !v.processing_authorized)
          fail("INVALID_SOURCE", "Authorized draft required");
        const job = await this.job(c, "INGEST_SOURCE", {
          sourceVersionId: v.id,
        });
        await db.insert("ingestion_jobs", {
          id: uid(),
          job_id: job.id,
          source_version_id: v.id,
        });
        await db.update(
          "source_versions",
          { id: v.id },
          { status: "INGESTING" },
        );
        await this.audit(c, "Ingestion queued", "source_version", v.id);
        return job;
      }
      case "job": {
        const job = await resource("jobs", p.jobId);
        if (
          job.expires_at &&
          new Date(text(job.expires_at)).getTime() < Date.now()
        )
          fail(
            "RESULT_EXPIRED",
            "This result has expired; generate a new job",
            410,
          );
        return job;
      }
      case "reviewSource": {
        const v = await resource("source_versions", p.versionId);
        if (v.status !== "PENDING_REVIEW" || !v.processing_authorized)
          fail(
            "INGESTION_INCOMPLETE",
            "Completed authorized ingestion required",
          );
        const s = await resource("sources", v.source_id);
        return this.request(
          c,
          "source_version_id",
          v,
          {
            scopeHash: v.scope_hash,
            manifest: v.manifest,
            classification: v.classification,
          },
          text(s.owner_id),
        );
      }
      case "revokeSource": {
        const v = await resource("source_versions", p.versionId);
        await db.update("source_versions", { id: v.id }, { status: "REVOKED" });
        const docs = await db.find("document_versions", {
          source_version_id: v.id,
        });
        const chunks: Row[] = [];
        for (const d of docs)
          chunks.push(
            ...(await db.find("chunks", { document_version_id: d.id })),
          );
        const affected = new Set<string>();
        for (const ch of chunks)
          for (const citation of await db.find("citations", {
            chunk_id: ch.id,
          }))
            affected.add(text(citation.artifact_id));
        for (const id of affected) {
          const artifact = await this.one(db, "artifacts", { id });
          for (const review of await db.find("reviews", {
            attempt_id: artifact.attempt_id,
            status: "PENDING",
          }))
            await db.update(
              "reviews",
              { id: review.id },
              { status: "SUPERSEDED", version: Number(review.version) + 1 },
            );
        }
        await this.audit(c, "Source version revoked", "source_version", v.id, {
          reason: b.reason,
        });
        return { status: "REVOKED" };
      }
      case "drafts": {
        const visible: Row[] = [];
        for (const d of await scoped("drafts")) {
          const t = await this.one(db, "tickets", { id: d.ticket_id });
          if (await this.visibleTicket(db, actor, t)) visible.push(d);
        }
        return this.page(visible, q);
      }
      case "createDraft": {
        const t = await ticket(),
          connector = await resource("connectors", b.connector_id);
        if (connector.provider !== "JIRA")
          fail("INVALID_CONNECTOR", "Jira connector required", 422);
        for (const id of b.artifact_ids as string[]) {
          const art = await resource("artifacts", id),
            a = await resource("attempts", art.attempt_id),
            i = await resource("instances", a.workflow_id);
          if (i.ticket_id !== t.id || a.state !== "APPROVED")
            fail(
              "UNVERIFIED_ARTIFACT",
              "Only approved artifacts from this ticket may seed Jira",
            );
        }
        const d = await db.insert("drafts", {
          ...this.base(c),
          ticket_id: t.id,
          connector_id: connector.id,
        });
        const rev = await this.revision(
          c,
          d,
          connector,
          b,
          b.artifact_ids as string[],
        );
        await this.audit(c, "Jira draft created", "draft", d.id);
        return { ...d, current_revision: rev };
      }
      case "draft": {
        const d = await resource("drafts", p.draftId);
        await this.ticket(db, actor, text(d.ticket_id));
        const revisions = await db.find("revisions", { draft_id: d.id });
        return {
          ...d,
          revisions,
          actions: (
            await Promise.all(
              revisions.map((revision) =>
                db.find("actions", { draft_revision_id: revision.id }),
              ),
            )
          ).flat(),
          review_requests: (
            await Promise.all(
              revisions.map((revision) =>
                db.find("reviews", { jira_draft_revision_id: revision.id }),
              ),
            )
          ).flat(),
        };
      }
      case "reviseDraft": {
        const d = await resource("drafts", p.draftId);
        this.precondition(c, d);
        if (["EXECUTING", "EXECUTED"].includes(text(d.status)))
          fail("FROZEN_DRAFT", "Executed draft cannot change");
        const current = await resource("revisions", d.current_revision_id);
        for (const r of await db.find("reviews", {
          jira_draft_revision_id: current.id,
          status: "PENDING",
        }))
          await db.update(
            "reviews",
            { id: r.id },
            { status: "SUPERSEDED", version: Number(r.version) + 1 },
          );
        const rev = await this.revision(
          c,
          d,
          await resource("connectors", d.connector_id),
          b,
          current.artifact_ids as string[],
        );
        await this.audit(c, "Jira payload revised", "draft", d.id);
        return rev;
      }
      case "reviewDraft": {
        const revision = await resource("revisions", p.revisionId),
          d = await resource("drafts", revision.draft_id);
        if (d.current_revision_id !== revision.id || d.status !== "DRAFT")
          fail(
            "STALE_DRAFT",
            "Only the current draft revision can be reviewed",
          );
        const r = await this.request(
          c,
          "jira_draft_revision_id",
          revision,
          object(revision.exact_payload),
          text(revision.author_id),
        );
        await db.update("drafts", { id: d.id }, { status: "WAITING_APPROVAL" });
        return r;
      }
      case "action":
        return resource("actions", p.actionId);
      case "reconcile":
        return fail(
          "PROVIDER_NOT_CONFIGURED",
          "Remote reconciliation requires a configured live Jira adapter; execution remains gated",
          503,
        );
      case "audit":
        return this.page(await scoped("audit"), q);
      case "auditExport":
        return this.job(c, "AUDIT_EXPORT", {});
      case "memberships":
        return this.page(
          (await db.find("memberships", { project_id: projectId })).map(
            (m) => ({ ...m, id: m.user_id }),
          ),
          q,
        );
      case "membership": {
        const user = await this.one(db, "users", {
          id: p.userId,
          tenant_id: actor.tenantId,
        });
        if (user.id === actor.userId && b.status !== "ACTIVE")
          fail("SELF_DISABLE", "Keep your own project membership active");
        const m = (
          await db.find("memberships", {
            project_id: projectId,
            user_id: p.userId,
          })
        )[0];
        if (m) {
          this.precondition(c, { version: m.version ?? 1 });
          await db.update(
            "memberships",
            { project_id: projectId, user_id: p.userId },
            { ...b, version: Number(m.version) + 1 },
          );
        } else
          await db.insert("memberships", {
            project_id: projectId,
            user_id: p.userId,
            ...b,
          });
        await this.audit(c, "Membership changed", "user", p.userId, {
          role: b.role,
          status: b.status,
        });
        return { ...b, user_id: p.userId, project_id: projectId };
      }
      case "createTeam": {
        const team = await db.insert("teams", {
          ...this.base(c),
          name: b.name,
        });
        await this.audit(c, "Team created", "team", team.id);
        return team;
      }
      case "teamMember":
      case "removeTeamMember": {
        await resource("teams", p.teamId);
        await this.one(db, "memberships", {
          project_id: projectId,
          user_id: p.userId,
          status: "ACTIVE",
        });
        if (op === "teamMember") {
          if (
            !(
              await db.find("team_members", {
                team_id: p.teamId,
                user_id: p.userId,
              })
            ).length
          )
            await db.insert("team_members", {
              team_id: p.teamId,
              user_id: p.userId,
            });
        } else
          await db.remove("team_members", {
            team_id: p.teamId,
            user_id: p.userId,
          });
        await this.audit(c, "Team membership changed", "team", p.teamId, {
          userId: p.userId,
        });
        return { ok: true };
      }
      case "project": {
        this.precondition(c, c.project);
        const changed = (
          await db.update(
            "projects",
            { id: projectId },
            { ...b, version: Number(c.project.version) + 1 },
          )
        )[0];
        await this.audit(c, "Project updated", "project", projectId);
        return changed;
      }
      case "connectors":
        return this.page(
          (await scoped("connectors")).map(({ secret_reference, ...rest }) => ({
            ...rest,
            credentialConfigured: !!secret_reference,
          })),
          q,
        );
      case "createConnector": {
        const connector = await db.insert("connectors", {
          ...this.base(c),
          ...b,
          mode: "SIMULATED",
          status: "SIMULATED",
        });
        await this.audit(c, "Connector registered", "connector", connector.id);
        const { secret_reference, ...result } = connector;
        return { ...result, credentialConfigured: !!secret_reference };
      }
      case "testConnector": {
        await resource("connectors", p.connectorId);
        return {
          connected: false,
          executionMode: "SIMULATED",
          reason: "No live provider is configured",
        };
      }
      default:
        return fail("UNIMPLEMENTED_OPERATION", "Unknown operation", 404);
    }
  }
  private capabilities(c: Context, ticket?: Row): Row {
    const canEdit =
      (!ticket || !terminal(ticket)) &&
      (c.role !== "APPROVER" || ticket?.requester_id === c.actor.userId);
    return {
      canReview: ["APPROVER", "ADMIN"].includes(c.role),
      canStartWorkflow: canEdit,
      canEditDraft: canEdit,
      canClarify:
        ticket?.status === "NEED_INFO" &&
        ticket.requester_id === c.actor.userId,
      canPrepareRequestAction:
        canEdit &&
        !!ticket &&
        ["APPLICATION_ACCESS", "DEVICE_PROVISIONING"].includes(
          text(ticket.type),
        ),
      canAuthorizeExternalAction: ["APPROVER", "ADMIN"].includes(c.role),
    };
  }
  private async graphRows(c: Context, v: Row, definition: Row): Promise<void> {
    for (const node of rows(definition.nodes))
      await c.db.insert("nodes", {
        id: uid(),
        template_version_id: v.id,
        node_key: node.id,
        name: node.name,
        kind: node.kind,
        config: node.config ?? {},
        position: node.position ?? {},
      });
    for (const edge of rows(definition.edges)) {
      const from = await this.one(c.db, "nodes", {
          template_version_id: v.id,
          node_key: edge.from,
        }),
        to = await this.one(c.db, "nodes", {
          template_version_id: v.id,
          node_key: edge.to,
        });
      await c.db.insert("edges", {
        id: uid(),
        template_version_id: v.id,
        from_node_id: from.id,
        to_node_id: to.id,
      });
    }
  }
  private async attemptEvidenceVisible(
    c: Context,
    attempt: Row,
  ): Promise<boolean> {
    const refs = rows(object(attempt.input_snapshot).knowledge);
    const available = (
      await c.db.find("retrievable", {
        tenant_id: c.actor.tenantId,
        project_id: c.projectId,
      })
    ).filter((ch) => {
      const v = object(ch.visibility_scope);
      return visibleToUser(v, c.actor.userId, c.role);
    });
    if (
      refs.some(
        (ref) =>
          !available.some(
            (live) =>
              live.id === ref.id && live.chunk_sha256 === ref.chunk_sha256,
          ),
      )
    )
      return false;
    for (const candidate of rows(
      object(object(attempt.result).analysis).relatedTickets,
    )) {
      const related = (
        await c.db.find("tickets", {
          id: candidate.ticket_id,
          tenant_id: c.actor.tenantId,
          project_id: c.projectId,
        })
      )[0];
      if (!related || !(await this.visibleTicket(c.db, c.actor, related)))
        return false;
    }
    return true;
  }
  private async instanceView(c: Context, i: Row): Promise<Row> {
    const t = await this.ticket(c.db, c.actor, text(i.ticket_id));
    const steps = await c.db.find("steps", { instance_id: i.id });
    const populated: Row[] = [];
    for (const step of steps)
      populated.push({
        ...step,
        node: await this.one(c.db, "nodes", { id: step.node_id }),
        attempts: await Promise.all(
          (await c.db.find("attempts", { step_id: step.id })).map(
            async (attempt) =>
              (await this.attemptEvidenceVisible(c, attempt))
                ? attempt
                : {
                    ...attempt,
                    result: null,
                    input_snapshot: null,
                    evidenceUnavailable: true,
                  },
          ),
        ),
      });
    const template = (
      await c.db.find("template_versions", { id: i.template_version_id })
    )[0];
    return {
      ...i,
      ticket_key: t.ticket_key,
      ticket_title: t.title,
      template_name: template?.name,
      template_label: template
        ? `${text(template.name)} · v${text(template.version)}`
        : "Published workflow",
      steps: populated.sort(
        (a, b) => Number(a.sequence_index) - Number(b.sequence_index),
      ),
      capabilities: this.capabilities(c, t),
    };
  }
  private async queueAttempt(
    c: Context,
    i: Row,
    step: Row,
    t: Row,
    feedback = "",
  ): Promise<Row> {
    const previous = await c.db.find("attempts", { step_id: step.id }),
      node = await this.one(c.db, "nodes", { id: step.node_id });
    const requester = {
      userId: text(t.requester_id),
      tenantId: c.actor.tenantId,
    };
    const requesterScope = await this.scope(c.db, requester, c.projectId);
    const evidenceContext = {
      ...c,
      actor: requester,
      role: requesterScope.role,
    };
    const input = {
      ticket: t,
      evidence: await c.db.find("evidence", {
        ticket_id: t.id,
        scan_state: "VERIFIED",
      }),
      knowledge: (
        await this.searchKnowledge(evidenceContext, {
          query: text(t.title) + " " + text(t.description),
          mode: "Keyword",
          limit: 20,
        })
      ).items,
      node: {
        id: node.id,
        name: node.name,
        kind: node.kind,
        config: node.config,
      },
      templateVersionId: i.template_version_id,
      bindingId: i.binding_id,
      feedback,
      requestedAt: new Date().toISOString(),
      reviewerFeedback: {
        reasonCodes: c.b.reason_codes ?? [],
        requiredChanges: c.b.required_changes ?? [],
      },
    };
    const a = await c.db.insert("attempts", {
      id: uid(),
      workflow_id: i.id,
      step_id: step.id,
      number: Math.max(0, ...previous.map((r) => Number(r.number))) + 1,
      state: text(step.id).startsWith("legacy-step:") ? "WAITING_AI" : "QUEUED",
      feedback,
      input_snapshot: input,
      input_hash: digest(input),
      operation: object(node.config).operation ?? "investigate",
    });
    await c.db.update(
      "steps",
      { id: step.id },
      { state: "RUNNING", current_attempt_id: a.id },
    );
    await c.db.update(
      "instances",
      { id: i.id },
      {
        status: "RUNNING",
        current_step_id: step.id,
        current_attempt_id: a.id,
        version: Number(i.version) + 1,
      },
    );
    await c.db.update(
      "tickets",
      { id: t.id },
      { status: "IN_PROGRESS", version: Number(t.version) + 1 },
    );
    if (text(step.id).startsWith("legacy-step:")) {
      await c.db.update("tickets", { id: t.id }, { status: "TRIAGE" });
      await c.db.insert("outbox", {
        id: uid(),
        envelope: {
          schema_version: "1.0",
          event_type: "ai.triage.requested.v1",
          message_id: uid(),
          correlation_id: t.correlation_id,
          causation_id: a.id,
          occurred_at: new Date().toISOString(),
          producer: "devflow-business-platform",
          tenant_id: t.tenant_id,
          project_id: t.project_id,
          workflow_instance_id: i.id,
          step_id: "incident-triage",
          step_attempt_id: a.id,
          payload: { ticket_id: t.id, contract_version: "ai-triage.v1" },
        },
      });
      return a;
    }
    await this.event(c, "workflow.step.requested.v2", i, {
      instance_id: i.id,
      step_id: step.id,
      attempt_id: a.id,
      input_hash: a.input_hash,
      template_version_id: i.template_version_id,
      binding_id: i.binding_id,
      operation: a.operation,
    });
    return a;
  }
  private async citationsFor(
    db: WorkspaceStore,
    artifacts: Row[],
  ): Promise<Row[]> {
    const citations = [];
    for (const a of artifacts)
      citations.push(...(await db.find("citations", { artifact_id: a.id })));
    return citations;
  }
  private async publishedSource(c: Context, versionId: unknown): Promise<Row> {
    const v = await this.one(c.db, "source_versions", {
      id: versionId,
      tenant_id: c.actor.tenantId,
      project_id: c.projectId,
    });
    const source = await this.one(c.db, "sources", { id: v.source_id });
    if (v.status !== "PUBLISHED" || source.status !== "APPROVED")
      fail("SOURCE_UNAVAILABLE", "Source is no longer published", 409);
    return v;
  }
  private async searchKnowledge(c: Context, b: Row): Promise<Row> {
    if (b.mode && b.mode !== "Keyword")
      fail(
        "CAPABILITY_UNAVAILABLE",
        "Only evaluated keyword retrieval is currently enabled",
        503,
      );
    const chunks = await c.db.find("retrievable", {
      tenant_id: c.actor.tenantId,
      project_id: c.projectId,
    });
    const ranked = chunks
      .filter((ch) => {
        const visibility = object(ch.visibility_scope);
        return visibleToUser(visibility, c.actor.userId, c.role);
      })
      .map((ch) => ({
        ch,
        score: knowledgeScore(text(b.query), text(ch.chunk_text)),
      }))
      .filter((r) => r.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || text(a.ch.id).localeCompare(text(b.ch.id)),
      );
    return {
      mode: "Keyword",
      items: await Promise.all(
        ranked.slice(0, Number(b.limit) || 10).map(async ({ ch, score }) => {
          const chunk = await this.one(c.db, "chunks", { id: ch.id });
          return {
            ...ch,
            score,
            document_version_id: chunk.document_version_id,
          };
        }),
      ),
      answerGenerated: false,
    };
  }
  private async revision(
    c: Context,
    d: Row,
    connector: Row,
    b: Row,
    artifactIds: string[],
  ): Promise<Row> {
    const revisions = await c.db.find("revisions", { draft_id: d.id });
    const payload = {
      projectKey: object(connector.config).jiraProjectKey,
      issueType: b.issue_type,
      title: b.title,
      description: b.description,
    };
    if (!payload.projectKey)
      fail(
        "CONNECTOR_MAPPING_REQUIRED",
        "Configure a Jira project mapping before drafting",
      );
    const rev = await c.db.insert("revisions", {
      id: uid(),
      draft_id: d.id,
      revision: revisions.length + 1,
      exact_payload: payload,
      payload_hash: digest(payload),
      author_id: c.actor.userId,
      artifact_ids: artifactIds,
    });
    await c.db.update(
      "drafts",
      { id: d.id },
      {
        current_revision_id: rev.id,
        status: "DRAFT",
        version: Number(d.version) + 1,
      },
    );
    return rev;
  }
  private originalPlan(attempt: Row): string {
    const steps = rows(
      object(object(object(attempt.result).analysis).report).steps,
    );
    if (!steps.length)
      return "## Action plan\n\nDescribe the proposed remediation, verification steps and rollback criteria.";
    return (
      "## Action plan\n\n" +
      steps
        .map((step, index) =>
          [
            `${index + 1}. ${text(step.description)}`,
            step.expected_result
              ? `   - Verify: ${text(step.expected_result)}`
              : "",
            step.risk_level ? `   - Risk: ${text(step.risk_level)}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        )
        .join("\n\n")
    );
  }
  private async reviewTargetHash(
    c: Context,
    attempt: Row,
    review: Row,
  ): Promise<string> {
    const originalHash =
      review.checklist_version_id === "legacy-quality-v1"
        ? text(attempt.artifact_hash)
        : digest(attempt.result);
    const plan = object(object(review.target_snapshot).plan_revision);
    if (!plan.id) return originalHash;
    const revision = await this.one(c.db, "plan_revisions", {
      id: plan.id,
      tenant_id: c.actor.tenantId,
      project_id: c.projectId,
      attempt_id: attempt.id,
      review_request_id: review.id,
    });
    if (
      digest(revision.markdown) !== revision.content_hash ||
      revision.content_hash !== plan.content_hash ||
      revision.markdown !==
        object(object(review.target_snapshot).documents).plan
    )
      fail("STALE_REVIEW_TARGET", "The reviewed plan revision changed");
    return digest({
      originalHash,
      planRevision: {
        id: revision.id,
        revision: revision.revision,
        contentHash: revision.content_hash,
      },
    });
  }
  private async actionPlan(c: Context): Promise<Row> {
    const { db, actor, projectId, params, b } = c;
    const attempt = await this.one(db, "attempts", { id: params.attemptId });
    const instance = await this.one(db, "instances", {
      id: attempt.workflow_id,
      project_id: projectId,
    });
    await this.ticket(db, actor, text(instance.ticket_id));
    if (!(await this.attemptEvidenceVisible(c, attempt)))
      fail("SOURCE_UNAVAILABLE", "Plan evidence is no longer authorized", 404);
    const step = await this.one(db, "steps", { id: attempt.step_id });
    const revisions = (
      await db.find("plan_revisions", {
        attempt_id: attempt.id,
        tenant_id: actor.tenantId,
        project_id: projectId,
      })
    ).sort((a, b) => Number(b.revision) - Number(a.revision));
    const current = revisions[0];
    const reviews = await db.find("reviews", { attempt_id: attempt.id });
    const pending = reviews.find((review) => review.status === "PENDING");
    const editable =
      ["SUPPORT_ENGINEER", "ADMIN"].includes(c.role) &&
      attempt.state === "WAITING_REVIEW" &&
      step.current_attempt_id === attempt.id &&
      instance.current_step_id === step.id &&
      instance.status === "WAITING_REVIEW" &&
      !!pending;
    if (c.params.editPlan === true) {
      if (!editable)
        fail(
          "PLAN_LOCKED",
          "Only the current plan awaiting review can be edited",
        );
      const version = Number(current?.revision ?? 0);
      this.precondition(c, { version });
      if (Number(b.expected_version) !== version)
        fail(
          "PRECONDITION_FAILED",
          "The plan changed. Reload before saving.",
          412,
        );
      if (current?.markdown === b.markdown)
        fail(
          "NO_PLAN_CHANGES",
          "Update the plan before saving a revision",
          422,
        );
      const revision = {
        id: uid(),
        tenant_id: actor.tenantId,
        project_id: projectId,
        attempt_id: attempt.id,
        revision: version + 1,
        markdown: b.markdown,
        content_hash: digest(b.markdown),
        author_id: actor.userId,
        review_request_id: uid(),
        change_note: b.change_note,
      };
      const snapshot = object(pending!.target_snapshot);
      const originalHash =
        pending!.checklist_version_id === "legacy-quality-v1"
          ? text(attempt.artifact_hash)
          : digest(attempt.result);
      const targetHash = digest({
        originalHash,
        planRevision: {
          id: revision.id,
          revision: revision.revision,
          contentHash: revision.content_hash,
        },
      });
      await db.update(
        "reviews",
        { id: pending!.id, status: "PENDING" },
        {
          status: "SUPERSEDED",
          version: Number(pending!.version) + 1,
          updated_at: new Date().toISOString(),
        },
      );
      await db.insert("reviews", {
        ...this.base(c),
        id: revision.review_request_id,
        attempt_id: attempt.id,
        target_hash: targetHash,
        target_snapshot: {
          ...snapshot,
          documents: { ...object(snapshot.documents), plan: b.markdown },
          plan_revision: {
            id: revision.id,
            revision: revision.revision,
            content_hash: revision.content_hash,
            author_id: actor.userId,
            change_note: b.change_note,
          },
        },
        checklist_version_id: pending!.checklist_version_id,
        status: "PENDING",
        expected_role: "APPROVER",
        expected_user_id: null,
        expected_team_id: null,
        requester_id: actor.userId,
        expires_at: pending!.expires_at ?? null,
      });
      await db.insert("plan_revisions", revision);
      await this.audit(c, "Action plan revised", "plan_revision", revision.id, {
        attemptId: attempt.id,
        revision: revision.revision,
        contentHash: revision.content_hash,
        reviewId: revision.review_request_id,
      });
      await this.activity(c, instance.ticket_id, "Action plan revised", {
        attemptId: attempt.id,
        revision: revision.revision,
      });
      return this.actionPlan({ ...c, params: { ...params, editPlan: false } });
    }
    const author = current
      ? (
          await db.find("users", {
            id: current.author_id,
            tenant_id: actor.tenantId,
          })
        )[0]
      : null;
    return {
      attempt_id: attempt.id,
      version: Number(current?.revision ?? 0),
      markdown: current?.markdown ?? this.originalPlan(attempt),
      origin: current ? "HUMAN_REVISION" : "AI_PROPOSAL",
      editable,
      review_id: pending?.id ?? current?.review_request_id ?? reviews[0]?.id,
      review_status:
        (
          reviews.find((review) => review.id === current?.review_request_id) ??
          pending
        )?.status ?? attempt.state,
      author_name: author?.display_name ?? null,
      revisions: revisions.slice(0, 20).map((revision) => ({
        version: revision.revision,
        markdown: revision.markdown,
        change_note: revision.change_note,
        created_at: revision.created_at,
        review_id: revision.review_request_id,
      })),
    };
  }
  private async decide(c: Context, r: Row): Promise<Row> {
    const { db, b, actor } = c;
    if (!(await canDecideReview(db, actor, r)))
      fail(
        "REVIEW_FORBIDDEN",
        "An independent authorized approver is required",
        403,
      );

    if (
      r.status !== "PENDING" ||
      Number(r.version) !== b.expected_request_version ||
      r.target_hash !== b.expected_target_hash ||
      r.checklist_version_id !== b.checklist_version_id ||
      (r.expires_at && new Date(text(r.expires_at)).getTime() < Date.now())
    )
      fail("STALE_REVIEW_TARGET", "The reviewed revision is no longer current");
    const checklist = await this.one(db, "checklists", {
      id: r.checklist_version_id,
    });
    const criteria = checklist.criteria as string[];
    const checks = object(b.checklist_results);
    if (
      b.decision === "APPROVE" &&
      (Object.keys(checks).length !== criteria.length ||
        !criteria.every((k) => checks[k] === true))
    )
      fail("CHECKLIST_INCOMPLETE", "Complete the pinned checklist", 422);
    if (b.decision !== "APPROVE" && !text(b.feedback).trim())
      fail("FEEDBACK_REQUIRED", "Actionable feedback required", 422);
    const ok = b.decision === "APPROVE",
      status = ok
        ? "APPROVED"
        : b.decision === "REQUEST_REWORK"
          ? "REWORK_REQUESTED"
          : "REJECTED";
    let target: Row;
    if (r.attempt_id) {
      target = await this.one(db, "attempts", { id: r.attempt_id });
      const step = await this.one(db, "steps", { id: target.step_id });
      const i = await this.one(db, "instances", { id: step.instance_id });
      if (
        target.state !== "WAITING_REVIEW" ||
        step.current_attempt_id !== target.id ||
        i.current_step_id !== step.id ||
        i.status !== "WAITING_REVIEW" ||
        (await this.reviewTargetHash(c, target, r)) !== r.target_hash
      )
        fail("STALE_REVIEW_TARGET", "Attempt is no longer current");
      const ticket = await this.one(db, "tickets", { id: i.ticket_id });
      if (ticket.status === "NEED_INFO")
        fail(
          "CLARIFICATION_REQUIRED",
          "The requester must provide the missing information before review",
        );
      if (
        b.decision === "APPROVE" &&
        !(await this.attemptEvidenceVisible(c, target))
      )
        fail(
          "SOURCE_UNAVAILABLE",
          "Source permissions changed; request rework",
          409,
        );
      for (const citation of b.decision === "APPROVE"
        ? await this.citationsFor(
            db,
            await db.find("artifacts", { attempt_id: target.id }),
          )
        : []) {
        const chunk = await this.one(db, "chunks", { id: citation.chunk_id }),
          doc = await this.one(db, "document_versions", {
            id: chunk.document_version_id,
          });
        await this.publishedSource(c, doc.source_version_id);
      }
    } else if (r.template_version_id) {
      target = await this.one(db, "template_versions", {
        id: r.template_version_id,
      });
      if (
        target.status !== "REVIEW_REQUESTED" ||
        digest(target.definition) !== r.target_hash
      )
        fail("STALE_REVIEW_TARGET", "Template changed");
      if (ok) {
        const errors = (await definitionReport(object(target.definition)))
          .errors;
        if (errors.length) fail("INVALID_DEFINITION", errors.join("; "), 422);
      }
    } else if (r.source_version_id) {
      target = await this.one(db, "source_versions", {
        id: r.source_version_id,
      });
      if (
        target.status !== "PENDING_REVIEW" ||
        digest({
          scopeHash: target.scope_hash,
          manifest: target.manifest,
          classification: target.classification,
        }) !== r.target_hash
      )
        fail("STALE_REVIEW_TARGET", "Source changed");
    } else {
      target = await this.one(db, "revisions", {
        id: r.jira_draft_revision_id,
      });
      const draft = await this.one(db, "drafts", { id: target.draft_id });
      if (
        draft.current_revision_id !== target.id ||
        draft.status !== "WAITING_APPROVAL" ||
        digest(target.exact_payload) !== r.target_hash
      )
        fail("STALE_REVIEW_TARGET", "Jira payload changed");
    }
    const decision = await db.insert("decisions", {
      id: uid(),
      review_request_id: r.id,
      actor_id: actor.userId,
      attempt_id: r.attempt_id ?? null,
      decision: b.decision,
      target_hash: r.target_hash,
      payload: {
        ...b,
        ...(r.checklist_version_id === "legacy-quality-v1"
          ? {
              stepAttemptId: r.attempt_id,
              expectedArtifactHash: r.target_hash,
              checklistVersion: 1,
              checklistResults: b.checklist_results,
              decision: b.decision,
              feedback: b.feedback,
            }
          : {}),
        actorId: actor.userId,
        decidedAt: new Date().toISOString(),
      },
    });
    await db.update(
      "reviews",
      { id: r.id, version: r.version },
      { status, version: Number(r.version) + 1 },
    );
    if (r.attempt_id) {
      const step = await this.one(db, "steps", { id: target.step_id }),
        i = await this.one(db, "instances", { id: step.instance_id }),
        t = await this.one(db, "tickets", { id: i.ticket_id });
      await db.update("attempts", { id: target.id }, { state: status });
      if (status === "REWORK_REQUESTED") {
        if (
          object(target.result).analysis &&
          (!Array.isArray(b.reason_codes) ||
            !b.reason_codes.length ||
            text(b.feedback).trim().length < 18)
        )
          fail(
            "REWORK_DETAILS_REQUIRED",
            "Choose a reason and provide actionable feedback",
            422,
          );
        if (Number(target.number) >= 3) {
          await db.update(
            "steps",
            { id: step.id },
            { state: "ESCALATED_TO_HUMAN" },
          );
          await db.update(
            "instances",
            { id: i.id },
            { status: "ESCALATED_TO_HUMAN" },
          );
          await db.update(
            "tickets",
            { id: t.id },
            { status: "NEEDS_HUMAN_REVIEW", version: Number(t.version) + 1 },
          );
        } else await this.queueAttempt(c, i, step, t, text(b.feedback));
      } else if (ok) {
        await db.update("steps", { id: step.id }, { state: "APPROVED" });
        const next = (await db.find("steps", { instance_id: i.id }))
          .filter((s) => Number(s.sequence_index) > Number(step.sequence_index))
          .sort(
            (a, b) => Number(a.sequence_index) - Number(b.sequence_index),
          )[0];
        if (next) await this.queueAttempt(c, i, next, t);
        else {
          await db.update(
            "instances",
            { id: i.id },
            { status: "COMPLETED", version: Number(i.version) + 1 },
          );
          await this.finishTicket(
            c,
            t,
            r.checklist_version_id === "legacy-quality-v1",
          );
        }
      } else {
        await db.update("steps", { id: step.id }, { state: "REJECTED" });
        await db.update("instances", { id: i.id }, { status: "REJECTED" });
        await db.update(
          "tickets",
          { id: t.id },
          { status: "REJECTED", version: Number(t.version) + 1 },
        );
      }
      await this.activity(c, t.id, "Workflow review " + status, {
        reviewId: r.id,
        attemptId: target.id,
      });
    } else if (r.template_version_id)
      await db.update(
        "template_versions",
        { id: target.id },
        {
          status: ok
            ? "PUBLISHED"
            : status === "REWORK_REQUESTED"
              ? "DRAFT"
              : "REJECTED",
        },
      );
    else if (r.source_version_id) {
      await db.update(
        "source_versions",
        { id: target.id },
        {
          status: ok
            ? "PUBLISHED"
            : status === "REWORK_REQUESTED"
              ? "DRAFT"
              : "REJECTED",
        },
      );
      if (ok)
        await db.update(
          "sources",
          { id: target.source_id },
          { status: "APPROVED", source_version: target.source_version },
        );
    } else {
      const draft = await this.one(db, "drafts", { id: target.draft_id });
      await db.update(
        "drafts",
        { id: draft.id },
        { status: ok ? "APPROVED" : "DRAFT" },
      );
      if (ok) {
        const connector = await this.one(db, "connectors", {
          id: draft.connector_id,
        });
        const action = await db.insert("actions", {
          ...this.base(c),
          draft_revision_id: target.id,
          approval_decision_id: decision.id,
          idempotency_key: "jira:" + text(target.id),
          execution_mode: connector.mode,
        });
        await this.event(c, "jira.action.requested.v2", action, {
          action_id: action.id,
        });
      }
    }
    await this.audit(c, "Review " + status, "review", r.id, {
      decisionId: decision.id,
      targetHash: r.target_hash,
    });
    return decision;
  }
  private async answerJob(
    tenantId: string,
    projectId: string,
    job: Row,
    provider?: { answerUrl?: string | undefined; token: string },
  ): Promise<void> {
    const claimed = await this.store.transaction(
      tenantId + ":" + projectId,
      async (db) => {
        const current = await this.one(db, "jobs", { id: job.id });
        if (
          current.state === "SUCCEEDED" ||
          current.state === "FAILED" ||
          (current.state === "RUNNING" &&
            new Date(text(current.lease_until)).getTime() > Date.now())
        )
          return false;
        await db.update(
          "jobs",
          { id: job.id },
          {
            state: "RUNNING",
            lease_until: new Date(Date.now() + 60000).toISOString(),
          },
        );
        return true;
      },
    );
    if (!claimed) return;
    try {
      if (!provider?.answerUrl) throw new Error("AI_ANSWER_NOT_CONFIGURED");
      const actor = { userId: text(job.requested_by), tenantId };
      const membership = await this.scope(this.store, actor, projectId);
      const c: Context = {
        db: this.store,
        actor,
        projectId,
        project: membership.project,
        role: membership.role,
        params: {},
        b: {},
        query: {},
        headers: {},
      };
      const evidence = rows(
        (
          await this.searchKnowledge(c, {
            query: object(job.input).query,
            mode: "Keyword",
            limit: 10,
          })
        ).items,
      );
      if (!evidence.length) throw new Error("NO_APPROVED_EVIDENCE");
      const response = await fetch(provider.answerUrl, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + provider.token,
        },
        body: JSON.stringify({
          contractVersion: "grounded-answer.v1",
          query: object(job.input).query,
          tenantId,
          projectId,
          evidence,
        }),
      });
      if (!response.ok) throw new Error("ANSWER_PROVIDER_FAILED");
      const output = object(await response.json());
      const citations = rows(output.citations);
      if (
        !text(output.answer) ||
        text(output.answer).length > 100000 ||
        !citations.length ||
        citations.some((c) => !evidence.some((e) => e.id === c.chunkId))
      )
        throw new Error("UNGROUNDED_PROVIDER_RESPONSE");
      await this.store.transaction(tenantId + ":" + projectId, async (db) => {
        const current = await this.scope(db, actor, projectId);
        const context = { ...c, db, role: current.role };
        const available = rows(
          (
            await this.searchKnowledge(context, {
              query: object(job.input).query,
              mode: "Keyword",
              limit: 50,
            })
          ).items,
        );
        if (citations.some((c) => !available.some((e) => e.id === c.chunkId)))
          throw new Error("SOURCE_AUTHORIZATION_CHANGED");
        await db.update(
          "jobs",
          { id: job.id },
          {
            state: "SUCCEEDED",
            result: {
              answer: output.answer,
              uncertainty: text(output.uncertainty),
              citations: citations.map((c) =>
                available.find((e) => e.id === c.chunkId),
              ),
            },
            lease_until: null,
            expires_at: new Date(Date.now() + 3600000).toISOString(),
          },
        );
        await this.audit(context, "Grounded answer generated", "job", job.id);
      });
    } catch (error) {
      await this.store.update(
        "jobs",
        { id: job.id },
        {
          state: "FAILED",
          error_code: error instanceof Error ? error.message : "ANSWER_FAILED",
          lease_until: null,
        },
      );
    }
  }

  async aiContext(
    tenantId: string,
    projectId: string,
    attemptId: string,
  ): Promise<Row> {
    const a = await this.one(this.store, "attempts", { id: attemptId });
    const i = await this.one(this.store, "instances", {
      id: a.workflow_id,
      tenant_id: tenantId,
      project_id: projectId,
    });
    const t = await this.one(this.store, "tickets", { id: i.ticket_id });
    const actor = { userId: text(t.requester_id), tenantId };
    const user = await this.one(this.store, "users", {
      id: actor.userId,
      tenant_id: tenantId,
    });
    if (user.status !== "ACTIVE")
      fail("SCOPE_DENIED", "Inactive requester", 403);
    const { role, project } = await this.scope(this.store, actor, projectId);
    await this.ticket(this.store, actor, text(t.id));
    const step = await this.one(this.store, "steps", { id: a.step_id });
    const input = object(a.input_snapshot),
      ticket = object(input.ticket);
    const context: Context = {
      db: this.store,
      actor,
      projectId,
      project,
      role,
      params: {},
      b: {},
      query: {},
      headers: {},
    };
    const search = await this.searchKnowledge(context, {
      query: text(ticket.title) + " " + text(ticket.description),
      mode: "Keyword",
      limit: 20,
    });
    const pinned = new Set(rows(input.knowledge).map((k) => k.id));
    const knowledge = rows(search.items).filter((k) => pinned.has(k.id));
    const evidence: Row[] = [
      {
        evidence_id: "ticket:" + text(t.id),
        source_id: text(t.id),
        source_version: String(ticket.version),
        title: text(ticket.title),
        excerpt: [
          text(ticket.title),
          text(ticket.description),
          ...[
            "service",
            "environment",
            "component",
            "build_version",
            "impact",
          ].map((k) => text(ticket[k])),
        ]
          .join("\n")
          .slice(0, 4000),
        content_hash: digest(ticket),
        classification: "INTERNAL",
        kind: "ticket",
      },
    ];
    const currentEvidence = await this.store.find("evidence", {
      ticket_id: t.id,
      scan_state: "VERIFIED",
    });
    for (const e of rows(input.evidence)
      .filter((e) =>
        currentEvidence.some(
          (live) => live.id === e.id && live.content_hash === e.content_hash,
        ),
      )
      .slice(0, 40)) {
      if (text(e.excerpt))
        evidence.push({
          evidence_id: e.id,
          source_id: t.id,
          source_version: String(ticket.version),
          title: e.title,
          excerpt: text(e.excerpt).slice(0, 4000),
          content_hash: e.content_hash,
          classification: e.classification,
          kind: "attachment",
        });
    }
    for (const k of knowledge) {
      const documentVersion = await this.one(this.store, "document_versions", {
        id: k.document_version_id,
      });
      const sourceVersion = await this.one(this.store, "source_versions", {
        id: documentVersion.source_version_id,
      });
      const document = await this.one(this.store, "documents", {
        id: k.document_id,
      });
      evidence.push({
        evidence_id: k.id,
        source_id: k.source_id,
        source_version: text(sourceVersion.source_version),
        title:
          text(document.title) ||
          text(k.citation_locator) ||
          "Approved knowledge",
        excerpt: text(k.chunk_text).slice(0, 4000),
        content_hash: "sha256:" + text(k.chunk_sha256),
        classification: k.classification,
        kind: "knowledge",
      });
    }
    const related: Row[] = [];
    const words = new Set(
      (text(ticket.title) + " " + text(ticket.service))
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 3),
    );
    for (const candidate of await this.store.find("tickets", {
      tenant_id: tenantId,
      project_id: projectId,
    })) {
      if (
        candidate.id === t.id ||
        !(await this.visibleTicket(this.store, actor, candidate))
      )
        continue;
      const score = [...words].filter((word) =>
        (text(candidate.title) + " " + text(candidate.description))
          .toLowerCase()
          .includes(word),
      ).length;
      if (score)
        related.push({
          ticket_id: candidate.id,
          title: candidate.title,
          version: candidate.version,
          relation: "POSSIBLE_RELATED",
          reason: "Shared authorized symptom terms; no verified duplicate.",
          score,
          review_required: true,
        });
    }
    related.sort((a, b) => Number(b.score) - Number(a.score));
    const previous = (await this.store.find("attempts", { step_id: a.step_id }))
      .filter((p) => Number(p.number) < Number(a.number))
      .sort((a, b) => Number(b.number) - Number(a.number))[0];
    const node = await this.one(this.store, "nodes", { id: step.node_id });
    if (["APPLICATION_ACCESS", "DEVICE_PROVISIONING"].includes(text(t.type))) {
      const excerpt = JSON.stringify(
        await requestStatus(
          this.store,
          tenantId,
          projectId,
          text(t.requester_id),
        ),
      ).slice(0, 4000);
      evidence.push({
        evidence_id: "demo-status:" + text(t.id),
        source_id: "demo-request-catalog",
        source_version: "1",
        title: "Verified demo asset and access status",
        excerpt,
        content_hash: contentHash(excerpt),
        classification: "SYNTHETIC",
        kind: "attachment",
      });
    }
    return {
      execution_allowed:
        !a.result &&
        ["QUEUED", "RUNNING"].includes(text(a.state)) &&
        i.current_step_id === step.id &&
        step.current_attempt_id === a.id,
      tenant_id: tenantId,
      project_id: projectId,
      attempt_id: attemptId,
      input_hash: a.input_hash,
      operation: a.operation,
      correlation_id: t.correlation_id,
      scope_ref: "",
      ticket,
      evidence,
      similar_tickets: related.slice(0, 20),
      policy: {
        version: "engineering-support-v1",
        locale: object(project.settings).locale ?? "en-US",
        max_rework_attempts: 2,
        write_tools: false,
      },
      feedback: text(a.feedback),
      reviewer_feedback: {
        reason_codes: object(input.reviewerFeedback).reasonCodes ?? [],
        required_changes: object(input.reviewerFeedback).requiredChanges ?? [],
      },
      previous_analysis:
        previous && (await this.attemptEvidenceVisible(context, previous))
          ? (object(object(previous.result).analysis).report ?? null)
          : null,
      capabilities: object(node.config).aiCapabilities ?? [
        "summarize",
        "classify",
        "similar",
        "retrieve",
        "hypothesize",
        "plan",
        "render_markdown",
        "rework",
      ],
      deadline_at: new Date(
        (Date.parse(text(input.requestedAt)) || Date.now()) + 300000,
      ).toISOString(),
      attempt_number: a.number,
      template_version_id: i.template_version_id,
      step_id: step.id,
    };
  }
  async aiTool(
    tenantId: string,
    projectId: string,
    attemptId: string,
    name: string,
  ): Promise<Row> {
    const task = await this.aiContext(tenantId, projectId, attemptId);
    if (name === "get_ticket_context")
      return { ticket: task.ticket, evidence: task.evidence };
    if (name === "get_policy") return object(task.policy);
    if (name === "search_similar_tickets")
      return { candidates: task.similar_tickets, no_verified_duplicate: true };
    if (name === "get_asset_or_access_status") {
      const ticket = await this.one(this.store, "tickets", {
        id: object(task.ticket).id,
      });
      return requestStatus(
        this.store,
        tenantId,
        projectId,
        text(ticket.requester_id),
      );
    }
    if (name === "get_service_owner") {
      const ticket = object(task.ticket),
        project = await this.one(this.store, "projects", { id: projectId });
      const teamId = object(object(project.settings).serviceOwners)[
        text(ticket.service)
      ];
      if (!teamId)
        return {
          candidate_team: null,
          verified: false,
          requires_assignment_review: true,
        };
      const team = await this.one(this.store, "teams", {
        id: teamId,
        project_id: projectId,
      });
      return {
        candidate_team: team.name,
        verified: false,
        source: "project-service-owner-catalog-v1",
        requires_assignment_review: true,
      };
    }
    return fail("TOOL_NOT_ALLOWED", "Tool is not allowlisted", 403);
  }
  async failAiAttempt(
    tenantId: string,
    projectId: string,
    attemptId: string,
    inputHash: string,
    code: string,
  ): Promise<Row> {
    return this.store.transaction(tenantId + ":" + projectId, async (db) => {
      const a = await this.one(db, "attempts", { id: attemptId }),
        i = await this.one(db, "instances", {
          id: a.workflow_id,
          tenant_id: tenantId,
          project_id: projectId,
        });
      if (a.input_hash !== inputHash)
        fail("INPUT_HASH_MISMATCH", "Input hash changed");
      if (
        a.result ||
        i.current_attempt_id !== a.id ||
        (a.state === "FAILED" && a.error_code === code)
      )
        return { ignored: true };
      await db.update(
        "attempts",
        { id: a.id },
        { state: "FAILED", result: null, error_code: code },
      );
      await db.update("steps", { id: a.step_id }, { state: "FAILED" });
      await db.update("instances", { id: i.id }, { status: "FAILED" });
      const ticket = await this.one(db, "tickets", { id: i.ticket_id });
      await db.update(
        "tickets",
        { id: ticket.id },
        { status: "NEEDS_HUMAN_REVIEW", version: Number(ticket.version) + 1 },
      );
      const actor = { userId: "ai-service", tenantId };
      await this.audit(
        {
          db,
          actor,
          projectId,
          project: {},
          role: "USER",
          params: {},
          b: {},
          query: {},
          headers: {},
        },
        code,
        "attempt",
        a.id,
      );
      return { accepted: true };
    });
  }
  async stepContext(
    tenantId: string,
    projectId: string,
    attemptId: string,
  ): Promise<Row> {
    const a = await this.one(this.store, "attempts", { id: attemptId });
    const i = await this.one(this.store, "instances", {
      id: a.workflow_id,
      tenant_id: tenantId,
      project_id: projectId,
    });
    const step = await this.one(this.store, "steps", { id: a.step_id });
    if (
      i.current_step_id !== step.id ||
      step.current_attempt_id !== a.id ||
      !["QUEUED", "RUNNING"].includes(text(a.state))
    )
      fail("STALE_ATTEMPT", "Attempt context is no longer current");
    return {
      attemptId: a.id,
      inputHash: a.input_hash,
      input: a.input_snapshot,
      operation: a.operation,
      instanceId: i.id,
      templateVersionId: i.template_version_id,
      bindingId: i.binding_id,
    };
  }
  async receiveStepResult(
    tenantId: string,
    projectId: string,
    attemptId: string,
    result: Row,
  ): Promise<Row> {
    result = workspaceStepResultSchema.parse(result);
    return this.store.transaction(tenantId + ":" + projectId, async (db) => {
      const a = await this.one(db, "attempts", { id: attemptId }),
        i = await this.one(db, "instances", {
          id: a.workflow_id,
          tenant_id: tenantId,
          project_id: projectId,
        }),
        step = await this.one(db, "steps", { id: a.step_id }),
        t = await this.one(db, "tickets", { id: i.ticket_id });
      if (a.result) {
        if (digest(a.result) === digest(result))
          return { accepted: true, duplicate: true };
        fail("RESULT_CONFLICT", "An immutable result exists");
      }
      if (
        i.current_step_id !== step.id ||
        step.current_attempt_id !== a.id ||
        !["QUEUED", "RUNNING"].includes(text(a.state)) ||
        a.input_hash !== result.inputHash ||
        a.operation !== result.operation
      )
        fail("STALE_ATTEMPT", "Result context is stale");
      const documents = object(result.documents);
      if (result.analysis) {
        const analysis = object(result.analysis),
          manifest = object(analysis.manifest),
          files = object(manifest.files);
        if (
          manifest.attemptId !== attemptId ||
          manifest.inputHash !== a.input_hash
        )
          fail(
            "ARTIFACT_MANIFEST_MISMATCH",
            "Manifest is not bound to this attempt",
          );
        for (const [kind, name] of [
          ["input", "Input.md"],
          ["output", "Output.md"],
          ["review", "Review-Package.md"],
        ]) {
          if (
            object(files[name!]).contentHash !== contentHash(documents[kind!])
          )
            fail(
              "ARTIFACT_HASH_MISMATCH",
              "Persisted artifact hashes must match the review documents",
            );
        }
        if (
          analysis.businessDecision !== null ||
          object(analysis.report).business_decision !== null ||
          object(analysis.report).requires_human_review !== true
        )
          fail(
            "INVALID_AI_AUTHORITY",
            "AI results cannot make business decisions",
          );
      }
      for (const kind of ["input", "output", "review"])
        if (!text(documents[kind]))
          fail(
            "INCOMPLETE_ARTIFACTS",
            "Three Markdown artifacts required",
            422,
          );
      const c: Context = {
        db,
        actor: { userId: "v12-worker", tenantId },
        projectId,
        project: await this.one(db, "projects", { id: projectId }),
        role: "USER",
        params: {},
        b: {},
        query: {},
        headers: { correlationId: t.correlation_id, idempotencyKey: attemptId },
      };
      if (result.analysis) {
        const requester = { userId: text(t.requester_id), tenantId };
        const user = await this.one(db, "users", {
          id: requester.userId,
          tenant_id: tenantId,
        });
        const requesterScope = await this.scope(db, requester, projectId);
        if (
          user.status !== "ACTIVE" ||
          !(await this.attemptEvidenceVisible(
            { ...c, actor: requester, role: requesterScope.role },
            { ...a, result },
          ))
        )
          fail(
            "SOURCE_UNAVAILABLE",
            "Evidence authorization changed before result acceptance",
          );
      }
      for (const kind of ["input", "output", "review"]) {
        const artifact = await db.insert("artifacts", {
          id: uid(),
          attempt_id: a.id,
          kind,
          content_hash:
            "sha256:" +
            createHash("sha256").update(text(documents[kind])).digest("hex"),
          markdown: documents[kind],
        });
        if (kind === "output")
          for (const citation of rows(result.citations)) {
            if (
              !rows(object(a.input_snapshot).knowledge).some(
                (k) => k.id === citation.chunkId,
              )
            )
              fail(
                "CITATION_NOT_IN_INPUT",
                "Citations must reference the pinned input knowledge",
                422,
              );
            const chunk = await this.one(db, "chunks", {
                id: citation.chunkId,
              }),
              version = await this.one(db, "document_versions", {
                id: chunk.document_version_id,
              });
            await this.publishedSource(c, version.source_version_id);
            const doc = await this.one(db, "documents", {
              id: version.document_id,
            });
            if (doc.tenant_id !== tenantId || doc.project_id !== projectId)
              fail("CITATION_SCOPE", "Citation scope mismatch", 422);
            await db.insert("citations", {
              id: uid(),
              artifact_id: artifact.id,
              chunk_id: chunk.id,
              citation_locator: chunk.citation_locator,
              excerpt_hash: contentHash(chunk.chunk_text),
              excerpt_snapshot: chunk.chunk_text,
            });
          }
      }
      // Model-reported investigation gaps (DNS, logs, network checks, etc.) belong
      // in the reviewer plan. Only missing structured intake fields require a
      // requester clarification before independent review can begin.
      const needsInfo = needsRequesterInformation(
        t,
        result.analysis ? object(result.analysis) : undefined,
      );
      const r = await this.request(
        c,
        "attempt_id",
        a,
        result,
        text(t.requester_id),
      );
      await db.update(
        "attempts",
        { id: a.id },
        {
          state: "WAITING_REVIEW",
          result,
          artifact_hash: artifactHash(
            documents as { input: string; output: string; review: string },
          ),
          review_id: r.id,
        },
      );
      await db.update("steps", { id: step.id }, { state: "WAITING_REVIEW" });
      await db.update(
        "instances",
        { id: i.id },
        { status: "WAITING_REVIEW", version: Number(i.version) + 1 },
      );
      await db.update(
        "tickets",
        { id: t.id },
        {
          status: needsInfo ? "NEED_INFO" : "WAITING_REVIEW",
          version: Number(t.version) + 1,
        },
      );
      await this.activity(
        c,
        t.id,
        needsInfo ? "Requester information required" : "Step ready for review",
        {
          attemptId: a.id,
        },
      );
      return { accepted: true, reviewId: r.id };
    });
  }
  async processPending(
    tenantId: string,
    projectId: string,
    mode: "disabled" | "synthetic" | "broker",
    provider?: { url: string; token: string; answerUrl?: string | undefined },
  ): Promise<void> {
    const instances = await this.store.find("instances", {
      tenant_id: tenantId,
      project_id: projectId,
    });
    for (const i of instances.filter((i) => i.status === "RUNNING")) {
      const a = (
        await this.store.find("attempts", { id: i.current_attempt_id })
      )[0];
      if (!a || !["QUEUED", "RUNNING"].includes(text(a.state))) continue;
      if (
        mode === "broker" &&
        ["investigate", "incident-triage"].includes(text(a.operation))
      )
        continue;
      const claimId = uid();
      const claimed = await this.store.transaction(
        tenantId + ":" + projectId,
        async (db) => {
          const current = await this.one(db, "attempts", { id: a.id });
          if (
            !["QUEUED", "RUNNING"].includes(text(current.state)) ||
            (current.lease_until &&
              new Date(text(current.lease_until)).getTime() > Date.now())
          )
            return false;
          await db.update(
            "attempts",
            { id: a.id },
            {
              state: "RUNNING",
              claim_id: claimId,
              lease_until: new Date(Date.now() + 60000).toISOString(),
            },
          );
          return true;
        },
      );
      if (!claimed) continue;
      const operation = text(a.operation);
      let result: Row;
      try {
        const context = await this.stepContext(tenantId, projectId, text(a.id));
        if (
          provider?.url &&
          ["investigate", "incident-triage"].includes(operation)
        ) {
          const response = await fetch(provider.url, {
            method: "POST",
            redirect: "error",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + provider.token,
              "Idempotency-Key": text(a.id),
            },
            body: JSON.stringify({
              contractVersion: "step-execution.v2",
              tenantId,
              projectId,
              ...context,
            }),
            signal: AbortSignal.timeout(30000),
          });
          if (!response.ok) throw Error("AI_PROVIDER_FAILED");
          result = object(await response.json());
        } else {
          if (
            mode !== "synthetic" &&
            ["investigate", "incident-triage"].includes(operation)
          )
            throw Error("AI_PROVIDER_NOT_CONFIGURED");
          const input = object(a.input_snapshot),
            ticket = object(input.ticket),
            node = object(input.node);
          const label =
            mode === "synthetic"
              ? "Synthetic worker demonstration; verify every finding."
              : "Business action draft; no external operation has executed.";
          result = {
            operation,
            contractVersion: "step-result.v2",
            inputHash: a.input_hash,
            executionMode:
              mode === "synthetic" ? "SIMULATED" : "BUSINESS_DRAFT",
            documents: {
              input:
                "# Input — " +
                text(node.name) +
                "\n\n" +
                text(ticket.description) +
                "\n\nExpected: " +
                text(ticket.expected),
              output:
                "# Output — " +
                text(node.name) +
                "\n\n" +
                label +
                "\n\nRequested outcome: " +
                text(ticket.expected) +
                "\n\nThis draft does not establish a root cause or authorize an external action.\n\nReviewer feedback: " +
                text(a.feedback),
              review:
                "# Review package\n\nVerify the request, cited evidence, uncertainty and action safety before approval.",
            },
            citations: [],
          };
        }
        await this.receiveStepResult(tenantId, projectId, text(a.id), result);
      } catch (error) {
        if (
          error instanceof DomainError &&
          ["STALE_ATTEMPT", "RESULT_CONFLICT"].includes(error.code)
        )
          continue;
        await this.store.transaction(tenantId + ":" + projectId, async (db) => {
          const current = await this.one(db, "attempts", { id: a.id });
          if (current.result || current.claim_id !== claimId) return;
          await db.update("attempts", { id: a.id }, { state: "FAILED" });
          await db.update("steps", { id: a.step_id }, { state: "FAILED" });
          await db.update("instances", { id: i.id }, { status: "FAILED" });
          const c: Context = {
            db,
            actor: { userId: "v12-worker", tenantId },
            projectId,
            project: {},
            role: "USER",
            params: {},
            b: {},
            query: {},
            headers: {},
          };
          await this.audit(
            c,
            error instanceof Error ? error.message : "STEP_FAILED",
            "attempt",
            a.id,
          );
        });
      }
    }
    for (const job of (
      await this.store.find("jobs", {
        tenant_id: tenantId,
        project_id: projectId,
      })
    ).filter(
      (j) =>
        j.state === "QUEUED" ||
        (j.kind === "KNOWLEDGE_ANSWER" &&
          j.state === "RUNNING" &&
          new Date(text(j.lease_until)).getTime() < Date.now()),
    )) {
      if (job.kind === "KNOWLEDGE_ANSWER") {
        await this.answerJob(tenantId, projectId, job, provider);
        continue;
      }
      await this.store.transaction(tenantId + ":" + projectId, async (db) => {
        const current = await this.one(db, "jobs", { id: job.id });
        if (current.state !== "QUEUED") return;
        const c: Context = {
          db,
          actor: { userId: "v12-worker", tenantId },
          projectId,
          project: {},
          role: "USER",
          params: {},
          b: {},
          query: {},
          headers: {},
        };
        if (job.kind === "INGEST_SOURCE") {
          const v = await this.one(db, "source_versions", {
              id: object(job.input).sourceVersionId,
            }),
            source = await this.one(db, "sources", { id: v.source_id });
          if (v.status !== "INGESTING") return;
          for (const item of rows(object(v.manifest).documents)) {
            let document = (
              await db.find("documents", {
                source_id: source.id,
                external_key: item.externalKey,
              })
            )[0];
            if (!document)
              document = await db.insert("documents", {
                id: uid(),
                tenant_id: tenantId,
                project_id: projectId,
                source_id: source.id,
                source_version: v.source_version,
                classification: v.classification,
                visibility_scope: { projectId },
                content_sha256: contentHash(item.content).slice(7),
                source_uri: item.sourceUri,
                external_key: item.externalKey,
                title: item.title,
              });
            const version = await db.insert("document_versions", {
              id: uid(),
              document_id: document.id,
              source_version_id: v.id,
              content_hash: contentHash(item.content),
              source_uri: item.sourceUri,
              visibility_scope: { projectId },
            });
            const content = text(item.content);
            for (
              let offset = 0, n = 0;
              offset < content.length;
              offset += 2000, n++
            ) {
              const chunk = content.slice(offset, offset + 2000);
              await db.insert("chunks", {
                id: uid(),
                document_id: document.id,
                document_version_id: version.id,
                chunk_number:
                  Math.max(
                    0,
                    ...(
                      await db.find("chunks", { document_id: document.id })
                    ).map((ch) => Number(ch.chunk_number)),
                  ) + 1,
                chunk_text: chunk,
                citation_locator: "chunk:" + n,
                chunk_sha256: contentHash(chunk).slice(7),
              });
            }
          }
          await db.update(
            "source_versions",
            { id: v.id },
            { status: "PENDING_REVIEW" },
          );
          await db.update(
            "ingestion_jobs",
            { job_id: job.id },
            { state: "SUCCEEDED", attempt_count: 1 },
          );
          await db.update(
            "jobs",
            { id: job.id },
            { state: "SUCCEEDED", result: { sourceVersionId: v.id } },
          );
          await this.audit(
            c,
            "Source ingestion complete",
            "source_version",
            v.id,
          );
        } else if (job.kind === "AUDIT_EXPORT") {
          const records = await db.find("audit", {
            tenant_id: tenantId,
            project_id: projectId,
          });
          const cell = (v: unknown) =>
            '"' +
            (/^[=+@\t\r-]/.test(text(v)) ? "'" : "") +
            text(v).replaceAll('"', '""') +
            '"';
          const csv = [
            "time,actor,action,object",
            ...records.map((r) =>
              [r.created_at, r.actor_id, r.action, r.object_id]
                .map(cell)
                .join(","),
            ),
          ].join("\n");
          await db.update(
            "jobs",
            { id: job.id },
            {
              state: "SUCCEEDED",
              result: { content: csv, mediaType: "text/csv" },
              expires_at: new Date(Date.now() + 3600000).toISOString(),
            },
          );
          await this.audit(c, "Audit export completed", "job", job.id);
        }
      });
    }
    for (const action of (
      await this.store.find("actions", {
        tenant_id: tenantId,
        project_id: projectId,
      })
    ).filter((a) => a.state === "QUEUED"))
      await this.store.transaction(tenantId + ":" + projectId, async (db) => {
        const a = await this.one(db, "actions", { id: action.id });
        if (a.state !== "QUEUED") return;
        const rev = await this.one(db, "revisions", {
            id: a.draft_revision_id,
          }),
          draft = await this.one(db, "drafts", { id: rev.draft_id }),
          decision = await this.one(db, "decisions", {
            id: a.approval_decision_id,
          }),
          review = await this.one(db, "reviews", {
            id: decision.review_request_id,
          });
        const member = (
          await db.find("memberships", {
            project_id: projectId,
            user_id: decision.actor_id,
            status: "ACTIVE",
          })
        )[0];
        if (
          !member ||
          !(await canDecideReview(
            db,
            { userId: text(decision.actor_id), tenantId },
            review,
          )) ||
          draft.current_revision_id !== rev.id ||
          review.target_hash !== digest(rev.exact_payload) ||
          review.status !== "APPROVED"
        ) {
          await db.update(
            "actions",
            { id: a.id },
            {
              state: "FAILED",
              result: { code: "AUTHORIZATION_NO_LONGER_VALID" },
            },
          );
          return;
        }
        if (a.execution_mode !== "SIMULATED") {
          await db.update(
            "actions",
            { id: a.id },
            {
              state: "FAILED",
              result: { code: "LIVE_PROVIDER_NOT_CONFIGURED" },
            },
          );
          return;
        }
        await db.update(
          "actions",
          { id: a.id },
          {
            state: "SUCCEEDED",
            result: { simulated: true, reference: "SIM-" + text(a.id) },
            attempt_count: 1,
          },
        );
        await db.update("drafts", { id: draft.id }, { status: "EXECUTED" });
        const c: Context = {
          db,
          actor: { userId: "v12-worker", tenantId },
          projectId,
          project: {},
          role: "USER",
          params: {},
          b: {},
          query: {},
          headers: {},
        };
        await this.audit(c, "Jira action simulated", "action", a.id, {
          executionMode: "SIMULATED",
        });
      });
    // The v2 worker owns these durable commands; legacy broker consumers remain unchanged.
    for (const event of await this.store.find("outbox", {
      published_at: null,
    })) {
      const e = object(event.envelope);
      if (
        !(
          mode === "broker" &&
          e.event_type === "workflow.step.requested.v2" &&
          ["investigate", "incident-triage"].includes(
            text(object(e.payload).operation),
          )
        ) &&
        e.schema_version === "2.0" &&
        e.tenant_id === tenantId &&
        e.project_id === projectId
      )
        await this.store.transaction(tenantId + ":" + projectId, async (db) => {
          if (
            !(
              await db.find("receipts", {
                consumer: "workspace-v2",
                message_id: event.id,
              })
            ).length
          )
            await db.insert("receipts", {
              consumer: "workspace-v2",
              message_id: event.id,
            });
          await db.update(
            "outbox",
            { id: event.id, published_at: null },
            { published_at: new Date().toISOString() },
          );
        });
    }
  }
}
interface Context {
  db: WorkspaceStore;
  actor: WorkspaceActor;
  projectId: string;
  project: Row;
  role: string;
  params: Row;
  b: Row;
  query: Row;
  headers: Row;
}
