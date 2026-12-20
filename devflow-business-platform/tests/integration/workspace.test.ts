import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createDatabase,
  TypeOrmWorkflowStore,
} from "../../dist/database/database.js";
import { TypeOrmWorkspaceStore } from "../../dist/database/workspace-store.js";
import { WorkflowService } from "../../dist/workflow/workflow.service.js";
import { WorkspaceService } from "../../dist/workspace/workspace.service.js";
import { type Row, object, rows } from "../../dist/workspace/types.js";
import { randomUUID } from "node:crypto";
const url = process.env.V12_DATABASE_URL;
const db = url ? createDatabase(url) : null;
const store = db ? new TypeOrmWorkspaceStore(db) : null;
const service = store ? new WorkspaceService(store) : null;
const project = "project-pay",
  tenant = "demo-tenant";
const actors = {
  requester: { userId: "demo-requester", tenantId: tenant },
  reviewer: { userId: "demo-reviewer", tenantId: tenant },
  admin: { userId: "demo-admin", tenantId: tenant },
  support: { userId: "demo-support", tenantId: tenant },
};
const call = async (
  op: string,
  p: Row = {},
  b: Row = {},
  actor = actors.admin,
  extra: Row = {},
): Promise<Row> =>
  object(
    await service!.handle(
      actor,
      op,
      p,
      b,
      {},
      { idempotencyKey: randomUUID(), ...extra },
    ),
  );
const quality = {
  answers_request: true,
  evidence_verified: true,
  uncertainty_clear: true,
  action_safe: true,
};
async function pending(instanceId: unknown): Promise<Row> {
  const i = await call("instance", { instanceId }, {}, actors.requester);
  const step = rows(i.steps).find((s) => s.id === i.current_step_id)!;
  return (
    await store!.find("reviews", {
      attempt_id: step.current_attempt_id,
      status: "PENDING",
    })
  )[0]!;
}
async function decide(
  r: Row,
  decision = "APPROVE",
  actor = actors.reviewer,
  feedback = "Verified the exact proposal",
): Promise<Row> {
  return call(
    "decision",
    { reviewId: r.id },
    {
      decision,
      expectedRequestVersion: r.version,
      expectedTargetHash: r.target_hash,
      checklistVersionId: r.checklist_version_id,
      checklistResults: quality,
      feedback,
    },
    actor,
  );
}
describe.runIf(!!url)("v12 real PostgreSQL workspace", () => {
  beforeAll(async () => {
    await db!.initialize();
  });
  afterAll(async () => {
    await db!.destroy();
  });
  it("keeps tenant scope, idempotency and optimistic updates authoritative", async () => {
    const key = randomUUID(),
      body = {
        type: "SOFTWARE_SUPPORT",
        title: "Integration isolation " + key,
        description:
          "A sanitized deployment timeout needs a reviewed investigation.",
        expected: "Readiness returns HTTP 200",
      };
    const t = await call(
      "createTicket",
      { projectId: project },
      body,
      actors.requester,
      { idempotencyKey: key },
    );
    const duplicate = await call(
      "createTicket",
      { projectId: project },
      body,
      actors.requester,
      { idempotencyKey: key },
    );
    expect(duplicate.id).toBe(t.id);
    await expect(
      call(
        "createTicket",
        { projectId: project },
        { ...body, title: "changed" },
        actors.requester,
        { idempotencyKey: key },
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(
      service!.handle(
        { ...actors.requester, tenantId: "other-tenant" },
        "ticketDetail",
        { projectId: project, ticketId: t.id },
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      call(
        "patchTicket",
        { ticketId: t.id },
        { title: "changed" },
        actors.requester,
        { ifMatch: '"999"' },
      ),
    ).rejects.toMatchObject({ status: 412 });
    const patched = await call(
      "patchTicket",
      { ticketId: t.id },
      { title: "Reviewed intake" },
      actors.requester,
      { ifMatch: '"1"' },
    );
    expect(patched.version).toBe(2);
  });
  it("runs a pinned workflow with explicit user decisions, rework and immutable history", async () => {
    const t = await call(
      "createTicket",
      { projectId: project },
      {
        type: "SOFTWARE_SUPPORT",
        title: "Runtime " + randomUUID(),
        description:
          "Investigate a failing pipeline without assuming the root cause.",
        expected: "Deployment becomes healthy",
      },
      actors.requester,
    );
    const i = await call("start", { ticketId: t.id }, {}, actors.requester);
    await service!.processPending(tenant, project, "synthetic");
    let r = await pending(i.id);
    expect(
      (await call("review", { reviewId: r.id }, {}, actors.requester))
        .capabilities,
    ).toMatchObject({ canReview: false });
    const initial = await store!.find("artifacts", {
      attempt_id: r.attempt_id,
    });
    expect(initial).toHaveLength(3);
    await decide(
      r,
      "REQUEST_REWORK",
      actors.reviewer,
      "Verify endpoint ownership and cite evidence",
    );
    await service!.processPending(tenant, project, "synthetic");
    r = await pending(i.id);
    expect(
      await store!.find("artifacts", { attempt_id: initial[0]!.attempt_id }),
    ).toEqual(initial);
    const race = await Promise.allSettled([
      decide(r, "APPROVE", actors.reviewer),
      decide(r, "APPROVE", actors.reviewer),
    ]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (let n = 0; n < 8; n++) {
      await service!.processPending(tenant, project, "synthetic");
      const current = await call(
        "instance",
        { instanceId: i.id },
        {},
        actors.requester,
      );
      if (current.status === "COMPLETED") break;
      await decide(await pending(i.id));
    }
    expect(
      (await call("instance", { instanceId: i.id }, {}, actors.requester))
        .status,
    ).toBe("COMPLETED");
    expect(
      (
        await call(
          "ticketDetail",
          { projectId: project, ticketId: t.id },
          {},
          actors.requester,
        )
      ).status,
    ).toBe("RESOLVED");
    await expect(
      store!.update(
        "artifacts",
        { id: initial[0]!.id },
        { markdown: "tampered" },
      ),
    ).rejects.toBeTruthy();
    await expect(
      store!.remove("artifacts", { id: initial[0]!.id }),
    ).rejects.toBeTruthy();
    const connector = await call(
      "createConnector",
      { projectId: project },
      { provider: "JIRA", config: { jiraProjectKey: "PAY" } },
    );
    const approved = (
      await store!.find("attempts", { workflow_id: i.id })
    ).find((a) => a.state === "APPROVED")!;
    const artifacts = await store!.find("artifacts", {
      attempt_id: approved.id,
    });
    const draft = await call(
      "createDraft",
      { ticketId: t.id },
      {
        connectorId: connector.id,
        artifactIds: [artifacts[0]!.id],
        issueType: "Task",
        title: "Investigate deployment",
        description: "Reviewed follow-up",
      },
      actors.admin,
    );
    const review = await call(
      "reviewDraft",
      { revisionId: object(draft.current_revision).id },
      {},
      actors.admin,
    );
    await decide(review);
    await service!.processPending(tenant, project, "synthetic");
    const action = (
      await store!.find("actions", {
        draft_revision_id: object(draft.current_revision).id,
      })
    )[0]!;
    const detail = await call("draft", { draftId: draft.id });
    expect(rows(detail.actions).some((row) => row.id === action.id)).toBe(true);
    expect(
      rows(detail.review_requests).some((row) => row.id === review.id),
    ).toBe(true);
    const ticketView = await call("ticketDetail", {
      projectId: project,
      ticketId: t.id,
    });
    expect(
      rows(ticketView.jira_connectors).some((row) => row.id === connector.id),
    ).toBe(true);
    expect(JSON.stringify(ticketView.jira_connectors)).not.toContain(
      "secret_reference",
    );
    expect(action.state).toBe("SUCCEEDED");
    expect(object(action.result).simulated).toBe(true);
    expect(action.external_issue_key).toBeNull();
    await service!.processPending(tenant, project, "synthetic");
    expect(
      (await store!.find("actions", { id: action.id }))[0]!.attempt_count,
    ).toBe(1);
  }, 30000);
  it("publishes multiple knowledge documents, scopes search and revokes immediately", async () => {
    const source = await call(
      "createSource",
      { projectId: project },
      {
        name: "Runbooks " + randomUUID(),
        type: "Documentation",
        classification: "INTERNAL",
      },
    );
    const version = await call(
      "sourceVersion",
      { sourceId: source.id },
      {
        sourceVersion: "1",
        classification: "INTERNAL",
        processingAuthorized: true,
        manifest: {
          documents: [
            {
              externalKey: "a",
              title: "Timeout runbook",
              content: "Connection timeout investigate deployment readiness.",
              sourceUri: "synthetic://a",
            },
            {
              externalKey: "b",
              title: "Rollback runbook",
              content: "Rollback requires independent release approval.",
              sourceUri: "synthetic://b",
            },
          ],
        },
      },
    );
    await call("ingest", { versionId: version.id });
    await service!.processPending(tenant, project, "synthetic");
    const review = await call("reviewSource", { versionId: version.id });
    await decide(review);
    expect(
      await store!.find("document_versions", { source_version_id: version.id }),
    ).toHaveLength(2);
    const result = await call(
      "knowledgeSearch",
      { projectId: project },
      { query: "timeout", mode: "Keyword" },
      actors.requester,
    );
    expect(rows(result.items).some((r) => r.source_id === source.id)).toBe(
      true,
    );
    for (const hit of rows(result.items)) {
      expect(hit.document_version_id).toBeTruthy();
      const cited = await call(
        "documentVersion",
        { documentId: hit.document_id, versionId: hit.document_version_id },
        {},
        actors.requester,
      );
      expect(rows(cited.chunks).some((chunk) => chunk.id === hit.id)).toBe(
        true,
      );
    }
    await call(
      "revokeSource",
      { versionId: version.id },
      { reason: "Source authorization revoked" },
    );
    const revoked = await call(
      "knowledgeSearch",
      { projectId: project },
      { query: "timeout", mode: "Keyword" },
      actors.requester,
    );
    expect(rows(revoked.items).some((r) => r.source_id === source.id)).toBe(
      false,
    );
    await expect(
      call(
        "knowledgeSearch",
        { projectId: project },
        { query: "timeout", mode: "Vector" },
      ),
    ).rejects.toMatchObject({ code: "CAPABILITY_UNAVAILABLE" });
  }, 30000);
  it("clones drafts, validates graph semantics and requires independently reviewed publication", async () => {
    const template = (
      await store!.find("template_versions", {
        project_id: project,
        status: "PUBLISHED",
      })
    )[0]!;
    await expect(
      store!.insert("nodes", {
        id: randomUUID(),
        template_version_id: template.id,
        node_key: "bad",
        name: "bad",
        kind: "ai",
      }),
    ).rejects.toBeTruthy();
    const clone = await call(
      "cloneTemplate",
      { versionId: template.id },
      { version: "test-" + randomUUID() },
    );
    const review = await call("reviewTemplate", { versionId: clone.id });
    await expect(decide(review, "APPROVE", actors.admin)).rejects.toMatchObject(
      { code: "REVIEW_FORBIDDEN" },
    );
    await decide(review, "APPROVE", actors.reviewer);
    expect(
      (await store!.find("template_versions", { id: clone.id }))[0]!.status,
    ).toBe("PUBLISHED");
  });
  it("keeps legacy incident decisions readable through both API models", async () => {
    const legacy = new WorkflowService(new TypeOrmWorkflowStore(db!));
    const actor = {
      userId: "demo-requester",
      tenantId: tenant,
      projectIds: [project],
      role: "USER" as const,
    };
    const ticket = await legacy.create(
      actor,
      {
        projectId: project,
        type: "SOFTWARE_SUPPORT",
        title: "Legacy compatibility",
        description: "Legacy callers retain their result hashes and checklist.",
      },
      randomUUID(),
    );
    const result = {
      contract_version: "ai-result.v1" as const,
      tenant_id: tenant,
      project_id: project,
      ticket_id: ticket.id,
      workflow_instance_id: ticket.workflowId,
      step_attempt_id: ticket.currentAttemptId,
      correlation_id: ticket.correlationId,
      result: {
        category: "SOFTWARE_SUPPORT" as const,
        impact: "LOW" as const,
        urgency: "LOW" as const,
        missing_fields: [],
        summary: "Review required",
        evidence_refs: [],
      },
      documents: {
        input: "# Legacy input",
        output: "# Legacy output",
        review: "# Legacy review",
      },
      prompt_version: "triage-prompt@1" as const,
      model_id: "mock-classifier-v1" as const,
    };
    await legacy.receiveResult(result);
    const pending = (
      await store!.find("reviews", { attempt_id: ticket.currentAttemptId })
    )[0]!;
    expect(pending.checklist_version_id).toBe("legacy-quality-v1");
    await call(
      "decision",
      { reviewId: pending.id },
      {
        decision: "APPROVE",
        expectedRequestVersion: pending.version,
        expectedTargetHash: pending.target_hash,
        checklistVersionId: "legacy-quality-v1",
        checklistResults: {
          input_understood: true,
          evidence_verified: true,
          output_complete: true,
        },
        feedback: "Reviewed legacy evidence",
      },
      actors.reviewer,
    );
    const closed = await legacy.get(actor, ticket.id);
    expect(closed.status).toBe("CLOSED");
    expect(closed.attempts[0]!.artifactHash).toBe(pending.target_hash);
    expect(closed.attempts[0]!.decision?.checklistVersion).toBe(1);
  });
  it("grounds configured answer jobs in authorized source versions", async () => {
    const answering = new WorkspaceService(store!, { answerEnabled: true });
    const response = object(
      await answering.handle(
        actors.requester,
        "knowledgeAnswer",
        { projectId: project },
        { query: "PostgreSQL", mode: "Keyword" },
        {},
        { idempotencyKey: randomUUID() },
      ),
    );
    vi.stubGlobal("fetch", async (_url: unknown, init: { body?: string }) => {
      const request = JSON.parse(init.body!);
      return new Response(
        JSON.stringify({
          answer:
            "Check the documented connection settings; this is a hypothesis.",
          uncertainty: "Verify current deployment evidence",
          citations: [{ chunkId: request.evidence[0].id }],
        }),
        { status: 200 },
      );
    });
    try {
      await answering.processPending(tenant, project, "disabled", {
        url: "",
        answerUrl: "https://adapter.invalid/answer",
        token: "test-service-token",
      });
    } finally {
      vi.unstubAllGlobals();
    }
    const job = (await store!.find("jobs", { id: response.id }))[0]!;
    expect(job.state).toBe("SUCCEEDED");
    expect(rows(object(job.result).citations).length).toBeGreaterThan(0);
  });
});
