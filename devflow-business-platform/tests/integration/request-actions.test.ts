import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createDatabase } from "../../dist/database/database.js";
import { TypeOrmWorkspaceStore } from "../../dist/database/workspace-store.js";
import { WorkspaceService } from "../../dist/workspace/workspace.service.js";
import { object, type Row } from "../../dist/workspace/types.js";

const url = process.env.V12_DATABASE_URL;
const db = url ? createDatabase(url) : null;
const store = db ? new TypeOrmWorkspaceStore(db) : null;
const projectId = "project-pay",
  owner = "task3-" + randomUUID();
const assetId = process.env.TASK3_TEST_ASSET_ID || projectId + ":laptop-01";
const call = (
  userId: string,
  op: string,
  params: Row,
  body: Row = {},
  headers: Row = {},
) =>
  new WorkspaceService(store!).handle(
    { userId, tenantId: "demo-tenant" },
    op,
    params,
    body,
    {},
    { idempotencyKey: randomUUID(), ...headers },
  ) as Promise<Row>;

describe.runIf(!!url)("PostgreSQL exact demo approval and execution", () => {
  beforeAll(async () => {
    await db!.initialize();
    await store!.insert("users", {
      id: owner,
      tenant_id: "demo-tenant",
      display_name: "Synthetic action test",
      identity_subject: owner,
      classification: "SYNTHETIC",
    });
    await store!.insert("memberships", {
      project_id: projectId,
      user_id: owner,
      role: "REQUESTER",
      status: "ACTIVE",
      version: 1,
    });
  });
  afterAll(async () => {
    await db?.destroy();
  });
  async function prepare(kind = "APPLICATION_ACCESS") {
    const ticket = await call(
      owner,
      "createTicket",
      { projectId },
      {
        type: kind,
        title: "Synthetic approval test",
        description:
          "Verify exact approved demo action with persisted business effects.",
      },
    );
    await call(
      "demo-admin",
      "patchTicket",
      { ticketId: ticket.id },
      { assigneeTeamId: "project-pay:team:0" },
      { ifMatch: String(ticket.version) },
    );
    let a = await call(
      owner,
      "requestCreate",
      { ticketId: ticket.id },
      {
        kind,
        ...(kind === "APPLICATION_ACCESS"
          ? {
              applicationId: projectId + ":app-git",
              accessRole: "read",
              scope: "repository/devflow",
            }
          : { assetId: assetId }),
        durationDays: 7,
        justification: "For the synthetic integration test",
      },
    );
    a = await call(
      owner,
      "requestSubmit",
      { requestActionId: a.id },
      {},
      { ifMatch: String(a.version) },
    );
    return { ticket, action: a };
  }
  const approve = (a: Row, headers: Row = {}) =>
    call(
      "demo-reviewer",
      "requestDecide",
      { requestActionId: a.id },
      {
        decision: "APPROVE",
        expectedVersion: a.version,
        expectedPayloadHash: object(a.revision).payload_hash,
        confirmExactPayload: true,
        feedback: "Verified exact target, scope and duration",
      },
      headers,
    );
  const execute = (a: Row, headers: Row = {}) =>
    call(
      "demo-support",
      "requestExecute",
      { requestActionId: a.id },
      { expectedPayloadHash: object(a.revision).payload_hash },
      headers,
    );

  it("denies same-project ticket and artifact paths to another requester", async () => {
    const { ticket } = await prepare();
    await expect(
      call("demo-qa", "ticketDetail", { projectId, ticketId: ticket.id }),
    ).rejects.toMatchObject({ status: 404 });
    const visible = await call("demo-qa", "tickets", { projectId });
    expect((visible.items as Row[]).some((t) => t.id === ticket.id)).toBe(
      false,
    );
  });
  it("blocks self approval through the service and directly in PostgreSQL", async () => {
    const { action: a } = await prepare();
    await expect(
      call(
        owner,
        "requestDecide",
        { requestActionId: a.id },
        {
          decision: "APPROVE",
          expectedVersion: a.version,
          expectedPayloadHash: object(a.revision).payload_hash,
          confirmExactPayload: true,
          feedback: "Attempt self approval",
        },
      ),
    ).rejects.toMatchObject({ code: "REVIEW_FORBIDDEN" });
    await expect(
      db!.query(
        "INSERT INTO business.request_action_approvals(id,revision_id,actor_id,decision,payload_hash) VALUES ($1,$2,$3,'APPROVE',$4)",
        [
          randomUUID(),
          object(a.revision).id,
          owner,
          object(a.revision).payload_hash,
        ],
      ),
    ).rejects.toThrow("Independent pending approval required");
    await expect(execute(a)).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });
  });
  it("persists exactly one grant across duplicate approval, fresh service instances and response-loss retries", async () => {
    const { action: pending } = await prepare(),
      approvalKey = randomUUID();
    const a = await approve(pending, { idempotencyKey: approvalKey });
    await approve(pending, { idempotencyKey: approvalKey });
    const results = await Promise.all([execute(a), execute(a)]);
    expect(results.every((result) => result.state === "EXECUTED")).toBe(true);
    const execution = object(results[0]!.execution);
    const grants = await store!.find("demo_grants", {
      execution_id: execution.id,
    });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      user_id: owner,
      application_id: projectId + ":app-git",
      access_role: "read",
      scope: "repository/devflow",
    });
    expect(
      await store!.find("request_executions", { action_id: a.id }),
    ).toHaveLength(1);
    expect(
      await store!.find("request_approvals", {
        revision_id: object(a.revision).id,
      }),
    ).toHaveLength(1);
    await expect(
      db!.query(
        "UPDATE business.request_action_approvals SET payload_hash='changed' WHERE id=$1",
        [object(a.approval).id],
      ),
    ).rejects.toThrow();
    await expect(
      db!.query(
        "INSERT INTO business.demo_access_grants(id,tenant_id,project_id,user_id,application_id,access_role,scope,expires_at,execution_id) VALUES ($1,'demo-tenant',$2,'demo-qa',$3,'read','repository/devflow',now()+interval '1 day',$4)",
        [randomUUID(), projectId, projectId + ":app-git", execution.id],
      ),
    ).rejects.toThrow("Execution scope mismatch");
  });
  it("allocates one real demo device and rejects a competing approved request", async () => {
    const { action: first } = await prepare("DEVICE_PROVISIONING"),
      { action: second } = await prepare("DEVICE_PROVISIONING");
    const a = await approve(first),
      b = await approve(second);
    const outcomes = await Promise.allSettled([execute(a), execute(b)]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect(
      await store!.find("demo_allocations", { asset_id: assetId }),
    ).toHaveLength(1);
    expect((await store!.find("demo_assets", { id: assetId }))[0]!.status).toBe(
      "ALLOCATED",
    );
  });
  it("supersedes approval when revised and refuses a stale payload", async () => {
    const a = await approve((await prepare()).action);
    const revised = await call(
      owner,
      "requestRevise",
      { requestActionId: a.id },
      {
        kind: "APPLICATION_ACCESS",
        applicationId: projectId + ":app-git",
        accessRole: "read",
        scope: "repository/devflow",
        durationDays: 8,
        justification: "A new duration requires a new independent decision",
      },
      { ifMatch: String(a.version) },
    );
    expect(revised.state).toBe("DRAFT");
    expect(revised.approval).toBeNull();
    await expect(execute(a)).rejects.toMatchObject({
      code: "STALE_REVIEW_TARGET",
    });
    await expect(execute(revised)).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });
    expect(
      await store!.find("request_executions", { action_id: a.id }),
    ).toHaveLength(0);
  });
});
