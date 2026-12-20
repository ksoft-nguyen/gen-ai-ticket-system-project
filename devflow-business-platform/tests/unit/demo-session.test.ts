import "reflect-metadata";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_PASSWORD } from "../../dist/api/identity.js";
import { BusinessController } from "../../dist/api/business.controller.js";
import { TypeOrmWorkspaceStore } from "../../dist/database/workspace-store.js";
import { workspaceRoutes } from "../../dist/contracts/workspace.js";
import { visibleToUser } from "../../dist/common.js";
import type { Config, Database } from "../../dist/config.js";
import type { WorkflowService } from "../../dist/workflow/workflow.service.js";

const cfg = {
  AUTH_MODE: "synthetic",
  NODE_ENV: "test",
  DEV_REQUESTER_TOKEN: "synthetic-local-user-one",
  DEV_REVIEWER_TOKEN: "synthetic-local-user-two",
  INTERNAL_SERVICE_TOKEN: "synthetic-service-only-token",
} as Config;
function controller(overrides: Partial<Config> = {}) {
  return new BusinessController({} as WorkflowService, {} as Database, {
    ...cfg,
    ...overrides,
  });
}
afterEach(() => vi.restoreAllMocks());
describe("Scoped local account access", () => {
  it("prefills a public demo account and requires a valid username/email and password", async () => {
    vi.spyOn(TypeOrmWorkspaceStore.prototype, "find").mockImplementation(
      async (table, where = {}) => {
        if (table === "users")
          return [
            {
              id: where.id,
              display_name:
                where.id === "demo-requester" ? "Alex Morgan" : "Taylor Chen",
            },
          ];
        if (table === "memberships")
          return where.user_id === "demo-requester"
            ? [{ project_id: "pay" }]
            : [];
        if (table === "projects") return [{ id: "pay" }];
        return [];
      },
    );
    const api = controller();
    expect(await api.demoAccounts()).toEqual({
      accounts: [
        {
          id: "demo-requester",
          username: "demo",
          email: "demo@devflow.test",
          displayName: "Alex Morgan",
          role: "REQUESTER",
        },
      ],
      demoCredentials: {
        identifier: "demo@devflow.test",
        password: DEMO_PASSWORD,
      },
    });
    for (const identifier of [
      "demo",
      "demo@devflow.test",
      " DEMO@DEVFLOW.TEST ",
      "demo-requester",
    ])
      expect(
        await api.passwordLogin({ identifier, password: DEMO_PASSWORD }),
      ).toEqual({ accessToken: cfg.DEV_REQUESTER_TOKEN });
    expect(JSON.stringify(await api.demoAccounts())).not.toContain(
      cfg.DEV_REQUESTER_TOKEN,
    );
    expect(JSON.stringify(await api.demoAccounts())).not.toContain(
      cfg.INTERNAL_SERVICE_TOKEN,
    );
    for (const body of [
      { accountId: "demo-requester" },
      { identifier: "demo", password: "incorrect-password" },
      { identifier: "demo", password: "" },
      { identifier: "demo", password: DEMO_PASSWORD + " " },
      { identifier: "taylor", password: DEMO_PASSWORD },
      { identifier: "ai-service", password: DEMO_PASSWORD },
      { identifier: "unknown@devflow.test", password: DEMO_PASSWORD },
      { identifier: "demo", password: DEMO_PASSWORD, role: "ADMIN" },
    ])
      await expect(api.passwordLogin(body)).rejects.toMatchObject({
        status: 401,
      });
  });
  it.each([
    { NODE_ENV: "production" as const },
    { AUTH_MODE: "oidc" as const },
  ])(
    "disables demo login outside local synthetic authentication: %j",
    async (overrides) => {
      const find = vi.spyOn(TypeOrmWorkspaceStore.prototype, "find");
      await expect(controller(overrides).demoAccounts()).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        controller(overrides).passwordLogin({
          identifier: "demo",
          password: DEMO_PASSWORD,
        }),
      ).rejects.toMatchObject({ status: 404 });
      expect(find).not.toHaveBeenCalled();
    },
  );
  it("does not prefill or authenticate inactive or unconfigured accounts", async () => {
    vi.spyOn(TypeOrmWorkspaceStore.prototype, "find").mockResolvedValue([]);
    const api = controller();
    expect(await api.demoAccounts()).toEqual({
      accounts: [],
      demoCredentials: null,
    });
    await expect(
      api.passwordLogin({ identifier: "demo", password: DEMO_PASSWORD }),
    ).rejects.toMatchObject({ status: 401 });
  });
  it("defines explicit roles for administrator-owned membership commands", () => {
    const schema = workspaceRoutes.find(
      (r) => r.operation === "membership",
    )!.schema;
    expect(schema.parse({ status: "ACTIVE" })).toEqual({
      status: "ACTIVE",
      role: "REQUESTER",
    });
    expect(schema.safeParse({ status: "ACTIVE", role: "ADMIN" }).success).toBe(
      true,
    );
  });
  it("translates historical human visibility roles but keeps explicit user restrictions", () => {
    expect(visibleToUser({ roles: ["TECH_LEAD"] }, "alex", "REQUESTER")).toBe(
      false,
    );
    expect(visibleToUser({ roles: ["TECH_LEAD"] }, "alex", "APPROVER")).toBe(
      true,
    );
    expect(
      visibleToUser({ roles: ["USER"], user_ids: ["taylor"] }, "alex"),
    ).toBe(false);
    expect(visibleToUser({ roles: [] }, "alex")).toBe(false);
    expect(visibleToUser({ roles: ["SERVICE"] }, "alex")).toBe(false);
  });
});
