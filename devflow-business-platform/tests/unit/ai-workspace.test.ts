import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  WorkspaceService,
  digest,
} from "../../dist/workspace/workspace.service.js";
import { type Row, type WorkspaceStore } from "../../dist/workspace/types.js";

class MemoryStore implements WorkspaceStore {
  tables: Record<string, Row[]> = {};
  async find(table: string, where: Row = {}) {
    return (this.tables[table] ?? [])
      .filter((r) => Object.entries(where).every(([k, v]) => r[k] === v))
      .map((r) => structuredClone(r));
  }
  async insert(table: string, value: Row) {
    const row = structuredClone(value);
    (this.tables[table] ??= []).push(row);
    return row;
  }
  async update(table: string, where: Row, changes: Row) {
    const result: Row[] = [];
    for (const r of this.tables[table] ?? [])
      if (Object.entries(where).every(([k, v]) => r[k] === v)) {
        Object.assign(r, changes);
        result.push(structuredClone(r));
      }
    return result;
  }
  async remove(table: string, where: Row) {
    this.tables[table] = (this.tables[table] ?? []).filter(
      (r) => !Object.entries(where).every(([k, v]) => r[k] === v),
    );
  }
  async transaction<T>(
    _scope: string,
    action: (store: WorkspaceStore) => Promise<T>,
  ): Promise<T> {
    const original = structuredClone(this.tables);
    try {
      return await action(this);
    } catch (error) {
      this.tables = original;
      throw error;
    }
  }
}
const actor = { userId: "requester", tenantId: "tenant" };
const reviewer = { userId: "reviewer", tenantId: "tenant" };
const markdownHash = (value: string) =>
  "sha256:" + createHash("sha256").update(value).digest("hex");
function missingInformationResult(base: Row): Row {
  const documents = {
    input: "Input snapshot",
    output: "Evidence-backed analysis",
    review: "Human review required",
  };
  return {
    contractVersion: "step-result.v2",
    operation: "investigate",
    inputHash: base.inputHash,
    executionMode: "SIMULATED",
    documents,
    citations: [],
    analysis: {
      contractVersion: "sdlc-analysis.v1",
      report: {
        business_decision: null,
        requires_human_review: true,
        summary: {
          missing_information: ["DNS resolution and read-only network checks"],
        },
        classification: { missing_fields: ["Pod logs and restart counts"] },
      },
      manifest: {
        attemptId: "attempt",
        inputHash: base.inputHash,
        files: {
          "Input.md": { contentHash: markdownHash(documents.input) },
          "Output.md": { contentHash: markdownHash(documents.output) },
          "Review-Package.md": { contentHash: markdownHash(documents.review) },
        },
      },
      provenance: {},
      usage: {},
      businessDecision: null,
    },
  };
}
async function acceptMissingInformation(
  service: WorkspaceService,
  store: MemoryStore,
  base: Row,
) {
  await store.update(
    "attempts",
    { id: "attempt" },
    { state: "RUNNING", result: null },
  );
  await store.update("steps", { id: "step" }, { state: "RUNNING" });
  await store.update("instances", { id: "instance" }, { status: "RUNNING" });
  await store.remove("reviews", { id: "review" });
  return service.receiveStepResult(
    "tenant",
    "project",
    "attempt",
    missingInformationResult(base),
  );
}
function fixture() {
  const store = new MemoryStore();
  const ticket = {
    id: "ticket",
    tenant_id: "tenant",
    project_id: "project",
    requester_id: "requester",
    type: "SOFTWARE_SUPPORT",
    title: "Payment API PostgreSQL timeout",
    description:
      "Investigate the UAT payment API timeout with approved evidence.",
    version: 1,
    status: "WAITING_REVIEW",
    correlation_id: "correlation",
  };
  const chunk = {
    id: "chunk",
    tenant_id: "tenant",
    project_id: "project",
    document_id: "document",
    document_version_id: "document-version",
    source_id: "source",
    chunk_sha256: "a".repeat(64),
    chunk_text: "Payment API PostgreSQL timeout investigation runbook",
    classification: "SYNTHETIC",
    visibility_scope: {},
    citation_locator: "runbook",
  };
  const result = {
    contractVersion: "step-result.v2",
    operation: "investigate",
    inputHash: "sha256:" + "b".repeat(64),
    executionMode: "SIMULATED",
    documents: {
      input: "Input",
      output: "Private frozen report",
      review: "Review",
    },
    citations: [],
    analysis: {
      contractVersion: "sdlc-analysis.v1",
      report: { business_decision: null, requires_human_review: true },
      manifest: {},
      provenance: {},
      usage: {},
      businessDecision: null,
    },
  };
  const attempt = {
    id: "attempt",
    workflow_id: "instance",
    step_id: "step",
    number: 1,
    state: "WAITING_REVIEW",
    operation: "investigate",
    feedback: "",
    input_hash: result.inputHash,
    input_snapshot: { ticket, knowledge: [chunk], evidence: [] },
    result,
  };
  store.tables = {
    projects: [
      { id: "project", tenant_id: "tenant", settings: {}, version: 1 },
    ],
    users: [
      { id: "requester", tenant_id: "tenant", status: "ACTIVE" },
      { id: "reviewer", tenant_id: "tenant", status: "ACTIVE" },
    ],
    memberships: [
      {
        project_id: "project",
        user_id: "requester",
        role: "REQUESTER",
        status: "ACTIVE",
      },
      {
        project_id: "project",
        user_id: "reviewer",
        role: "TECH_LEAD",
        status: "ACTIVE",
      },
    ],
    tickets: [
      ticket,
      {
        ...ticket,
        id: "private-same-project",
        requester_id: "other",
        title: "Private PostgreSQL timeout",
      },
      {
        ...ticket,
        id: "cross-project",
        project_id: "other",
        title: "Other project PostgreSQL timeout",
      },
    ],
    instances: [
      {
        id: "instance",
        ticket_id: "ticket",
        tenant_id: "tenant",
        project_id: "project",
        current_attempt_id: "attempt",
        current_step_id: "step",
        template_version_id: "template",
        status: "WAITING_REVIEW",
      },
    ],
    steps: [
      {
        id: "step",
        instance_id: "instance",
        node_id: "node",
        project_id: "project",
        current_attempt_id: "attempt",
        state: "WAITING_REVIEW",
        sequence_index: 0,
      },
    ],
    nodes: [
      {
        id: "node",
        name: "Investigate",
        kind: "ai",
        config: { operation: "investigate" },
      },
    ],
    attempts: [attempt],
    chunks: [chunk],
    retrievable: [chunk],
    documents: [{ id: "document", title: "Payment connectivity runbook" }],
    source_versions: [{ id: "source-version", source_version: "2" }],
    document_versions: [
      { id: "document-version", source_version_id: "source-version" },
    ],
    reviews: [
      {
        id: "review",
        tenant_id: "tenant",
        project_id: "project",
        attempt_id: "attempt",
        version: 1,
        status: "PENDING",
        requester_id: "requester",
        target_hash: digest(result),
        target_snapshot: result,
        checklist_version_id: "quality-v2",
        expected_role: "TECH_LEAD",
      },
    ],
    checklists: [
      {
        id: "quality-v2",
        criteria: [
          "answers_request",
          "evidence_verified",
          "uncertainty_clear",
          "action_safe",
        ],
      },
    ],
    artifacts: [
      {
        id: "artifact",
        attempt_id: "attempt",
        kind: "output",
        markdown: "Private frozen report",
      },
    ],
  };
  return { store, service: new WorkspaceService(store), result };
}
const checks = {
  answers_request: true,
  evidence_verified: true,
  uncertainty_clear: true,
  action_safe: true,
};
function decision(result: Row, kind = "APPROVE") {
  return {
    decision: kind,
    expectedRequestVersion: 1,
    expectedTargetHash: digest(result),
    checklistVersionId: "quality-v2",
    checklistResults: checks,
    feedback: "Inspect the missing DNS evidence before drawing a conclusion.",
    reasonCodes: ["INSUFFICIENT_EVIDENCE"],
  };
}

describe("AI workspace authority and recovery", () => {
  it("holds AI review until a requester supplies missing information, then resumes immutably", async () => {
    const { service, store, result } = fixture();
    const receipt = await acceptMissingInformation(service, store, result);
    const waiting = (await store.find("tickets", { id: "ticket" }))[0]!;
    expect(waiting.status).toBe("NEED_INFO");
    expect(
      (
        (await service.handle(reviewer, "review", {
          reviewId: (receipt as Row).reviewId,
        })) as Row
      ).capabilities,
    ).toMatchObject({
      canReview: false,
      canApprove: false,
      requiresRequesterClarification: true,
    });
    expect(
      (
        (await service.handle(reviewer, "ticketDetail", {
          projectId: "project",
          ticketId: "ticket",
        })) as Row
      ).capabilities,
    ).toMatchObject({ canClarify: false });
    await expect(
      service.handle(
        reviewer,
        "clarifyTicket",
        { ticketId: "ticket" },
        { message: "GitHub payments-service, read-only, seven days" },
        {},
        { ifMatch: '"2"', idempotencyKey: "reviewer-clarification" },
      ),
    ).rejects.toMatchObject({ code: "TICKET_WRITE_FORBIDDEN" });
    const resumed = (await service.handle(
      actor,
      "clarifyTicket",
      { ticketId: "ticket" },
      { message: "GitHub payments-service, read-only, seven days" },
      {},
      { ifMatch: '"2"', idempotencyKey: "requester-clarification" },
    )) as Row;
    const ticket = resumed.ticket as Row,
      attempts = await store.find("attempts", { workflow_id: "instance" }),
      reviews = await store.find("reviews", { attempt_id: "attempt" }),
      nextAttempt = attempts.find((attempt) => attempt.id !== "attempt")!;
    expect(ticket.status).toBe("IN_PROGRESS");
    expect(ticket.description).toContain("GitHub payments-service");
    expect(nextAttempt.state).toBe("QUEUED");
    expect(
      ((nextAttempt.input_snapshot as Row).ticket as Row).description,
    ).toContain("GitHub payments-service");
    expect(reviews[0]?.status).toBe("SUPERSEDED");
    expect((await store.find("activity")).at(-1)).toMatchObject({
      event_type: "Clarification submitted",
      details: { attemptId: nextAttempt.id },
    });
    await service.handle(
      actor,
      "clarifyTicket",
      { ticketId: "ticket" },
      { message: "GitHub payments-service, read-only, seven days" },
      {},
      { ifMatch: '"2"', idempotencyKey: "requester-clarification" },
    );
    expect(
      await store.find("attempts", { workflow_id: "instance" }),
    ).toHaveLength(2);
  });
  it("sets NEED_INFO when an accepted AI analysis reports missing fields", async () => {
    const { service, store, result } = fixture();
    await acceptMissingInformation(service, store, result);
    expect((await store.find("tickets", { id: "ticket" }))[0]?.status).toBe(
      "NEED_INFO",
    );
    expect((await store.find("instances", { id: "instance" }))[0]?.status).toBe(
      "WAITING_REVIEW",
    );
    expect(
      (await store.find("reviews", { attempt_id: "attempt" }))[0]?.status,
    ).toBe("PENDING");
  });
  it("keeps complete support intake reviewable when the report lists technical checks", async () => {
    const { service, store, result } = fixture();
    await store.update(
      "tickets",
      { id: "ticket" },
      {
        service: "payment-api",
        environment: "UAT",
        impact: "Release validation blocked",
      },
    );
    const attempt = (await store.find("attempts", { id: "attempt" }))[0]!,
      snapshot = attempt.input_snapshot as Row;
    await store.update(
      "attempts",
      { id: "attempt" },
      {
        input_snapshot: {
          ...snapshot,
          ticket: {
            ...(snapshot.ticket as Row),
            service: "payment-api",
            environment: "UAT",
            impact: "Release validation blocked",
          },
        },
      },
    );
    await acceptMissingInformation(service, store, result);
    expect((await store.find("tickets", { id: "ticket" }))[0]?.status).toBe(
      "WAITING_REVIEW",
    );
  });
  it("excludes private same-project and cross-project tickets from model context", async () => {
    const { service } = fixture();
    const task = await service.aiContext("tenant", "project", "attempt");
    expect(task.tenant_id).toBe("tenant");
    expect((task.similar_tickets as Row[]).map((t) => t.ticket_id)).toEqual([]);
    expect(
      (task.evidence as Row[]).find((e) => e.kind === "knowledge"),
    ).toMatchObject({
      source_version: "2",
      title: "Payment connectivity runbook",
    });
    expect(task.input_hash).toMatch(/^sha256:/);
    await expect(
      service.aiContext("tenant", "other", "attempt"),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.aiTool("tenant", "project", "attempt", "grant_admin_access"),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("denies context after the requester identity becomes inactive", async () => {
    const { service, store } = fixture();
    await store.update("users", { id: "requester" }, { status: "DISABLED" });
    await expect(
      service.aiContext("tenant", "project", "attempt"),
    ).rejects.toMatchObject({ code: "SCOPE_DENIED" });
  });
  it("redacts frozen reports and blocks approval after a publication is revoked", async () => {
    const { service, store, result } = fixture();
    store.tables.retrievable = [];
    const attempt = (await service.handle(actor, "attempt", {
      attemptId: "attempt",
    })) as Row;
    expect(attempt.result).toBeNull();
    expect(attempt.evidenceUnavailable).toBe(true);
    expect(attempt.artifacts).toEqual([]);
    expect(JSON.stringify(attempt)).not.toContain("Private frozen report");
    for (const operation of ["reviews", "dashboard"]) {
      const response = await service.handle(reviewer, operation, {
        projectId: "project",
      });
      expect(JSON.stringify(response)).not.toContain("Private frozen report");
    }
    await expect(
      service.handle(actor, "artifact", {
        attemptId: "attempt",
        kind: "output",
      }),
    ).rejects.toMatchObject({ status: 404 });
    const review = (await service.handle(reviewer, "review", {
      reviewId: "review",
    })) as Row;
    expect((review.capabilities as Row).canApprove).toBe(false);
    expect(JSON.stringify(review)).not.toContain("Private frozen report");
    await expect(
      service.handle(
        reviewer,
        "decision",
        { reviewId: "review" },
        decision(result),
        {},
        { idempotencyKey: "approve-stale" },
      ),
    ).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    expect(await store.find("decisions")).toEqual([]);
  });
  it("omits previous analysis after the requester's evidence authorization is withdrawn", async () => {
    const { service, store } = fixture();
    const previous = structuredClone(store.tables.attempts![0]!);
    previous.id = "previous";
    previous.number = 1;
    previous.result = {
      analysis: { report: { private_evidence: "withdrawn runbook" } },
    };
    store.tables.attempts!.push(previous);
    await store.update(
      "attempts",
      { id: "attempt" },
      { number: 2, result: null },
    );
    store.tables.retrievable = [];
    const task = await service.aiContext("tenant", "project", "attempt");
    expect(task.previous_analysis).toBeNull();
    expect(JSON.stringify(task)).not.toContain("withdrawn runbook");
  });
  it("pins rework knowledge to explicit user visibility even with shared roles", async () => {
    const { service, store, result } = fixture();
    const restricted = {
      ...store.tables.retrievable![0],
      id: "restricted",
      visibility_scope: { user_ids: ["reviewer"] },
    };
    store.tables.retrievable!.push(restricted);
    store.tables.chunks!.push(restricted);
    await service.handle(
      reviewer,
      "decision",
      { reviewId: "review" },
      decision(result, "REQUEST_REWORK"),
      {},
      { idempotencyKey: "scoped-rework" },
    );
    const next = (await store.find("attempts")).find(
      (a) => a.id !== "attempt",
    )!;
    expect(
      ((next.input_snapshot as Row).knowledge as Row[]).map((k) => k.id),
    ).toEqual(["chunk"]);
  });
  it("escalates after the configured rework limit without creating another AI attempt", async () => {
    const { service, store, result } = fixture();
    await store.update("attempts", { id: "attempt" }, { number: 3 });
    await service.handle(
      reviewer,
      "decision",
      { reviewId: "review" },
      decision(result, "REQUEST_REWORK"),
      {},
      { idempotencyKey: "third-rework" },
    );
    expect((await store.find("instances"))[0]?.status).toBe(
      "ESCALATED_TO_HUMAN",
    );
    expect((await store.find("tickets", { id: "ticket" }))[0]?.status).toBe(
      "NEEDS_HUMAN_REVIEW",
    );
    expect(await store.find("attempts")).toHaveLength(1);
  });
  it("records a bounded failure reason and absorbs duplicate failure callbacks", async () => {
    const { service, store, result } = fixture();
    await store.update(
      "attempts",
      { id: "attempt" },
      { result: null, state: "QUEUED" },
    );
    await service.failAiAttempt(
      "tenant",
      "project",
      "attempt",
      String(result.inputHash),
      "MODEL_UNAVAILABLE",
    );
    expect((await store.find("attempts"))[0]?.error_code).toBe(
      "MODEL_UNAVAILABLE",
    );
    expect((await store.find("tickets", { id: "ticket" }))[0]?.status).toBe(
      "NEEDS_HUMAN_REVIEW",
    );
    expect(
      await service.failAiAttempt(
        "tenant",
        "project",
        "attempt",
        String(result.inputHash),
        "MODEL_UNAVAILABLE",
      ),
    ).toEqual({ ignored: true });
    expect(await store.find("audit")).toHaveLength(1);
  });
  it("leaves AI work and its outbox record available to the broker publisher", async () => {
    const { service, store } = fixture();
    await store.update(
      "attempts",
      { id: "attempt" },
      { result: null, state: "QUEUED" },
    );
    await store.update("instances", { id: "instance" }, { status: "RUNNING" });
    store.tables.outbox = [
      {
        id: "event",
        published_at: null,
        envelope: {
          schema_version: "2.0",
          event_type: "workflow.step.requested.v2",
          tenant_id: "tenant",
          project_id: "project",
          payload: { operation: "investigate", attempt_id: "attempt" },
        },
      },
    ];
    await service.processPending("tenant", "project", "broker");
    expect((await store.find("attempts"))[0]?.state).toBe("QUEUED");
    expect((await store.find("outbox"))[0]?.published_at).toBeNull();
  });
});
