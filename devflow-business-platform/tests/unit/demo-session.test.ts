import "reflect-metadata";
import { afterEach, describe, expect, it, vi } from "vitest";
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
describe("Unified local account access", () => {
  it("lists only configured, active project members without credentials", async () => {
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
        { id: "demo-requester", displayName: "Alex Morgan", role: "USER" },
      ],
    });
    expect(await api.demoSession({ accountId: "demo-requester" })).toEqual({
      accessToken: cfg.DEV_REQUESTER_TOKEN,
    });
    for (const body of [
      { accountId: "demo-reviewer" },
      { accountId: "ai-service" },
      { accountId: "demo-requester", role: "ADMIN" },
    ])
      await expect(api.demoSession(body)).rejects.toMatchObject({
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
        controller(overrides).demoSession({ accountId: "demo-requester" }),
      ).rejects.toMatchObject({ status: 404 });
      expect(find).not.toHaveBeenCalled();
    },
  );
  it("defaults membership commands to User and rejects role escalation payloads", () => {
    const schema = workspaceRoutes.find(
      (r) => r.operation === "membership",
    )!.schema;
    expect(schema.parse({ status: "ACTIVE" })).toEqual({
      status: "ACTIVE",
      role: "USER",
    });
    expect(schema.safeParse({ status: "ACTIVE", role: "ADMIN" }).success).toBe(
      false,
    );
  });
  it("translates historical human visibility roles but keeps explicit user restrictions", () => {
    expect(visibleToUser({ roles: ["TECH_LEAD"] }, "alex")).toBe(true);
    expect(
      visibleToUser({ roles: ["USER"], user_ids: ["taylor"] }, "alex"),
    ).toBe(false);
    expect(visibleToUser({ roles: [] }, "alex")).toBe(false);
    expect(visibleToUser({ roles: ["SERVICE"] }, "alex")).toBe(false);
  });
});
