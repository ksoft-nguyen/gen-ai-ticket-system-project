import { randomUUID } from "node:crypto";
import { DomainError } from "../common.js";
import { WorkspaceService, digest, normalize } from "./workspace.service.js";
import { knowledgeTerms } from "./knowledge-search.js";
import {
  object,
  rows,
  text,
  type Row,
  type WorkspaceActor,
  type WorkspaceStore,
} from "./types.js";

const uid = () => randomUUID();
const now = () => new Date().toISOString();
function missing(): never {
  throw new DomainError(
    "NOT_FOUND",
    "Conversation or resource unavailable",
    404,
  );
}
function reject(code: string, message: string, status = 409): never {
  throw new DomainError(code, message, status);
}
const markdown = (value: unknown) =>
  text(value).replace(/[\\`*_{}\[\]()<>#!|]/g, "\\$&");
const scrub = (value: string) =>
  value
    .replace(/\b(?:sk-[\w-]{16,}|AKIA[A-Z0-9]{16})\b/g, "[REDACTED]")
    .replace(/\bBearer\s+[\w.~+/=-]+/gi, "[REDACTED]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}/g, "[REDACTED_EMAIL]")
    .replace(
      /\b(password|api[_ -]?key|secret|access[_ -]?token)\s*[:=]\s*\S+/gi,
      "$1=[REDACTED]",
    );
export type CopilotProvider = { url: string; token: string };
export class CopilotService {
  constructor(
    private readonly store: WorkspaceStore,
    private readonly config: {
      enabled?: boolean;
      providerConfigured?: boolean;
      executionMode?: string;
    } = {},
  ) {}
  private async scope(
    db: WorkspaceStore,
    actor: WorkspaceActor,
    projectId: string,
  ): Promise<Row> {
    const user = (
      await db.find("users", { id: actor.userId, tenant_id: actor.tenantId })
    )[0];
    const project = (
      await db.find("projects", { id: projectId, tenant_id: actor.tenantId })
    )[0];
    const membership = (
      await db.find("memberships", {
        project_id: projectId,
        user_id: actor.userId,
        status: "ACTIVE",
      })
    )[0];
    if (!user || user.status !== "ACTIVE" || !project || !membership) missing();
    return project;
  }
  private async conversation(
    db: WorkspaceStore,
    actor: WorkspaceActor,
    id: unknown,
  ): Promise<Row> {
    const c = (
      await db.find("cp_conversations", {
        id,
        tenant_id: actor.tenantId,
        owner_user_id: actor.userId,
      })
    )[0];
    if (
      !c ||
      c.status === "DELETED" ||
      new Date(text(c.expires_at)).getTime() <= Date.now()
    )
      missing();
    await this.scope(db, actor, text(c.project_id));
    return c;
  }
  private active(c: Row) {
    if (c.status !== "ACTIVE")
      reject(
        "CONVERSATION_ARCHIVED",
        "This conversation is archived. Start a new conversation.",
      );
  }
  private async audit(
    db: WorkspaceStore,
    c: Row,
    action: string,
    subject: unknown,
    trace: string,
    outcome = "SUCCEEDED",
  ) {
    const details = { subject_type: action.split(".")[0] };
    await db.insert("cp_audit", {
      id: uid(),
      tenant_id: c.tenant_id,
      project_id: c.project_id,
      actor_id: c.owner_user_id,
      conversation_id: c.id,
      action_type: action,
      subject_id: subject,
      correlation_id: trace,
      outcome,
      details,
    });
    await db.insert("audit", {
      id: uid(),
      tenant_id: c.tenant_id,
      project_id: c.project_id,
      actor_id: c.owner_user_id,
      action: "Copilot " + action,
      object_type: "copilot",
      object_id: subject,
      correlation_id: trace,
      details,
    });
  }
  private async ticket(
    db: WorkspaceStore,
    actor: WorkspaceActor,
    projectId: string,
    reference: string,
  ): Promise<Row> {
    const candidates = await db.find("tickets", {
      tenant_id: actor.tenantId,
      project_id: projectId,
    });
    const ticket = candidates.find(
      (t) =>
        t.id === reference ||
        text(t.ticket_key).toUpperCase() === reference.toUpperCase(),
    );
    if (!ticket)
      reject(
        "TICKET_NOT_FOUND_OR_NOT_AUTHORIZED",
        "Ticket not found or not authorized in this project.",
        404,
      );
    try {
      return object(
        await new WorkspaceService(db).handle(actor, "ticketDetail", {
          projectId,
          ticketId: ticket.id,
        }),
      );
    } catch {
      return reject(
        "TICKET_NOT_FOUND_OR_NOT_AUTHORIZED",
        "Ticket not found or not authorized in this project.",
        404,
      );
    }
  }
  private async reference(
    db: WorkspaceStore,
    actor: WorkspaceActor,
    c: Row,
    ref: Row,
  ): Promise<Row> {
    if (ref.kind === "ticket") {
      const ticket = await this.ticket(
        db,
        actor,
        text(c.project_id),
        text(ref.ticket_id),
      );
      return {
        ...ref,
        title: ticket.title,
        ticket_key: ticket.ticket_key,
        status: ticket.status,
      };
    }
    try {
      const doc = object(
        await new WorkspaceService(db).handle(actor, "documentVersion", {
          documentId: ref.document_id,
          versionId: ref.document_version_id,
        }),
      );
      const chunk = rows(doc.chunks).find((ch) => ch.id === ref.chunk_id);
      const membership = (
        await db.find("memberships", {
          project_id: c.project_id,
          user_id: actor.userId,
          status: "ACTIVE",
        })
      )[0];
      const role =
        membership?.role === "REVIEWER" ? "TECH_LEAD" : membership?.role;
      for (const visibility of [
        object(object(doc.document).visibility_scope),
        object(object(doc.version).visibility_scope),
      ]) {
        if (
          (Array.isArray(visibility.user_ids) &&
            !visibility.user_ids.includes(actor.userId)) ||
          (Array.isArray(visibility.roles) && !visibility.roles.includes(role))
        )
          throw Error("scope");
      }
      if (
        !chunk ||
        text(object(doc.document).project_id) !== text(c.project_id) ||
        object(doc.document).tenant_id !== actor.tenantId
      )
        throw Error("scope");
      return {
        ...ref,
        title: object(doc.document).title,
        source_version: ref.source_version || object(doc.version).id,
        updated_at: object(doc.version).created_at,
        excerpt: text(chunk.chunk_text).slice(0, 4000),
      };
    } catch {
      return reject(
        "SOURCE_UNAVAILABLE",
        "The cited source is unavailable or no longer authorized.",
        404,
      );
    }
  }
  private async messages(
    db: WorkspaceStore,
    actor: WorkspaceActor,
    c: Row,
  ): Promise<Row[]> {
    const all = (await db.find("cp_messages", { conversation_id: c.id })).sort(
      (a, b) =>
        text(a.created_at).localeCompare(text(b.created_at)) ||
        text(a.id).localeCompare(text(b.id)),
    );
    const result = [];
    for (const message of all) {
      const answer = object(message.answer),
        citations = rows(answer.citations);
      try {
        const verified = [];
        for (const citation of citations)
          verified.push(await this.reference(db, actor, c, citation));
        result.push({
          ...message,
          ...(message.role === "assistant"
            ? { answer: { ...answer, citations: verified } }
            : {}),
        });
      } catch {
        result.push({
          ...message,
          text: "Source unavailable. The evidence for this answer has changed. Ask a new question to refresh it.",
          state: "SOURCE_UNAVAILABLE",
          answer: null,
        });
      }
    }
    return result;
  }
  private async outbox(db: WorkspaceStore, c: Row, run: Row, type: string) {
    const id = uid();
    await db.insert("outbox", {
      id,
      envelope: {
        schema_version: 1,
        message_id: id,
        event_type: type,
        producer: "devflow-business-platform",
        tenant_id: c.tenant_id,
        project_id: c.project_id,
        conversation_id: c.id,
        aggregate_id: run.id,
        aggregate_version: run.attempts ?? 1,
        occurred_at: now(),
        correlation_id: run.trace_id,
        causation_id: run.request_message_id,
        payload: { run_id: run.id },
      },
    });
  }
  async handle(
    actor: WorkspaceActor,
    op: string,
    params: Row = {},
    body: Row = {},
    query: Row = {},
    headers: Row = {},
  ): Promise<unknown> {
    const b = normalize(body),
      trace = text(headers.correlationId) || uid();
    if (op === "cpConversations") {
      const project = await this.scope(
        this.store,
        actor,
        text(query.projectId),
      );
      const settings = object(object(project.settings).copilot);
      const all = await this.store.find("cp_conversations", {
        tenant_id: actor.tenantId,
        project_id: project.id,
        owner_user_id: actor.userId,
      });
      const filtered = all
        .filter(
          (c) =>
            c.status === (query.status || "ACTIVE") &&
            new Date(text(c.expires_at)).getTime() > Date.now() &&
            text(c.title).toLowerCase().includes(text(query.q).toLowerCase()),
        )
        .sort(
          (a, b) =>
            text(b.updated_at).localeCompare(text(a.updated_at)) ||
            text(a.id).localeCompare(text(b.id)),
        );
      const cursor = text(query.cursor),
        start = cursor ? filtered.findIndex((c) => c.id === cursor) + 1 : 0,
        limit = Math.min(100, Number(query.limit) || 30);
      const page = filtered.slice(start, start + limit);
      return {
        items: page,
        page: {
          hasMore: start + limit < filtered.length,
          nextCursor: start + limit < filtered.length ? page.at(-1)?.id : null,
        },
        availability: {
          enabled: this.config.enabled !== false && settings.enabled !== false,
          provider_configured: !!this.config.providerConfigured,
          execution_mode: this.config.executionMode || "UNAVAILABLE",
        },
      };
    }
    if (op === "cpCreate") {
      const projectId = text(b.project_id);
      await this.scope(this.store, actor, projectId);
      return this.store.transaction(
        actor.tenantId + ":" + projectId,
        async (db) => {
          const key = text(headers.idempotencyKey);
          if (!key)
            reject("IDEMPOTENCY_REQUIRED", "Idempotency-Key required.", 400);
          const recordId = digest([
              actor.tenantId,
              actor.userId,
              "cpCreate",
              key,
            ]),
            hash = digest(b);
          const prior = (await db.find("idempotency", { id: recordId }))[0];
          if (prior) {
            if (prior.request_hash !== hash)
              reject(
                "IDEMPOTENCY_CONFLICT",
                "Key already used with different input.",
              );
            await this.conversation(db, actor, object(prior.response).id);
            return prior.response;
          }
          const project = await this.scope(db, actor, projectId),
            settings = object(object(project.settings).copilot);
          if (this.config.enabled === false || settings.enabled === false)
            reject(
              "CAPABILITY_UNAVAILABLE",
              "Employee Copilot is disabled for this project.",
              503,
            );
          if (b.context_ticket_id)
            await this.ticket(db, actor, projectId, text(b.context_ticket_id));
          const days = Math.min(
            365,
            Math.max(1, Number(settings.retentionDays) || 30),
          );
          const c = await db.insert("cp_conversations", {
            id: uid(),
            tenant_id: actor.tenantId,
            project_id: projectId,
            owner_user_id: actor.userId,
            title: "New conversation",
            status: "ACTIVE",
            context_ticket_id: b.context_ticket_id || null,
            expires_at: new Date(Date.now() + days * 86400000).toISOString(),
            created_at: now(),
            updated_at: now(),
          });
          await this.audit(db, c, "conversation.created", c.id, trace);
          await db.insert("idempotency", {
            id: recordId,
            tenant_id: actor.tenantId,
            actor_id: actor.userId,
            operation: "cpCreate",
            request_hash: hash,
            response: c,
          });
          return c;
        },
      );
    }
    let c: Row, resource: Row | undefined;
    const table =
      op.startsWith("cpRun") || ["cpRetry", "cpCancel"].includes(op)
        ? "cp_runs"
        : ["cpDraft", "cpConfirm"].includes(op)
          ? "cp_drafts"
          : ["cpFeedback", "cpCitation"].includes(op)
            ? "cp_messages"
            : null;
    if (table) {
      resource = (
        await this.store.find(table, {
          id: params.runId ?? params.draftId ?? params.answerId,
        })
      )[0];
      if (!resource) missing();
      c = await this.conversation(this.store, actor, resource.conversation_id);
    } else
      c = await this.conversation(this.store, actor, params.conversationId);
    if (query.projectId && c.project_id !== query.projectId) missing();
    const conversation = c;
    if (op === "cpConversation") {
      let ticketContext: Row | null = null;
      if (c.context_ticket_id) {
        try {
          ticketContext = await this.ticket(
            this.store,
            actor,
            text(c.project_id),
            text(c.context_ticket_id),
          );
        } catch {
          /* Do not disclose stale ticket metadata. */
        }
      }
      return {
        ...c,
        messages: await this.messages(this.store, actor, c),
        ticket_context: ticketContext,
        runs: (await this.store.find("cp_runs", { conversation_id: c.id })).map(
          (r) => this.publicRun(r),
        ),
      };
    }
    if (op === "cpRun") return this.publicRun(resource!);
    if (op === "cpDraft") {
      if (
        resource!.state !== "CONFIRMED" &&
        new Date(text(resource!.expires_at)).getTime() <= Date.now()
      )
        reject(
          "DRAFT_EXPIRED",
          "This ticket draft has expired. Ask for a fresh draft.",
          410,
        );
      return {
        ...resource,
        payload: Object.fromEntries(
          Object.entries(object(resource!.payload)).map(([name, value]) => [
            name.replace(/_([a-z])/g, (_, letter: string) =>
              letter.toUpperCase(),
            ),
            value,
          ]),
        ),
      };
    }
    if (op === "cpCitation") {
      const citation = rows(object(resource!.answer).citations).find(
        (ref) => ref.id === params.citationId,
      );
      if (!citation) missing();
      const verified = await this.reference(this.store, actor, c, citation);
      await this.audit(this.store, c, "citation.opened", verified.id, trace);
      return verified;
    }
    return this.store.transaction(
      actor.tenantId + ":" + text(c.project_id),
      async (db) => {
        c = await this.conversation(db, actor, conversation.id);
        if (op === "cpArchive") {
          this.active(c);
          await db.update(
            "cp_conversations",
            { id: c.id },
            { status: "ARCHIVED", updated_at: now() },
          );
          await this.audit(db, c, "conversation.archived", c.id, trace);
          return { archived: true };
        }
        if (op === "cpDelete") {
          const project = await this.scope(db, actor, text(c.project_id));
          if (object(object(project.settings).copilot).legalHold === true)
            reject(
              "RETENTION_HOLD",
              "This conversation is retained under the project policy.",
              409,
            );
          await this.erase(db, c, trace);
          return { deleted: true };
        }
        this.active(c);
        if (op === "cpContext") {
          if (
            (await db.find("cp_runs", { conversation_id: c.id })).some((r) =>
              ["QUEUED", "RUNNING"].includes(text(r.status)),
            )
          )
            reject(
              "TURN_IN_PROGRESS",
              "Wait for the current answer before changing ticket context.",
            );
          if (b.ticket_id)
            await this.ticket(db, actor, text(c.project_id), text(b.ticket_id));
          return (
            await db.update(
              "cp_conversations",
              { id: c.id },
              { context_ticket_id: b.ticket_id || null, updated_at: now() },
            )
          )[0];
        }
        if (op === "cpSend") {
          const project = await this.scope(db, actor, text(c.project_id));
          if (
            this.config.enabled === false ||
            object(object(project.settings).copilot).enabled === false
          )
            reject(
              "CAPABILITY_UNAVAILABLE",
              "Employee Copilot is disabled for this project.",
              503,
            );
          const key = text(headers.idempotencyKey);
          if (!key || key.length > 200)
            reject(
              "IDEMPOTENCY_REQUIRED",
              "A bounded Idempotency-Key is required.",
              400,
            );
          const input = text(b.text).trim();
          if (!input || input.length > 2500)
            reject(
              "INVALID_REQUEST",
              "Use between 1 and 2,500 characters.",
              400,
            );
          const hash = digest(b),
            prior = (
              await db.find("cp_runs", {
                conversation_id: c.id,
                idempotency_key: key,
              })
            )[0];
          if (prior) {
            if (prior.request_hash !== hash)
              reject(
                "IDEMPOTENCY_CONFLICT",
                "Key already used with different input.",
              );
            return this.publicRun(prior);
          }
          const all = await db.find("cp_runs", {
            tenant_id: actor.tenantId,
            project_id: c.project_id,
            owner_user_id: actor.userId,
          });
          if (
            all.some(
              (r) =>
                r.conversation_id === c.id &&
                ["QUEUED", "RUNNING"].includes(text(r.status)),
            )
          )
            reject(
              "TURN_IN_PROGRESS",
              "Wait for this conversation’s current answer.",
            );
          if (
            all.filter(
              (r) =>
                new Date(text(r.created_at)).getTime() > Date.now() - 60000,
            ).length >= 20
          )
            reject(
              "RATE_LIMITED",
              "Too many messages. Try again in one minute.",
              429,
            );
          const requestedContext =
            object(b.context).ticketId ?? object(b.context).ticket_id;
          if (requestedContext && requestedContext !== c.context_ticket_id)
            reject(
              "INVALID_CONTEXT",
              "Attach the ticket to this conversation before sending.",
              400,
            );
          if (
            (await db.find("cp_messages", { conversation_id: c.id })).length >=
            200
          )
            reject(
              "CONVERSATION_LIMIT",
              "Start a new conversation to continue this discussion.",
              422,
            );
          const m = await db.insert("cp_messages", {
            id: uid(),
            conversation_id: c.id,
            role: "user",
            text: scrub(input),
            state: "COMPLETE",
            correlation_id: trace,
            created_at: now(),
          });
          const run = await db.insert("cp_runs", {
            id: uid(),
            conversation_id: c.id,
            tenant_id: c.tenant_id,
            project_id: c.project_id,
            owner_user_id: c.owner_user_id,
            request_message_id: m.id,
            status: "QUEUED",
            idempotency_key: key,
            request_hash: hash,
            trace_id: trace,
            attempts: 0,
            created_at: now(),
          });
          await db.update(
            "cp_conversations",
            { id: c.id },
            {
              title:
                c.title === "New conversation"
                  ? scrub(input).slice(0, 62)
                  : c.title,
              last_message_at: now(),
              updated_at: now(),
            },
          );
          await this.outbox(db, c, run, "copilot.turn.requested.v1");
          await this.audit(db, c, "turn.requested", run.id, trace);
          return this.publicRun(run);
        }
        if (op === "cpRetry" || op === "cpCancel") {
          const run = (await db.find("cp_runs", { id: resource!.id }))[0]!;
          if (op === "cpCancel") {
            if (!["QUEUED", "RUNNING"].includes(text(run.status)))
              reject(
                "TURN_ALREADY_PROCESSED",
                "This turn has already completed.",
              );
            await db.update(
              "cp_runs",
              { id: run.id },
              {
                status: "CANCELLED",
                claim_id: null,
                lease_until: null,
                completed_at: now(),
              },
            );
            await this.audit(db, c, "turn.cancelled", run.id, trace);
            return { cancelled: true };
          }
          if (run.status !== "FAILED" || Number(run.attempts) >= 3)
            reject(
              "RETRY_UNAVAILABLE",
              "Start a new message for this request.",
            );
          if (
            (await db.find("cp_runs", { conversation_id: c.id })).some((r) =>
              ["QUEUED", "RUNNING"].includes(text(r.status)),
            )
          )
            reject("TURN_IN_PROGRESS", "Another turn is in progress.");
          const updated = (
            await db.update(
              "cp_runs",
              { id: run.id },
              {
                status: "QUEUED",
                error_code: null,
                lease_until: null,
                claim_id: null,
                completed_at: null,
              },
            )
          )[0]!;
          await this.audit(db, c, "turn.retried", run.id, trace);
          return this.publicRun(updated);
        }
        if (op === "cpFeedback") {
          if (resource!.role !== "assistant") missing();
          const prior = (
            await db.find("cp_feedback", {
              answer_message_id: resource!.id,
              user_id: actor.userId,
            })
          )[0];
          const feedback = {
            rating: b.rating,
            reason_code: b.reason_code || null,
          };
          if (prior) await db.update("cp_feedback", { id: prior.id }, feedback);
          else
            await db.insert("cp_feedback", {
              id: uid(),
              answer_message_id: resource!.id,
              user_id: actor.userId,
              ...feedback,
            });
          await this.audit(db, c, "answer.feedback", resource!.id, trace);
          return { saved: true, ...feedback };
        }
        if (op === "cpConfirm") {
          const draft = (await db.find("cp_drafts", { id: resource!.id }))[0]!,
            fields = object(b.fields),
            hash = digest(fields);
          if (draft.state === "CONFIRMED") {
            if (draft.confirmation_hash !== hash)
              reject(
                "DRAFT_VERSION_CONFLICT",
                "This draft was confirmed with different fields.",
              );
            return {
              ticket: await this.ticket(
                db,
                actor,
                text(c.project_id),
                text(draft.confirmed_ticket_id),
              ),
              draft_id: draft.id,
            };
          }
          if (
            draft.state !== "PENDING_USER_CONFIRMATION" ||
            new Date(text(draft.expires_at)).getTime() <= Date.now()
          )
            reject(
              "DRAFT_EXPIRED",
              "This ticket draft has expired. Ask for a fresh draft.",
              410,
            );
          if (
            Number(b.version) !== Number(draft.version) ||
            text(headers.ifMatch).replaceAll('"', "") !== String(draft.version)
          )
            reject(
              "DRAFT_VERSION_CONFLICT",
              "The draft changed. Reload and review it again.",
              409,
            );
          if (!text(headers.idempotencyKey))
            reject("IDEMPOTENCY_REQUIRED", "Idempotency-Key required.", 400);
          const ticket = object(
            await new WorkspaceService(db).handle(
              actor,
              "createTicket",
              { projectId: c.project_id },
              fields,
              {},
              {
                ...headers,
                idempotencyKey: "copilot-confirm:" + text(draft.id),
              },
            ),
          );
          const binding = (
            await db.find("bindings", {
              project_id: c.project_id,
              ticket_type: ticket.type,
              active: true,
            })
          )[0];
          if (binding) {
            await new WorkspaceService(db).handle(
              actor,
              "start",
              {
                projectId: c.project_id,
                ticketId: ticket.id,
              },
              {},
              {},
              {
                ...headers,
                idempotencyKey: "copilot-workflow:" + text(draft.id),
              },
            );
          }
          await db.update(
            "cp_drafts",
            { id: draft.id, version: draft.version },
            {
              state: "CONFIRMED",
              version: Number(draft.version) + 1,
              payload: normalize(fields),
              confirmed_ticket_id: ticket.id,
              confirmation_hash: hash,
            },
          );
          await this.audit(db, c, "draft.confirmed", draft.id, trace);
          return {
            ticket: await this.ticket(
              db,
              actor,
              text(c.project_id),
              text(ticket.id),
            ),
            draft_id: draft.id,
          };
        }
        return missing();
      },
    );
  }
  private async erase(db: WorkspaceStore, c: Row, trace: string) {
    const messages = await db.find("cp_messages", {
      conversation_id: c.id,
    });
    for (const m of messages) {
      await db.remove("cp_citations", { answer_message_id: m.id });
      await db.remove("cp_feedback", { answer_message_id: m.id });
    }
    await db.update(
      "cp_messages",
      { conversation_id: c.id },
      { text: "", answer: null, state: "DELETED" },
    );
    for (const draft of await db.find("cp_drafts", {
      conversation_id: c.id,
    }))
      await db.update(
        "cp_drafts",
        { id: draft.id },
        {
          payload: {},
          ...(draft.state !== "CONFIRMED" ? { state: "DELETED" } : {}),
        },
      );
    for (const run of await db.find("cp_runs", { conversation_id: c.id }))
      await db.update(
        "cp_runs",
        { id: run.id },
        {
          input_snapshot: null,
          claim_id: null,
          lease_until: null,
          ...(["QUEUED", "RUNNING"].includes(text(run.status))
            ? { status: "CANCELLED", completed_at: now() }
            : {}),
        },
      );
    await db.update(
      "cp_conversations",
      { id: c.id },
      {
        status: "DELETED",
        title: "Deleted conversation",
        context_ticket_id: null,
        updated_at: now(),
      },
    );
    await this.audit(db, c, "conversation.deleted", c.id, trace);
  }
  private async retention(
    tenantId: string,
    projectId: string,
    provider?: CopilotProvider,
  ) {
    const project = (
      await this.store.find("projects", { id: projectId, tenant_id: tenantId })
    )[0];
    if (!project) return;
    const hold = object(object(project.settings).copilot).legalHold === true;
    const conversations = await this.store.find("cp_conversations", {
      tenant_id: tenantId,
      project_id: projectId,
    });
    let pending = 0;
    for (const c of conversations.filter(
      (c) =>
        c.status === "DELETED" ||
        (!hold && new Date(text(c.expires_at)).getTime() <= Date.now()),
    )) {
      if (c.status !== "DELETED") {
        await this.store.transaction(tenantId + ":" + projectId, (db) =>
          this.erase(db, c, uid()),
        );
        continue;
      }
      if (
        !provider?.url ||
        new Date(text(c.updated_at)).getTime() > Date.now() - 60000
      )
        continue;
      if (
        (
          await this.store.find("cp_audit", {
            conversation_id: c.id,
            action_type: "conversation.ai-erased",
          })
        ).length
      )
        continue;
      if (pending++ >= 5) break;
      try {
        const target = new URL(provider.url);
        if (!target.pathname.endsWith("/turns")) continue;
        target.pathname = target.pathname.replace(/\/turns$/, "/forget");
        const response = await fetch(target, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + provider.token,
          },
          body: JSON.stringify({
            tenant_id: tenantId,
            project_id: projectId,
            conversation_id: c.id,
          }),
        });
        if (response.ok)
          await this.audit(
            this.store,
            c,
            "conversation.ai-erased",
            c.id,
            uid(),
          );
      } catch {
        /* Retry the restricted erasure endpoint after the cooldown. */
      }
      await this.store.update(
        "cp_conversations",
        { id: c.id },
        { updated_at: now() },
      );
    }
  }
  private publicRun(run: Row): Row {
    return {
      id: run.id,
      run_id: run.id,
      conversation_id: run.conversation_id,
      message_id: run.request_message_id,
      status: run.status,
      error_code: run.error_code || null,
      retryable: run.status === "FAILED" && Number(run.attempts) < 3,
      answer_message_id: run.answer_message_id || null,
      trace_id: run.trace_id,
    };
  }
  private async evidence(
    db: WorkspaceStore,
    actor: WorkspaceActor,
    c: Row,
    input: string,
    searchQuery = input,
  ): Promise<{ evidence: Row[]; ticket: Row | null; restricted: boolean }> {
    const refs = [
      ...new Set(input.match(/\b(?:INC|REQ|DEF|CHG)-\d+\b/gi) || []),
    ].slice(0, 3);
    if (!refs.length && c.context_ticket_id)
      refs.push(text(c.context_ticket_id));
    const evidence: Row[] = [];
    let ticket: Row | null = null;
    for (const ref of refs) {
      try {
        const t = await this.ticket(db, actor, text(c.project_id), ref);
        ticket ??= t;
        if (!evidence.some((e) => e.ticket_id === t.id))
          evidence.push({
            id: "ticket:" + text(t.id),
            kind: "ticket",
            ticket_id: t.id,
            ticket_key: t.ticket_key,
            title: t.title,
            status: t.status,
            source_version: String(t.version),
            excerpt: [
              "Ticket: " + text(t.ticket_key),
              "Title: " + text(t.title),
              "Status: " + text(t.status),
              "Assigned team: " + text(t.assignee_team_id),
              "Description: " + text(t.description),
            ]
              .join("\n")
              .slice(0, 3000),
          });
      } catch {
        return { evidence: [], ticket: null, restricted: true };
      }
    }
    const search = object(
      await new WorkspaceService(db).handle(
        actor,
        "knowledgeSearch",
        { projectId: c.project_id },
        { query: searchQuery.slice(0, 2000), mode: "Keyword", limit: 6 },
      ),
    );
    for (const chunk of rows(search.items)) {
      const ref = {
        id: text(chunk.id),
        kind: "knowledge",
        source_id: chunk.source_id,
        document_id: chunk.document_id,
        document_version_id: chunk.document_version_id,
        chunk_id: chunk.id,
        source_version: chunk.source_version,
        location: chunk.citation_locator,
        classification: chunk.classification,
      };
      try {
        evidence.push(await this.reference(db, actor, c, ref));
      } catch {
        /* A stale index never grants source access. */
      }
    }
    return {
      evidence: evidence.map((ref) => ({
        ...ref,
        title: scrub(text(ref.title)),
        excerpt: scrub(text(ref.excerpt)),
      })),
      ticket,
      restricted: false,
    };
  }
  async processPending(
    tenantId: string,
    projectId: string,
    provider?: CopilotProvider,
  ): Promise<void> {
    await this.retention(tenantId, projectId, provider);
    if (this.config.enabled === false) return;
    const pending = (
      await this.store.find("cp_runs", {
        tenant_id: tenantId,
        project_id: projectId,
      })
    )
      .filter(
        (r) =>
          r.status === "QUEUED" ||
          (r.status === "RUNNING" &&
            new Date(text(r.lease_until)).getTime() < Date.now()),
      )
      .slice(0, 5);
    for (const run of pending) {
      const claim = uid(),
        actor = { tenantId, userId: text(run.owner_user_id) };
      const claimed = await this.store.transaction(
        tenantId + ":" + projectId,
        async (db) => {
          const current = (await db.find("cp_runs", { id: run.id }))[0]!;
          if (
            !["QUEUED", "RUNNING"].includes(text(current.status)) ||
            (current.status === "RUNNING" &&
              new Date(text(current.lease_until)).getTime() > Date.now())
          )
            return false;
          if (Number(current.attempts) >= 3) {
            await db.update(
              "cp_runs",
              { id: run.id },
              {
                status: "FAILED",
                error_code: "MODEL_UNAVAILABLE",
                lease_until: null,
                claim_id: null,
                completed_at: now(),
              },
            );
            return false;
          }
          await db.update(
            "cp_runs",
            { id: run.id },
            {
              status: "RUNNING",
              claim_id: claim,
              lease_until: new Date(Date.now() + 90000).toISOString(),
              attempts: Number(current.attempts) + 1,
              started_at: now(),
            },
          );
          return true;
        },
      );
      if (!claimed) continue;
      try {
        const c = await this.conversation(
          this.store,
          actor,
          run.conversation_id,
        );
        this.active(c);
        if (
          object(
            object((await this.scope(this.store, actor, projectId)).settings)
              .copilot,
          ).enabled === false
        )
          reject(
            "CAPABILITY_UNAVAILABLE",
            "Employee Copilot is disabled for this project.",
            503,
          );
        const m = (
          await this.store.find("cp_messages", { id: run.request_message_id })
        )[0]!;
        const input = text(m.text),
          verifiedHistory = (await this.messages(this.store, actor, c)).filter(
            (message) =>
              message.id !== m.id && message.state !== "SOURCE_UNAVAILABLE",
          );
        const recentTicket = verifiedHistory
          .slice()
          .reverse()
          .flatMap((message) => rows(object(message.answer).citations))
          .find((ref) => ref.kind === "ticket");
        const followUp =
          knowledgeTerms(input).length <= 1 ||
          /^(and\b|what about\b|how about\b|tell me more\b)/i.test(input);
        const previousQuestion = verifiedHistory
          .filter((message) => message.role === "user")
          .reverse()
          .find((message) => knowledgeTerms(text(message.text)).length > 1);
        const context = {
          ...c,
          context_ticket_id:
            (followUp ? recentTicket?.ticket_id : null) ||
            c.context_ticket_id ||
            (!/\b(?:INC|REQ|DEF|CHG)-\d+\b/i.test(input)
              ? recentTicket?.ticket_id
              : null),
        };
        const bundle = await this.evidence(
          this.store,
          actor,
          context,
          input,
          followUp && previousQuestion
            ? text(previousQuestion.text) + " " + input
            : input,
        );
        let answer: Row;
        if (bundle.restricted)
          answer = {
            answer_markdown:
              "Ticket not found or not authorized in this project. Check the reference or contact your support team.",
            answer_kind: "not_authorized",
            citations: [],
            unverified_hypotheses: [],
            suggested_actions: [],
            execution_mode: "BUSINESS_READ",
          };
        else if (
          bundle.ticket &&
          /\b(status|track|progress|update|assigned|approval)\b/i.test(input) &&
          !/\b(policy|procedure|runbook|troubleshoot|diagnos\w*|error|HTTP)\b/i.test(
            input,
          ) &&
          !/\b(create|prepare|draft|raise)\b/i.test(input)
        ) {
          const t = bundle.ticket;
          const team = t.assignee_team_id
            ? (
                await this.store.find("teams", {
                  id: t.assignee_team_id,
                  tenant_id: tenantId,
                  project_id: projectId,
                })
              )[0]
            : null;
          const workflow = object(t.workflow);
          const waiting = rows(workflow.steps).filter((step) =>
            ["WAITING_REVIEW", "AWAITING_REVIEW", "WAITING_APPROVAL"].includes(
              text(step.state),
            ),
          );
          const latest = rows(t.activity).sort((a, b) =>
            text(b.created_at).localeCompare(text(a.created_at)),
          )[0];
          const statusDetails = [
            "- Status: **" + markdown(t.status) + "**",
            "- Assigned team: " + (markdown(team?.name) || "Unassigned"),
            "- Outstanding approval: " +
              (waiting.length
                ? waiting
                    .map(
                      (step) =>
                        markdown(object(step.node).name) || "Human review",
                    )
                    .join(", ")
                : "No pending approval recorded"),
            "- Workflow: " + (markdown(workflow.status) || "Not started"),
            "- Latest verified activity: " +
              (latest
                ? markdown(scrub(text(latest.event_type))) +
                  " (" +
                  markdown(latest.created_at) +
                  ")"
                : "No activity recorded"),
          ];
          answer = {
            answer_markdown: `## Ticket status\n**${markdown(t.ticket_key)} · ${markdown(t.title)}**\n\n${statusDetails.join("\n")}`,

            answer_kind: "ticket_status",
            citations: bundle.evidence.filter((e) => e.kind === "ticket"),
            unverified_hypotheses: [],
            suggested_actions: [],
            execution_mode: "BUSINESS_READ",
          };
        } else if (/\b(my|own)\s+(tickets|requests)\b/i.test(input)) {
          const visible = object(
            await new WorkspaceService(this.store).handle(
              actor,
              "tickets",
              { projectId },
              {},
              { limit: 100 },
            ),
          );
          const own = rows(visible.items)
            .filter((t) => t.requester_id === actor.userId)
            .slice(0, 5);
          answer = {
            answer_kind: "ticket_status",
            answer_markdown:
              "## My service requests\n" +
              (own.length
                ? own
                    .map(
                      (t) =>
                        `- **${markdown(t.ticket_key)}** · ${markdown(t.title)} · ${markdown(t.status)}`,
                    )
                    .join("\n")
                : "No visible requests were found for your account in this project."),
            citations: own.map((t) => ({
              id: "ticket:" + text(t.id),
              kind: "ticket",
              ticket_id: t.id,
              ticket_key: t.ticket_key,
              title: t.title,
              status: t.status,
              source_version: String(t.version),
            })),
            execution_mode: "BUSINESS_READ",
          };
        } else {
          if (!provider?.url)
            reject("MODEL_UNAVAILABLE", "The AI provider is unavailable.", 503);
          const history = verifiedHistory.slice(-10).map((m) => ({
            role: m.role,
            text: text(m.text || object(m.answer).answer_markdown).slice(
              0,
              1500,
            ),
          }));
          const snapshot = {
            contract_version: "employee-copilot.v1",
            run_id: run.id,
            conversation_id: c.id,
            tenant_id: tenantId,
            project_id: projectId,
            actor_id: actor.userId,
            actor_scope_ref: uid(),
            user_text: input,
            history,
            evidence: bundle.evidence,
            locale:
              object((await this.scope(this.store, actor, projectId)).settings)
                .locale || "en-US",
          };
          // Refresh the authorized snapshot on every attempt; do not replay revoked source content.
          const current = (
            await this.store.find("cp_runs", { id: run.id })
          )[0]!;
          const request = {
            ...snapshot,
            execution_id: run.id + ":" + String(current.attempts),
          };
          await this.store.update(
            "cp_runs",
            { id: run.id, claim_id: claim },
            { input_snapshot: request },
          );
          const response = await fetch(provider.url, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(60000),
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + provider.token,
            },
            body: JSON.stringify(request),
          });
          if (!response.ok)
            reject(
              response.status === 429 ? "RATE_LIMITED" : "MODEL_UNAVAILABLE",
              "The AI provider is unavailable.",
              503,
            );
          const output = object(await response.json()),
            ids = rows(output.citations).map((ref) => text(ref.evidence_id));
          if (
            output.contract_version !== "employee-copilot.v1" ||
            output.run_id !== run.id ||
            !text(output.answer_markdown) ||
            text(output.answer_markdown).length > 8000 ||
            ids.some((id) => !bundle.evidence.some((e) => e.id === id))
          )
            reject(
              "INVALID_AI_ANSWER",
              "The answer could not be verified.",
              502,
            );
          if (
            ["evidence_guidance", "policy"].includes(
              text(output.answer_kind),
            ) &&
            (ids.length === 0 ||
              rows(output.citations).some((citation) => {
                const source = bundle.evidence.find(
                  (e) => e.id === citation.evidence_id,
                );
                const quote = text(citation.quote);
                return !quote || !text(source?.excerpt).includes(quote);
              }))
          )
            reject(
              "INVALID_AI_ANSWER",
              "A factual answer requires verified citations.",
              502,
            );
          answer = {
            ...output,
            citations: [...new Set(ids)].map((id) => ({
              ...bundle.evidence.find((e) => e.id === id),
              quote: rows(output.citations).find(
                (ref) => ref.evidence_id === id,
              )?.quote,
            })),
          };
        }
        await this.store.transaction(tenantId + ":" + projectId, async (db) => {
          const current = (await db.find("cp_runs", { id: run.id }))[0]!;
          if (current.status !== "RUNNING" || current.claim_id !== claim)
            return;
          const c = await this.conversation(db, actor, run.conversation_id);
          this.active(c);
          for (const ref of rows(answer.citations))
            await this.reference(db, actor, c, ref);
          const draft = object(answer.proposed_ticket_draft);
          delete answer.proposed_ticket_draft;
          if (Object.keys(draft).length) {
            const allowed = new Set([
              "type",
              "title",
              "description",
              "service",
              "environment",
              "impact",
              "expected",
              "actual",
              "first_observed_at",
            ]);
            const payload = Object.fromEntries(
              Object.entries(draft)
                .filter(([k, v]) => allowed.has(k) && typeof v === "string")
                .map(([k, v]) => [
                  k,
                  scrub(text(v)).slice(0, k === "description" ? 10000 : 200),
                ]),
            );
            if (
              ![
                "SOFTWARE_SUPPORT",
                "APPLICATION_ACCESS",
                "DEVICE_PROVISIONING",
              ].includes(text(payload.type)) ||
              !payload.title ||
              text(payload.description).length < 18
            )
              reject(
                "INVALID_TICKET_DRAFT",
                "The suggested draft is incomplete.",
                502,
              );
            const d = await db.insert("cp_drafts", {
              id: uid(),
              conversation_id: c.id,
              tenant_id: tenantId,
              project_id: projectId,
              owner_user_id: actor.userId,
              version: 1,
              state: "PENDING_USER_CONFIRMATION",
              payload,
              expires_at: new Date(Date.now() + 86400000).toISOString(),
            });
            answer.ticket_draft_id = d.id;
            answer.requires_human_confirmation = true;
            await this.audit(db, c, "draft.prepared", d.id, text(run.trace_id));
          }
          const message = await db.insert("cp_messages", {
            id: uid(),
            conversation_id: c.id,
            role: "assistant",
            text: scrub(text(answer.answer_markdown)),
            state: "COMPLETE",
            answer,
            correlation_id: run.trace_id,
            created_at: now(),
          });
          for (const ref of rows(answer.citations))
            await db.insert("cp_citations", {
              id: uid(),
              answer_message_id: message.id,
              evidence_id: ref.id,
              kind: ref.kind,
              reference: ref,
            });
          await db.update(
            "cp_runs",
            { id: run.id, claim_id: claim },
            {
              status: "COMPLETE",
              answer_message_id: message.id,
              lease_until: null,
              claim_id: null,
              input_snapshot: null,
              error_code: null,
              completed_at: now(),
            },
          );
          await db.update(
            "cp_conversations",
            { id: c.id },
            { updated_at: now(), last_message_at: now() },
          );
          await this.outbox(db, c, run, "copilot.turn.completed.v1");
          await this.audit(db, c, "turn.completed", run.id, text(run.trace_id));
        });
      } catch (error) {
        const safeCodes = new Set([
          "MODEL_UNAVAILABLE",
          "RATE_LIMITED",
          "SOURCE_UNAVAILABLE",
          "INVALID_AI_ANSWER",
          "INVALID_TICKET_DRAFT",
          "CONVERSATION_ARCHIVED",
          "NOT_FOUND",
        ]);
        const code =
          error instanceof DomainError && safeCodes.has(error.code)
            ? error.code
            : "MODEL_UNAVAILABLE";
        await this.store.transaction(tenantId + ":" + projectId, async (db) => {
          const current = (await db.find("cp_runs", { id: run.id }))[0];
          if (current?.status !== "RUNNING" || current.claim_id !== claim)
            return;
          await db.update(
            "cp_runs",
            { id: run.id, claim_id: claim },
            {
              status: "FAILED",
              error_code: code,
              claim_id: null,
              lease_until: null,
              input_snapshot: null,
              completed_at: now(),
            },
          );
          const c = (
            await db.find("cp_conversations", { id: run.conversation_id })
          )[0];
          if (c) {
            await this.outbox(db, c, run, "copilot.turn.failed.v1");
            await this.audit(
              db,
              c,
              "turn.failed",
              run.id,
              text(run.trace_id),
              code,
            );
          }
        });
      }
    }
  }
}
