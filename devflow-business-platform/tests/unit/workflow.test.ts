import { describe, expect, it } from "vitest";
import {
  WorkflowService,
  artifactHash,
} from "../../dist/workflow/workflow.service.js";
import {
  type WorkflowStore,
  type Ticket,
} from "../../dist/workflow/workflow.js";
import { transition } from "../../dist/workflow/workflow.js";
import type { Actor } from "../../dist/common.js";
import type { AiResult, Command } from "../../dist/contracts/legacy.js";
class MemoryStore implements WorkflowStore {
  tickets = new Map<string, Ticket>();
  events: Command[] = [];
  processed = new Set<string>();
  async create(t: Ticket, e: Command) {
    this.tickets.set(t.id, structuredClone(t));
    this.events.push(e);
  }
  async get(id: string) {
    return structuredClone(this.tickets.get(id) ?? null);
  }
  async list() {
    return [...this.tickets.values()].map(({ attempts, ...ticket }) => ({
      ...structuredClone(ticket),
      attemptCount: attempts.length,
    }));
  }
  async save(t: Ticket, version: number, e?: Command, p?: string) {
    if (this.tickets.get(t.id)?.version !== version) throw Error("concurrent");
    t.version++;
    this.tickets.set(t.id, structuredClone(t));
    if (e) this.events.push(e);
    if (p) this.processed.add(p);
  }
  async hasProcessed(id: string) {
    return this.processed.has(id);
  }
}
const requester: Actor = {
  userId: "requester",
  tenantId: "demo-tenant",
  projectIds: ["demo-sdlc"],
  role: "USER",
};
const reviewer: Actor = { ...requester, userId: "reviewer", role: "APPROVER" };
const input = {
  projectId: "demo-sdlc",
  type: "SOFTWARE_SUPPORT" as const,
  title: "Synthetic incident",
  description: "Deployment timeout",
};
async function setup() {
  const store = new MemoryStore();
  const service = new WorkflowService(store);
  const ticket = await service.create(requester, input, "corr-001");
  const result: AiResult = {
    contract_version: "ai-result.v1",
    tenant_id: ticket.tenantId,
    project_id: ticket.projectId,
    ticket_id: ticket.id,
    workflow_instance_id: ticket.workflowId,
    step_attempt_id: ticket.currentAttemptId,
    correlation_id: ticket.correlationId,
    result: {
      category: "SOFTWARE_SUPPORT",
      impact: "MEDIUM",
      urgency: "MEDIUM",
      missing_fields: [],
      summary: "mock",
      evidence_refs: ["synthetic:policy"],
    },
    documents: { input: "# Input", output: "# Output", review: "# Review" },
    prompt_version: "triage-prompt@1",
    model_id: "mock-classifier-v1",
  };
  await service.receiveResult(result);
  const current = await service.get(requester, ticket.id);
  const attempt = current.attempts[0]!;
  const decision = {
    stepAttemptId: attempt.id,
    expectedArtifactHash: attempt.artifactHash!,
    checklistVersion: 1,
    decision: "APPROVE" as const,
    checklistResults: {
      input_understood: true,
      evidence_verified: true,
      output_complete: true,
    },
    feedback: "",
  };
  return { store, service, ticket: current, result, attempt, decision };
}
describe("deterministic workflow and approval boundaries", () => {
  it("rejects illegal terminal transition", () =>
    expect(() => transition("CLOSED", "TRIAGE")).toThrow());
  it("rejects requester self approval without changing the pending attempt", async () => {
    const s = await setup();
    await expect(
      s.service.decide(requester, s.ticket.id, s.attempt.reviewId!, s.decision),
    ).rejects.toMatchObject({ code: "REVIEW_FORBIDDEN" });
    expect(
      (await s.service.get(requester, s.ticket.id)).attempts[0]!.state,
    ).toBe("WAITING_REVIEW");
  });
  it("atomically asks store for ticket and event", async () => {
    const s = await setup();
    expect(s.store.events[0]?.step_attempt_id).toBe(s.attempt.id);
  });
  it("denies cross project reads", async () => {
    const s = await setup();
    await expect(
      s.service.get({ ...requester, projectIds: ["other"] }, s.ticket.id),
    ).rejects.toThrow("Resource not found");
  });
  it("denies cross tenant reads", async () => {
    const s = await setup();
    await expect(
      s.service.get({ ...requester, tenantId: "other" }, s.ticket.id),
    ).rejects.toThrow();
  });
  it("denies incomplete checklist", async () => {
    const s = await setup();
    await expect(
      s.service.decide(reviewer, s.ticket.id, s.attempt.reviewId!, {
        ...s.decision,
        checklistResults: {
          ...s.decision.checklistResults,
          evidence_verified: false,
        },
      }),
    ).rejects.toThrow();
  });
  it("denies approvals outside an active project", async () => {
    const s = await setup();
    await expect(
      s.service.decide(
        { ...requester, projectIds: [] },
        s.ticket.id,
        s.attempt.reviewId!,
        s.decision,
      ),
    ).rejects.toThrow();
  });
  it("preserves old results on rework and rejects stale review", async () => {
    const s = await setup();
    const t = await s.service.decide(
      reviewer,
      s.ticket.id,
      s.attempt.reviewId!,
      {
        ...s.decision,
        decision: "REQUEST_REWORK",
        feedback: "Verify original log",
      },
    );
    expect(t.attempts).toHaveLength(2);
    expect(t.attempts[0]?.result).toEqual(s.result);
    expect(t.attempts[1]?.feedback).toBe("Verify original log");
    await expect(
      s.service.decide(reviewer, t.id, s.attempt.reviewId!, s.decision),
    ).rejects.toThrow();
  });
  it("requires feedback for rejection", async () => {
    const s = await setup();
    await expect(
      s.service.decide(reviewer, s.ticket.id, s.attempt.reviewId!, {
        ...s.decision,
        decision: "REJECT",
      }),
    ).rejects.toThrow();
  });
  it("rejects changed document hashes", async () => {
    const s = await setup();
    await expect(
      s.service.decide(reviewer, s.ticket.id, s.attempt.reviewId!, {
        ...s.decision,
        expectedArtifactHash: "sha256:wrong",
      }),
    ).rejects.toThrow();
  });
  it("handles identical callbacks without duplicate review", async () => {
    const s = await setup();
    await s.service.receiveResult(s.result);
    expect((await s.service.get(requester, s.ticket.id)).version).toBe(
      s.ticket.version,
    );
  });
  it("refuses changed immutable result", async () => {
    const s = await setup();
    await expect(
      s.service.receiveResult({
        ...s.result,
        documents: { ...s.result.documents, output: "changed" },
      }),
    ).rejects.toThrow();
  });
  it("completes approved workflow and absorbs message replay", async () => {
    const s = await setup();
    await s.service.decide(
      reviewer,
      s.ticket.id,
      s.attempt.reviewId!,
      s.decision,
    );
    const event = s.store.events.at(-1)!;
    await s.service.resume(event);
    await s.service.resume(event);
    expect((await s.service.get(requester, s.ticket.id)).status).toBe("CLOSED");
    expect(s.store.processed.size).toBe(1);
  });
  it("rejects resume before approval", async () => {
    const s = await setup();
    await expect(s.service.resume(s.store.events[0]!)).rejects.toThrow();
  });
  it("uses unambiguous content hashing", () =>
    expect(artifactHash({ input: "ab", output: "c", review: "" })).not.toEqual(
      artifactHash({ input: "a", output: "bc", review: "" }),
    ));
});
