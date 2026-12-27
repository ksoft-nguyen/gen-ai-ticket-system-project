import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { WorkspaceService } from "../../dist/workspace/workspace.service.js";
import { object, type Row } from "../../dist/workspace/types.js";
import { CopilotMemoryStore } from "../support/copilot-store.js";

function fixture() {
  const store = new CopilotMemoryStore(),
    service = new WorkspaceService(store);
  const roles = {
    employee: "REQUESTER",
    other: "REQUESTER",
    support: "SUPPORT_ENGINEER",
    unassigned: "SUPPORT_ENGINEER",
    approver: "APPROVER",
    admin: "ADMIN",
  };
  store.tables.users = Object.keys(roles).map((id) => ({
    id,
    tenant_id: "tenant",
    status: "ACTIVE",
  }));
  store.tables.projects = [{ id: "project", tenant_id: "tenant" }];
  store.tables.memberships = Object.entries(roles).map(([user_id, role]) => ({
    user_id,
    role,
    project_id: "project",
    status: "ACTIVE",
  }));
  store.tables.teams = [
    { id: "team", tenant_id: "tenant", project_id: "project" },
  ];
  store.tables.team_members = [{ team_id: "team", user_id: "support" }];
  store.tables.tickets = [
    { id: "access", type: "APPLICATION_ACCESS", requester_id: "employee" },
    { id: "device", type: "DEVICE_PROVISIONING", requester_id: "employee" },
    { id: "other-device", type: "DEVICE_PROVISIONING", requester_id: "other" },
  ].map((t) => ({
    ...t,
    tenant_id: "tenant",
    project_id: "project",
    assignee_team_id: "team",
    status: "OPEN",
    version: 1,
  }));
  store.tables.demo_applications = [
    {
      id: "git",
      tenant_id: "tenant",
      project_id: "project",
      name: "Demo Git",
      allowed_roles: ["read"],
      allowed_scopes: ["repository/devflow"],
      max_duration_days: 30,
    },
  ];
  store.tables.demo_assets = [
    {
      id: "laptop",
      tenant_id: "tenant",
      project_id: "project",
      model: "Demo laptop",
      status: "AVAILABLE",
    },
  ];
  const call = (
    user: string,
    op: string,
    params: Row = {},
    body: Row = {},
    headers: Row = {},
  ) =>
    service.handle(
      { userId: user, tenantId: "tenant" },
      op,
      params,
      body,
      {},
      { idempotencyKey: randomUUID(), ...headers },
    ) as Promise<Row>;
  const create = (ticketId = "access", body: Row = {}) =>
    call(
      "employee",
      "requestCreate",
      { ticketId },
      {
        ...(ticketId === "access"
          ? {
              kind: "APPLICATION_ACCESS",
              applicationId: "git",
              accessRole: "read",
              scope: "repository/devflow",
            }
          : { kind: "DEVICE_PROVISIONING", assetId: "laptop" }),
        durationDays: 7,
        justification: "Required for the synthetic engineering task",
        ...body,
      },
    );
  const submit = (a: Row) =>
    call(
      "employee",
      "requestSubmit",
      { requestActionId: a.id },
      {},
      { ifMatch: String(a.version) },
    );
  const decide = (
    a: Row,
    user = "approver",
    decision = "APPROVE",
    headers: Row = {},
  ) =>
    call(
      user,
      "requestDecide",
      { requestActionId: a.id },
      {
        decision,
        expectedVersion: a.version,
        expectedPayloadHash: object(a.revision).payload_hash,
        confirmExactPayload: true,
        feedback: "Verified exact demo request",
      },
      headers,
    );
  const execute = (a: Row, headers: Row = {}) =>
    call(
      "support",
      "requestExecute",
      { requestActionId: a.id },
      { expectedPayloadHash: object(a.revision).payload_hash },
      headers,
    );
  return { store, service, call, create, submit, decide, execute };
}

describe("Ticket authorization and exact demo action approval", () => {
  it("filters same-project tickets by owner and assigned support team", async () => {
    const { call } = fixture();
    expect(
      (await call("employee", "tickets", { projectId: "project" })).items,
    ).toHaveLength(2);
    await expect(
      call("employee", "ticketDetail", {
        projectId: "project",
        ticketId: "other-device",
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      (await call("support", "tickets", { projectId: "project" })).items,
    ).toHaveLength(3);
    expect(
      (await call("unassigned", "tickets", { projectId: "project" })).items,
    ).toHaveLength(0);
    await expect(
      call(
        "employee",
        "membership",
        { projectId: "project", userId: "employee" },
        { role: "ADMIN", status: "ACTIVE" },
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      call("employee", "auditExport", { projectId: "project" }),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("does not disclose request actions through an indirect same-project ID", async () => {
    const { call, create } = fixture(),
      a = await create();
    await expect(
      call(
        "other",
        "requestRevise",
        { requestActionId: a.id },
        {},
        { ifMatch: String(a.version) },
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      call("other", "requestActions", { ticketId: "access" }),
    ).rejects.toMatchObject({ status: 404 });
  });
  it.each(["employee", "support"])(
    "blocks %s from approving their own request or draft",
    async (user) => {
      const { call, create, submit, decide, store } = fixture();
      let a = await create();
      if (user === "support")
        a = await call(
          "support",
          "requestRevise",
          { requestActionId: a.id },
          {
            kind: "APPLICATION_ACCESS",
            applicationId: "git",
            accessRole: "read",
            scope: "repository/devflow",
            durationDays: 7,
            justification: "Revised by assigned support engineer",
          },
          { ifMatch: String(a.version) },
        );
      a = await submit(a);
      await expect(decide(a, user)).rejects.toMatchObject({
        code: "REVIEW_FORBIDDEN",
      });
      expect(store.tables.request_approvals ?? []).toHaveLength(0);
      expect(store.tables.demo_grants ?? []).toHaveLength(0);
    },
  );
  it("requires an independent approver even when the requester is an administrator", async () => {
    const { store, create, submit, decide } = fixture();
    store.tables.memberships!.find((m) => m.user_id === "employee")!.role =
      "ADMIN";
    const a = await submit(await create());
    await expect(decide(a, "employee")).rejects.toMatchObject({
      code: "REVIEW_FORBIDDEN",
    });
  });
  it("requires an assigned team even when the executor owns the ticket", async () => {
    const { store, call, decide } = fixture();
    const ticket = store.tables.tickets!.find((t) => t.id === "access")!;
    ticket.requester_id = "support";
    ticket.assignee_team_id = null;
    let action = await call(
      "support",
      "requestCreate",
      { ticketId: "access" },
      {
        kind: "APPLICATION_ACCESS",
        applicationId: "git",
        accessRole: "read",
        scope: "repository/devflow",
        durationDays: 7,
        justification: "Own request still requires an assigned executor",
      },
    );
    action = await call(
      "support",
      "requestSubmit",
      { requestActionId: action.id },
      {},
      {
        ifMatch: String(action.version),
      },
    );
    action = await decide(action);
    const ownView = (
      await call("support", "requestActions", { ticketId: "access" })
    ).items as Row[];
    expect(object(ownView[0]!.capabilities).canExecute).toBe(false);
    await expect(
      call(
        "support",
        "requestExecute",
        { requestActionId: action.id },
        {
          expectedPayloadHash: object(action.revision).payload_hash,
        },
      ),
    ).rejects.toMatchObject({ code: "EXECUTION_FORBIDDEN", status: 403 });
    expect(store.tables.request_executions ?? []).toHaveLength(0);
  });
  it("creates one real demo grant after approval across approval and execution retries", async () => {
    const { create, submit, decide, execute, store } = fixture();
    const pending = await submit(await create());
    await expect(execute(pending)).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });
    const approvalKey = randomUUID(),
      approved = await decide(pending, "approver", "APPROVE", {
        idempotencyKey: approvalKey,
      });
    await decide(pending, "approver", "APPROVE", {
      idempotencyKey: approvalKey,
    });
    const executionKey = randomUUID();
    const outcomes = await Promise.all([
      execute(approved, { idempotencyKey: executionKey }),
      execute(approved, { idempotencyKey: executionKey }),
      execute(approved),
    ]);
    expect(outcomes.every((a) => a.state === "EXECUTED")).toBe(true);
    expect(store.tables.request_approvals).toHaveLength(1);
    expect(store.tables.request_executions).toHaveLength(1);
    expect(store.tables.demo_grants).toHaveLength(1);
    expect(store.tables.demo_grants![0]).toMatchObject({
      user_id: "employee",
      application_id: "git",
      access_role: "read",
      scope: "repository/devflow",
    });
    expect(
      store.tables.audit!.filter((a) => a.action === "Demo action executed"),
    ).toHaveLength(1);
  });
  it("resolves only after execution and keeps a single permission-scoped history entry", async () => {
    const { service, call, create, submit, decide, execute, store } = fixture();
    const history = async (userId: string) =>
      (
        (await service.handle(
          { userId, tenantId: "tenant" },
          "tickets",
          { projectId: "project" },
          {},
          { status: "SUCCESSFUL" },
        )) as Row
      ).items;
    const approved = await decide(await submit(await create()));
    expect(await history("employee")).toEqual([]);
    await execute(approved);
    await execute(approved);
    expect(await history("employee")).toEqual([
      expect.objectContaining({
        id: "access",
        status: "RESOLVED",
        version: 2,
        workflow_id: null,
      }),
    ]);
    expect(await history("other")).toEqual([]);
    expect(await history("unassigned")).toEqual([]);
    expect(await history("admin")).toHaveLength(1);
    expect(
      store.tables.activity!.filter((a) => a.event_type === "Ticket resolved"),
    ).toHaveLength(1);
    expect(
      store.tables.audit!.filter((a) => a.action === "Ticket resolved"),
    ).toHaveLength(1);
    const detail = await call("employee", "ticketDetail", {
      projectId: "project",
      ticketId: "access",
    });
    expect(detail.capabilities).toMatchObject({
      canStartWorkflow: false,
      canEditDraft: false,
      canPrepareRequestAction: false,
    });
    await expect(create()).rejects.toMatchObject({ code: "TICKET_CLOSED" });
    await expect(
      call("employee", "start", { ticketId: "access" }),
    ).rejects.toMatchObject({ code: "TICKET_CLOSED" });
  });
  it("waits for every requested action before resolving", async () => {
    const { create, submit, decide, execute, store } = fixture();
    store.tables.demo_applications![0]!.allowed_roles = ["read", "write"];
    const first = await decide(await submit(await create()));
    const second = await decide(
      await submit(await create("access", { accessRole: "write" })),
    );
    await execute(first);
    expect(store.tables.tickets![0]!.status).not.toBe("RESOLVED");
    await execute(second);
    expect(store.tables.tickets![0]!.status).toBe("RESOLVED");
  });
  it("does not finish an active workflow when its action is executed", async () => {
    const { create, submit, decide, execute, store } = fixture();
    store.tables.instances = [
      { id: "flow", ticket_id: "access", status: "WAITING_REVIEW" },
    ];
    store.tables.tickets![0]!.status = "WAITING_REVIEW";
    await execute(await decide(await submit(await create())));
    expect(store.tables.tickets![0]!.status).toBe("WAITING_REVIEW");
    expect(
      store.tables.activity!.some((a) => a.event_type === "Ticket resolved"),
    ).toBe(false);
  });
  it("resolves the device ticket after its allocation", async () => {
    const { create, submit, decide, execute, store } = fixture();
    await execute(await decide(await submit(await create("device"))));
    expect(store.tables.tickets!.find((t) => t.id === "device")!.status).toBe(
      "RESOLVED",
    );
  });
  it("persists one device allocation and prevents a second request taking that device", async () => {
    const { create, submit, decide, execute, store } = fixture();
    const first = await submit(await create("device")),
      second = await submit(await create("device"));
    const a = await decide(first),
      b = await decide(second);
    const outcomes = await Promise.allSettled([execute(a), execute(b)]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect(store.tables.demo_allocations).toHaveLength(1);
    expect(store.tables.request_executions).toHaveLength(1);
    expect(store.tables.demo_assets![0]!.status).toBe("ALLOCATED");
  });
  it("invalidates approval when the payload is revised and rejects execution with its old hash", async () => {
    const { create, submit, decide, execute, call, store } = fixture();
    const a = await decide(await submit(await create()));
    const revised = await call(
      "employee",
      "requestRevise",
      { requestActionId: a.id },
      {
        kind: "APPLICATION_ACCESS",
        applicationId: "git",
        accessRole: "read",
        scope: "repository/devflow",
        durationDays: 8,
        justification: "Updated duration requires another approval",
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
    expect(store.tables.demo_grants ?? []).toHaveLength(0);
  });
  it("rechecks approver authority and expiry at execution time", async () => {
    const { create, submit, decide, execute, store } = fixture();
    const approved = await decide(await submit(await create()));
    const member = store.tables.memberships!.find(
      (m) => m.user_id === "approver",
    )!;
    member.role = "REQUESTER";
    await expect(execute(approved)).rejects.toMatchObject({
      code: "APPROVAL_REVOKED",
    });
    member.role = "APPROVER";
    store.tables.request_approvals![0]!.expires_at = "2020-01-01T00:00:00Z";
    await expect(execute(approved)).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });
    expect(store.tables.demo_grants ?? []).toHaveLength(0);
  });
  it("rejects out-of-policy roles and caller-supplied beneficiary identities", async () => {
    const { create, store } = fixture();
    await expect(
      create("access", { accessRole: "admin" }),
    ).rejects.toMatchObject({ code: "REQUEST_POLICY_DENIED" });
    await expect(
      create("access", { beneficiaryId: "other" }),
    ).rejects.toThrow();
    expect(store.tables.request_actions ?? []).toHaveLength(0);
  });
  it("keeps rejected actions without a business effect", async () => {
    const { create, submit, decide, execute, store } = fixture();
    const rejected = await decide(
      await submit(await create()),
      "approver",
      "REJECT",
    );
    expect(rejected.state).toBe("REJECTED");
    await expect(execute(rejected)).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });
    expect(store.tables.request_executions ?? []).toHaveLength(0);
  });
});
