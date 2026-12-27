import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  WorkspaceService,
  digest,
} from "../../dist/workspace/workspace.service.js";
import { type Row } from "../../dist/workspace/types.js";
import { CopilotMemoryStore } from "../support/copilot-store.js";
class PlanStore extends CopilotMemoryStore {
  override async insert(table: string, value: Row) {
    return super.insert(table, {
      id: randomUUID(),
      version: 1,
      status: "PENDING",
      ...value,
    });
  }
}
const actor = (userId = "editor") => ({ userId, tenantId: "tenant" });
const content =
  "## Reviewed remediation\n\n1. Verify DNS without changing configuration.\n2. Request approval before a rollback.\n3. Record readiness results.";
function fixture() {
  const store = new PlanStore(),
    service = new WorkspaceService(store);
  store.tables.users = ["editor", "reviewer", "requester", "foreign"].map(
    (id) => ({ id, tenant_id: "tenant", status: "ACTIVE", display_name: id }),
  );
  store.tables.projects = [
    { id: "pay", tenant_id: "tenant" },
    { id: "city", tenant_id: "tenant" },
  ];
  store.tables.memberships = [
    { user_id: "editor", project_id: "pay", status: "ACTIVE", role: "ADMIN" },
    {
      user_id: "reviewer",
      project_id: "pay",
      status: "ACTIVE",
      role: "TECH_LEAD",
    },
    {
      user_id: "requester",
      project_id: "pay",
      status: "ACTIVE",
      role: "REQUESTER",
    },
    { user_id: "foreign", project_id: "city", status: "ACTIVE", role: "ADMIN" },
  ];
  store.tables.tickets = [
    {
      id: "ticket",
      tenant_id: "tenant",
      project_id: "pay",
      requester_id: "requester",
      status: "IN_PROGRESS",
      version: 1,
    },
  ];
  store.tables.instances = [
    {
      id: "instance",
      ticket_id: "ticket",
      tenant_id: "tenant",
      project_id: "pay",
      current_step_id: "step",
      status: "WAITING_REVIEW",
      version: 1,
    },
  ];
  store.tables.steps = [
    {
      id: "step",
      instance_id: "instance",
      current_attempt_id: "attempt",
      sequence_index: 0,
      state: "WAITING_REVIEW",
    },
  ];
  const result = {
    documents: {
      input: "Original input",
      output: "Original output",
      review: "Original package",
    },
    analysis: {
      report: {
        steps: [
          {
            description: "Verify network access",
            risk_level: "READ_ONLY",
            expected_result: "Authorized connectivity evidence",
          },
        ],
      },
    },
  };
  store.tables.attempts = [
    {
      id: "attempt",
      workflow_id: "instance",
      step_id: "step",
      state: "WAITING_REVIEW",
      number: 1,
      input_snapshot: { knowledge: [] },
      result,
    },
  ];
  store.tables.reviews = [
    {
      id: "review",
      tenant_id: "tenant",
      project_id: "pay",
      attempt_id: "attempt",
      status: "PENDING",
      version: 1,
      requester_id: "requester",
      expected_role: "TECH_LEAD",
      target_hash: digest(result),
      target_snapshot: result,
      checklist_version_id: "quality",
    },
  ];
  store.tables.checklists = [{ id: "quality", criteria: ["safe"] }];
  const read = (user = "editor") =>
    service.handle(actor(user), "attemptPlan", {
      attemptId: "attempt",
    }) as Promise<Row>;
  const save = (
    version = 0,
    key = randomUUID(),
    markdown = content,
    user = "editor",
  ) =>
    service.handle(
      actor(user),
      "reviseAttemptPlan",
      { attemptId: "attempt" },
      {
        expectedVersion: version,
        markdown,
        changeNote: "Add diagnostic and verification checks",
      },
      {},
      { idempotencyKey: key, ifMatch: String(version) },
    ) as Promise<Row>;
  const decide = (review: Row, user = "reviewer") =>
    service.handle(
      actor(user),
      "decision",
      { reviewId: review.id },
      {
        decision: "APPROVE",
        expectedRequestVersion: review.version,
        expectedTargetHash: review.target_hash,
        checklistVersionId: "quality",
        checklistResults: { safe: true },
        feedback: "Checked the reviewed plan",
      },
      {},
      { idempotencyKey: randomUUID() },
    ) as Promise<Row>;
  return { store, service, read, save, decide };
}
describe("Versioned human action plans", () => {
  it("derives a proposal and persists a new reviewed revision without altering AI results", async () => {
    const { store, read, save, decide } = fixture(),
      original = structuredClone(store.tables.attempts![0]!.result);
    expect(await read()).toMatchObject({
      version: 0,
      origin: "AI_PROPOSAL",
      editable: true,
    });
    expect((await read()).markdown).toContain("Verify network access");
    const revised = await save();
    expect(revised).toMatchObject({
      version: 1,
      origin: "HUMAN_REVISION",
      markdown: content,
    });
    expect(store.tables.attempts![0]!.result).toEqual(original);
    expect(store.tables.reviews![0]!.status).toBe("SUPERSEDED");
    const pending = store.tables.reviews!.find(
      (row) => row.status === "PENDING",
    )!;
    expect((pending.target_snapshot as Row).documents).toMatchObject({
      output: "Original output",
      plan: content,
    });
    await expect(decide(store.tables.reviews![0]!)).rejects.toMatchObject({
      code: "STALE_REVIEW_TARGET",
    });
    await expect(decide(pending, "editor")).rejects.toMatchObject({
      code: "REVIEW_FORBIDDEN",
    });
    await decide(pending, "reviewer");
    expect((await read()).editable).toBe(false);
    expect(store.tables.instances![0]!.status).toBe("COMPLETED");
    expect(store.tables.tickets![0]!.status).toBe("RESOLVED");
    expect(
      store.tables.activity!.filter((a) => a.event_type === "Ticket resolved"),
    ).toHaveLength(1);
    await expect(save(1)).rejects.toMatchObject({ code: "PLAN_LOCKED" });
  });
  it.each(["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED", "EXECUTED"])(
    "checks the access action after the final workflow review (%s)",
    async (state) => {
      const { store, decide } = fixture();
      const ticket = store.tables.tickets![0]!;
      ticket.type = "APPLICATION_ACCESS";
      store.tables.request_actions = [
        { id: "grant", ticket_id: ticket.id, state },
      ];
      await decide(store.tables.reviews![0]!);
      expect(store.tables.instances![0]!.status).toBe("COMPLETED");
      expect(ticket.status).toBe(
        state === "EXECUTED" ? "RESOLVED" : "IN_PROGRESS",
      );
      expect(
        store.tables.activity!.filter(
          (a) => a.event_type === "Ticket resolved",
        ),
      ).toHaveLength(state === "EXECUTED" ? 1 : 0);
    },
  );
  it("uses stable command keys and optimistic versions for concurrent edits", async () => {
    const { store, save } = fixture(),
      command = randomUUID();
    const first = await save(0, command);
    expect(await save(0, command)).toEqual(first);
    expect(store.tables.plan_revisions).toHaveLength(1);
    await expect(save(0, command, content + " altered")).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
    await expect(save(0)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    const settled = await Promise.allSettled([
      save(1, randomUUID(), content + "\nCheck A."),
      save(1, randomUUID(), content + "\nCheck B."),
    ]);
    expect(
      settled.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(store.tables.plan_revisions).toHaveLength(2);
  });
  it("restricts plan editing to support or administrators and rechecks evidence", async () => {
    const { store, read, save } = fixture();
    await expect(read("foreign")).rejects.toMatchObject({ status: 404 });
    expect((await read("requester")).editable).toBe(false);
    await expect(
      save(0, randomUUID(), content, "requester"),
    ).rejects.toMatchObject({ code: "PLAN_LOCKED" });
    store.tables.attempts![0]!.input_snapshot = {
      knowledge: [{ id: "withdrawn", chunk_sha256: "hash" }],
    };
    await expect(read()).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    await expect(save()).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
  });
  it("rechecks evidence authorization before returning a saved command replay", async () => {
    const { store, save } = fixture(),
      key = randomUUID();
    await save(0, key);
    store.tables.attempts![0]!.input_snapshot = {
      knowledge: [{ id: "withdrawn", chunk_sha256: "hash" }],
    };
    await expect(save(0, key)).rejects.toMatchObject({
      code: "SOURCE_UNAVAILABLE",
    });
    expect(store.tables.plan_revisions).toHaveLength(1);
  });
  it("rejects tampered hashes and lets the assigned user revise the plan", async () => {
    const { store, save, decide } = fixture();
    await save();
    const pending = store.tables.reviews!.find(
      (row) => row.status === "PENDING",
    )!;
    store.tables.plan_revisions![0]!.markdown =
      "Tampered plan text which was not reviewed";
    await expect(decide(pending)).rejects.toMatchObject({
      code: "STALE_REVIEW_TARGET",
    });
    store.tables.reviews!.find(
      (row) => row.status === "PENDING",
    )!.expected_user_id = "editor";
    await expect(
      save(1, randomUUID(), content + "\nMore checks."),
    ).resolves.toMatchObject({ version: 2 });
  });
});
