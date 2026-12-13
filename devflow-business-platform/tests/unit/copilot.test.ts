import { afterEach, describe, expect, it, vi } from "vitest";
import { CopilotService } from "../../dist/workspace/copilot.service.js";
import { type Row } from "../../dist/workspace/types.js";
import { workspaceRoutes } from "../../dist/contracts/workspace.js";
import { CopilotMemoryStore } from "../support/copilot-store.js";
import { knowledgeScore } from "../../dist/workspace/knowledge-search.js";
const actor = { tenantId: "tenant", userId: "employee" };
function fixture() {
  const store = new CopilotMemoryStore();
  store.tables.users = [
    { id: "employee", tenant_id: "tenant", status: "ACTIVE" },
    { id: "other", tenant_id: "tenant", status: "ACTIVE" },
  ];
  store.tables.projects = [
    { id: "pay", tenant_id: "tenant", settings: {} },
    { id: "city", tenant_id: "tenant", settings: {} },
  ];
  store.tables.memberships = [
    {
      project_id: "pay",
      user_id: "employee",
      status: "ACTIVE",
      role: "REQUESTER",
    },
    {
      project_id: "city",
      user_id: "employee",
      status: "ACTIVE",
      role: "REQUESTER",
    },
    { project_id: "pay", user_id: "other", status: "ACTIVE", role: "ADMIN" },
  ];
  store.tables.tickets = [
    {
      id: "ticket-pay",
      ticket_key: "INC-1041",
      project_id: "pay",
      tenant_id: "tenant",
      requester_id: "employee",
      title: "Payment API timeout",
      description: "UAT readiness failed with a timeout.",
      status: "OPEN",
      version: 1,
    },
  ];
  return {
    store,
    service: new CopilotService(store, {
      providerConfigured: true,
      executionMode: "SIMULATED",
    }),
  };
}
const create = async (
  service: CopilotService,
  projectId = "pay",
  key = "create",
) =>
  (await service.handle(
    actor,
    "cpCreate",
    {},
    { projectId },
    {},
    { idempotencyKey: key },
  )) as Row;
const send = async (
  service: CopilotService,
  c: Row,
  text = "Create a ticket for payment-api in UAT",
  key = "turn",
) =>
  (await service.handle(
    actor,
    "cpSend",
    { conversationId: c.id },
    { text },
    {},
    { idempotencyKey: key },
  )) as Row;
const fields = {
  type: "SOFTWARE_SUPPORT",
  title: "UAT investigation",
  description: "Please investigate the observed UAT deployment timeout.",
  service: "payment-api",
  environment: "UAT",
  firstObservedAt: "2026-12-05T06:00:00Z",
};
function provider(answer: Row = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, options: RequestInit) => {
      const input = JSON.parse(String(options.body)) as Row;
      return new Response(
        JSON.stringify({
          contract_version: "employee-copilot.v1",
          run_id: input.run_id,
          answer_markdown: "Ticket draft prepared. No ticket has been created.",
          answer_kind: "draft",
          citations: [],
          execution_mode: "SIMULATED",
          proposed_ticket_draft: {
            ...fields,
            first_observed_at: fields.firstObservedAt,
          },
          ...answer,
        }),
      );
    }),
  );
  return { url: "http://ai.local/copilot/turns", token: "internal-test-token" };
}
afterEach(() => vi.unstubAllGlobals());
function knowledge(store: CopilotMemoryStore) {
  const base = { tenant_id: "tenant", project_id: "pay" };
  const content =
    "# GitHub read access policy\n\nThe repository owner approves read access and expiry.";
  store.tables.sources = [{ ...base, id: "source", status: "APPROVED" }];
  store.tables.source_versions = [
    { ...base, id: "source-v1", source_id: "source", status: "PUBLISHED" },
  ];
  store.tables.documents = [
    {
      ...base,
      id: "document",
      source_id: "source",
      title: "GitHub access policy",
      visibility_scope: {},
    },
  ];
  store.tables.document_versions = [
    {
      ...base,
      id: "document-v1",
      document_id: "document",
      source_version_id: "source-v1",
      visibility_scope: {},
    },
  ];
  store.tables.chunks = [
    {
      ...base,
      id: "chunk",
      document_id: "document",
      document_version_id: "document-v1",
      chunk_text: content,
    },
  ];
  store.tables.retrievable = [
    {
      ...base,
      id: "chunk",
      document_id: "document",
      source_id: "source",
      visibility_scope: {},
      chunk_text: content,
    },
  ];
  return content;
}

describe("Copilot response relevance", () => {
  it("does not rank sources by question stop words or partial token matches", () => {
    expect(
      knowledgeScore(
        "What should I do next?",
        "What the platform should do next.",
      ),
    ).toBe(0);
    expect(knowledgeScore("UAT", "Evaluate policy")).toBe(0);
    expect(
      knowledgeScore("RabbitMQ retries", "RabbitMQ retry handling"),
    ).toBeGreaterThan(0);
    expect(
      knowledgeScore(
        "How do I request GitHub access?",
        "# GitHub access policy\nOwner review required.",
      ),
    ).toBeGreaterThan(
      knowledgeScore(
        "How do I request GitHub access?",
        "Review the request and do the deployment.",
      ),
    );
  });
  it("retrieves the previous user topic for a short follow-up", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    knowledge(store);
    const transport = provider({
      answer_kind: "policy",
      answer_markdown: "Repository owner approval is required.",
      proposed_ticket_draft: null,
      citations: [
        {
          evidence_id: "chunk",
          quote: "The repository owner approves read access and expiry.",
        },
      ],
    });
    await send(service, c, "How do I request read-only GitHub access?");
    await service.processPending("tenant", "pay", transport);
    await send(service, c, "What should I do next?", "followup");
    await service.processPending("tenant", "pay", transport);
    const calls = vi.mocked(fetch).mock.calls;
    const request = JSON.parse(String(calls.at(-1)![1]!.body));
    expect(request.evidence).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "chunk" })]),
    );
    expect(store.tables.cp_runs!.at(-1)!.status).toBe("COMPLETE");
    expect(store.tables.cp_messages!.at(-1)!.answer).toMatchObject({
      citations: [expect.objectContaining({ id: "chunk" })],
    });
  });
  it("checks supporting quotations for policy answers at the backend boundary", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    knowledge(store);
    await send(service, c, "Explain GitHub access policy");
    await service.processPending(
      "tenant",
      "pay",
      provider({
        answer_kind: "policy",
        proposed_ticket_draft: null,
        citations: [
          { evidence_id: "chunk", quote: "Everyone already has admin access." },
        ],
      }),
    );
    expect(store.tables.cp_runs![0]!.error_code).toBe("INVALID_AI_ANSWER");
    expect(store.tables.cp_messages).toHaveLength(1);
  });
  it("uses an explicit ticket reference instead of an unrelated attached ticket", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    store.tables.tickets!.push({
      ...store.tables.tickets![0],
      id: "ticket-other",
      ticket_key: "INC-1042",
      title: "Another issue",
      status: "IN_PROGRESS",
    });
    await service.handle(
      actor,
      "cpContext",
      { conversationId: c.id },
      { ticketId: "ticket-pay" },
    );
    await send(service, c, "What is the status of INC-1042?");
    await service.processPending("tenant", "pay");
    expect(store.tables.cp_messages!.at(-1)!.text).toContain("INC-1042");
    const answer = store.tables.cp_messages!.at(-1)!.answer as Row;
    expect(answer.citations).toHaveLength(1);
    expect(answer.citations).toMatchObject([{ ticket_key: "INC-1042" }]);
  });
});
describe("Employee Copilot authority and durability", () => {
  it("scopes personal conversations and rejects role/tenant spoofing in strict HTTP contracts", async () => {
    const { service } = fixture(),
      c = await create(service);
    await expect(
      service.handle(
        { tenantId: "tenant", userId: "other" },
        "cpConversation",
        { conversationId: c.id },
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.handle(
        actor,
        "cpConversation",
        { conversationId: c.id },
        {},
        { projectId: "city" },
      ),
    ).rejects.toMatchObject({ status: 404 });
    const schema = workspaceRoutes.find(
      (r) => r.operation === "cpCreate",
    )!.schema;
    expect(
      schema.safeParse({ projectId: "pay", actorId: "other", role: "ADMIN" })
        .success,
    ).toBe(false);
  });
  it("deduplicates conversation creation and rejects reused keys with altered context", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    expect((await create(service)).id).toBe(c.id);
    expect(store.tables.cp_conversations).toHaveLength(1);
    await expect(
      service.handle(
        actor,
        "cpCreate",
        {},
        { projectId: "city" },
        {},
        { idempotencyKey: "create" },
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });
  it("persists one user message, queued run and redacted outbox event for duplicate sends", async () => {
    const { service, store } = fixture(),
      c = await create(service),
      run = await send(service, c);
    expect((await send(service, c)).id).toBe(run.id);
    expect(store.tables.cp_messages).toHaveLength(1);
    expect(store.tables.cp_runs).toHaveLength(1);
    expect(JSON.stringify(store.tables.outbox)).not.toContain("payment-api");
    expect(store.tables.tickets).toHaveLength(1);
  });
  it("blocks concurrent turns, empty and overlong messages before model execution", async () => {
    const { service } = fixture(),
      c = await create(service);
    await expect(send(service, c, "   ")).rejects.toMatchObject({
      status: 400,
    });
    await expect(send(service, c, "x".repeat(2501))).rejects.toMatchObject({
      status: 400,
    });
    await send(service, c);
    await expect(
      send(service, c, "Another question", "second"),
    ).rejects.toMatchObject({ code: "TURN_IN_PROGRESS" });
  });
  it("reads status authoritatively and denies cross-project references without existence leakage", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    await send(service, c, "What is the status of INC-1041?");
    await service.processPending("tenant", "pay");
    expect(store.tables.cp_messages!.at(-1)!.text).toContain("OPEN");
    const city = await create(service, "city", "city");
    await send(service, city, "What is the status of INC-1041?", "city-turn");
    await service.processPending("tenant", "city");
    const answer = store.tables.cp_messages!.at(-1)!;
    expect(answer.text).toContain("not found or not authorized");
    expect(JSON.stringify(answer)).not.toContain("Payment API timeout");
    expect(JSON.stringify(answer)).not.toContain("ticket-pay");
  });
  it("prepares a draft only; explicit, versioned confirmation creates exactly one ordinary ticket", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    await send(service, c);
    await service.processPending("tenant", "pay", provider());
    expect(store.tables.tickets).toHaveLength(1);
    const draft = store.tables.cp_drafts![0]!;
    expect(draft.state).toBe("PENDING_USER_CONFIRMATION");
    const readable = (await service.handle(actor, "cpDraft", {
      draftId: draft.id,
    })) as Row;
    expect((readable.payload as Row).firstObservedAt).toBe(
      fields.firstObservedAt,
    );
    await expect(
      service.handle(
        actor,
        "cpConfirm",
        { draftId: draft.id },
        { version: 2, fields },
        {},
        { ifMatch: "2", idempotencyKey: "confirm" },
      ),
    ).rejects.toMatchObject({ code: "DRAFT_VERSION_CONFLICT" });
    const [first, second] = await Promise.all([
      service.handle(
        actor,
        "cpConfirm",
        { draftId: draft.id },
        { version: 1, fields },
        {},
        { ifMatch: "1", idempotencyKey: "confirm" },
      ),
      service.handle(
        actor,
        "cpConfirm",
        { draftId: draft.id },
        { version: 1, fields },
        {},
        { ifMatch: "1", idempotencyKey: "confirm" },
      ),
    ]);
    expect(first).toEqual(second);
    expect(store.tables.tickets).toHaveLength(2);
  });
  it("starts the published business workflow exactly once after explicit confirmation", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    store.tables.bindings = [
      {
        id: "binding",
        project_id: "pay",
        ticket_type: "SOFTWARE_SUPPORT",
        active: true,
        template_version_id: "published",
        binding_version: 1,
      },
    ];
    const nodes = [
      { id: "start", kind: "start" },
      {
        id: "investigate",
        kind: "ai",
        name: "Investigate",
        config: { operation: "investigate" },
      },
      { id: "end", kind: "end" },
    ];
    store.tables.template_versions = [
      {
        id: "published",
        project_id: "pay",
        status: "PUBLISHED",
        definition: {
          nodes,
          edges: [
            { from: "start", to: "investigate" },
            { from: "investigate", to: "end" },
          ],
        },
      },
    ];
    store.tables.nodes = [
      {
        id: "node",
        template_version_id: "published",
        node_key: "investigate",
        name: "Investigate",
        kind: "ai",
        config: { operation: "investigate" },
      },
    ];
    await send(service, c);
    await service.processPending("tenant", "pay", provider());
    const draft = store.tables.cp_drafts![0]!;
    for (let attempt = 0; attempt < 2; attempt++) {
      await service.handle(
        actor,
        "cpConfirm",
        { draftId: draft.id },
        { version: 1, fields },
        {},
        { ifMatch: "1", idempotencyKey: "confirm" },
      );
    }
    expect(store.tables.instances).toHaveLength(1);
    expect(store.tables.attempts).toHaveLength(1);
    expect(store.tables.tickets!.at(-1)!.status).toBe("IN_PROGRESS");
    expect(
      store.tables.outbox!.filter(
        (row) =>
          (row.envelope as Row).event_type === "workflow.step.requested.v2",
      ),
    ).toHaveLength(1);
  });
  it("continues checkpoint erasure past previously erased conversations", async () => {
    const { service, store } = fixture();
    store.tables.cp_conversations = Array.from({ length: 7 }, (_, index) => ({
      id: "deleted-" + index,
      tenant_id: "tenant",
      project_id: "pay",
      owner_user_id: "employee",
      status: "DELETED",
      updated_at: "2000-01-01T00:00:00Z",
    }));
    store.tables.cp_audit = Array.from({ length: 5 }, (_, index) => ({
      conversation_id: "deleted-" + index,
      action_type: "conversation.ai-erased",
    }));
    const transport = provider();
    await service.processPending("tenant", "pay", transport);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      store.tables.cp_audit.filter(
        (row) => row.action_type === "conversation.ai-erased",
      ),
    ).toHaveLength(7);
  });
  it("rejects expired drafts and changed confirmation payloads", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    await send(service, c);
    await service.processPending("tenant", "pay", provider());
    const draft = store.tables.cp_drafts![0]!;
    await store.update(
      "cp_drafts",
      { id: draft.id },
      { expires_at: "2000-01-01T00:00:00Z" },
    );
    await expect(
      service.handle(
        actor,
        "cpConfirm",
        { draftId: draft.id },
        { version: 1, fields },
        {},
        { ifMatch: "1" },
      ),
    ).rejects.toMatchObject({ code: "DRAFT_EXPIRED" });
    expect(store.tables.tickets).toHaveLength(1);
  });
  it("deduplicates parallel worker delivery and rejects model-invented citations", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    await send(service, c);
    const adapter = provider({
      answer_kind: "evidence_guidance",
      citations: [{ evidence_id: "forged" }],
    });
    await Promise.all([
      service.processPending("tenant", "pay", adapter),
      service.processPending("tenant", "pay", adapter),
    ]);
    expect(store.tables.cp_messages).toHaveLength(1);
    expect(store.tables.cp_drafts).toBeUndefined();
    expect(store.tables.cp_runs![0]!.status).toBe("FAILED");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("does not publish completion after cancellation while the provider is running", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    const run = await send(service, c);
    let release!: (value: Response) => void;
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        started();
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }),
    );
    const work = service.processPending("tenant", "pay", {
      url: "http://ai.local/turns",
      token: "test",
    });
    await ready;
    await service.handle(actor, "cpCancel", { runId: run.id });
    release(
      new Response(
        JSON.stringify({
          contract_version: "employee-copilot.v1",
          run_id: run.id,
          answer_markdown: "No action",
          answer_kind: "clarification",
          citations: [],
        }),
      ),
    );
    await work;
    expect(store.tables.cp_messages).toHaveLength(1);
    expect(store.tables.cp_runs![0]!.status).toBe("CANCELLED");
  });
  it("archives a conversation and erases deleted content while retaining redacted audit lineage", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    await send(service, c);
    await service.processPending("tenant", "pay", provider());
    await service.handle(actor, "cpArchive", { conversationId: c.id });
    await expect(
      send(service, c, "hello", "archived-turn"),
    ).rejects.toMatchObject({ code: "CONVERSATION_ARCHIVED" });
    await service.handle(actor, "cpDelete", { conversationId: c.id });
    await expect(
      service.handle(actor, "cpConversation", { conversationId: c.id }),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      store.tables.cp_messages!.every(
        (m) => m.text === "" && m.answer === null,
      ),
    ).toBe(true);
    expect(JSON.stringify(store.tables.cp_audit)).not.toContain("payment-api");
  });
  it("records feedback without editing immutable answer content", async () => {
    const { service, store } = fixture(),
      c = await create(service);
    await send(service, c);
    await service.processPending("tenant", "pay", provider());
    const before = structuredClone(store.tables.cp_messages),
      answer = before!.at(-1)!;
    await service.handle(
      actor,
      "cpFeedback",
      { answerId: answer.id },
      { rating: "helpful" },
    );
    expect(store.tables.cp_feedback).toHaveLength(1);
    expect(store.tables.cp_messages).toEqual(before);
  });
  it("fails unavailable models clearly and permits a bounded retry of the same stored question", async () => {
    const { service, store } = fixture(),
      c = await create(service),
      run = await send(service, c);
    await service.processPending("tenant", "pay");
    expect(store.tables.cp_runs![0]!.error_code).toBe("MODEL_UNAVAILABLE");
    await service.handle(actor, "cpRetry", { runId: run.id });
    await service.processPending("tenant", "pay", provider());
    expect(store.tables.cp_messages).toHaveLength(2);
    expect(store.tables.cp_runs![0]!.status).toBe("COMPLETE");
  });
});
