import "reflect-metadata";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Module, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { raw } from "express";
import { createHash } from "node:crypto";
import { createDatabase } from "../../dist/database/database.js";
import { TypeOrmWorkspaceStore } from "../../dist/database/workspace-store.js";
import { WorkspaceService } from "../../dist/workspace/workspace.service.js";
import { workspaceRoutes } from "../../dist/contracts/workspace.js";
import { WorkspaceController } from "../../dist/api/workspace.controller.js";
import { WorkspaceInternalController } from "../../dist/api/workspace-internal.controller.js";
import { DB, CONFIG } from "../../dist/config.js";
import { setupSwagger } from "../../dist/api/openapi.js";
const url = process.env.V12_DATABASE_URL;
let app: INestApplication, base: string;
const db = url ? createDatabase(url) : null;
const tokens = {
  requester: "v12-test-requester-token",
  reviewer: "v12-test-reviewer-token",
  admin: "v12-test-administrator-token",
  support: "v12-test-support-token",
};
const headers = (role: keyof typeof tokens = "admin") => ({
  "Content-Type": "application/json",
  Authorization: "Bearer " + tokens[role],
  "Idempotency-Key": randomUUID(),
});
describe.runIf(!!url)("v12 HTTP contracts", () => {
  beforeAll(async () => {
    await db!.initialize();
    class TestModule {}
    Module({
      controllers: [WorkspaceController, WorkspaceInternalController],
      providers: [
        { provide: DB, useValue: db },
        {
          provide: CONFIG,
          useValue: {
            AUTH_MODE: "synthetic",
            DEV_REQUESTER_TOKEN: tokens.requester,
            DEV_REVIEWER_TOKEN: tokens.reviewer,
            DEV_ADMIN_TOKEN: tokens.admin,
            DEV_SUPPORT_TOKEN: tokens.support,
            INTERNAL_SERVICE_TOKEN: "v12-internal-service-test-token",
          },
        },
        {
          provide: WorkspaceService,
          useValue: new WorkspaceService(new TypeOrmWorkspaceStore(db!)),
        },
      ],
    })(TestModule);
    app = await NestFactory.create(TestModule, { logger: false });
    app.use(raw({ type: "application/octet-stream", limit: "10mb" }));
    setupSwagger(app);
    await app.listen(0, "127.0.0.1");
    base =
      "http://127.0.0.1:" + (app.getHttpServer().address() as AddressInfo).port;
  });
  afterAll(async () => {
    app?.getHttpServer().closeAllConnections();
    await app?.close();
    await db?.destroy();
  });
  it("documents every registered route without exposing credentials", async () => {
    const response = await fetch(base + "/openapi.json");
    expect(response.status).toBe(200);
    const doc = await response.json();
    for (const route of workspaceRoutes) {
      const path = "/api/v1/" + route.path.replace(/:([a-zA-Z]+)/g, "{$1}");
      expect(doc.paths[path]?.[route.method.toLowerCase()]?.operationId).toBe(
        "workspace-" + route.operation,
      );
    }
    for (const token of Object.values(tokens))
      expect(JSON.stringify(doc)).not.toContain(token);
  });
  it("requires identity, idempotency, strict bodies and project authority", async () => {
    expect((await fetch(base + "/api/v1/projects")).status).toBe(401);
    const list = await fetch(base + "/api/v1/projects", {
      headers: headers("requester"),
    });
    expect(list.status).toBe(200);
    expect((await list.json()).items.length).toBeGreaterThanOrEqual(2);
    const body = {
      type: "SOFTWARE_SUPPORT",
      title: "HTTP " + randomUUID(),
      description: "A test deployment needs an independent investigation.",
    };
    expect(
      (
        await fetch(base + "/api/v1/projects/project-pay/tickets", {
          method: "POST",
          headers: { ...headers("requester"), "Idempotency-Key": "" },
          body: JSON.stringify(body),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(base + "/api/v1/projects/project-pay/tickets", {
          method: "POST",
          headers: headers("requester"),
          body: JSON.stringify({ ...body, requesterId: "forged" }),
        })
      ).status,
    ).toBe(400);
    const created = await fetch(base + "/api/v1/projects/project-pay/tickets", {
      method: "POST",
      headers: headers("requester"),
      body: JSON.stringify(body),
    });
    expect(created.status).toBe(201);
    const t = await created.json();
    expect(t.requesterId).toBe("demo-requester");
    expect(t.tenantId).toBe("demo-tenant");
    const id = t.id;
    expect(
      (
        await fetch(base + "/api/v1/projects/project-city/tickets/" + id, {
          headers: headers("requester"),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await fetch(base + "/api/v1/projects/project-pay/connectors", {
          headers: headers("requester"),
        })
      ).status,
    ).toBe(200);
    const ticket = await fetch(
      base + "/api/v1/projects/project-pay/tickets/" + id,
      { headers: headers("requester") },
    );
    expect(ticket.headers.get("etag")).toBe('"1"');
    const evidence = await fetch(base + "/api/v1/tickets/" + id + "/evidence", {
      method: "POST",
      headers: headers("requester"),
      body: JSON.stringify({
        title: "Sanitized log",
        kind: "Log",
        classification: "SYNTHETIC",
        sizeBytes: 12,
        mediaType: "text/plain",
      }),
    });
    expect(evidence.status).toBe(201);
    const ev = await evidence.json();
    expect(ev.scanState).toBe("PENDING");
    const content = Buffer.from("test log 123");
    expect(
      (
        await fetch(base + ev.upload.url, {
          method: "PUT",
          headers: {
            Authorization: "Bearer " + tokens.requester,
            "Content-Type": "application/octet-stream",
          },
          body: content,
        })
      ).status,
    ).toBe(200);
    const complete = await fetch(
      base + "/api/v1/tickets/" + id + "/evidence/" + ev.id + "/complete",
      {
        method: "POST",
        headers: headers("requester"),
        body: JSON.stringify({
          contentHash:
            "sha256:" + createHash("sha256").update(content).digest("hex"),
        }),
      },
    );
    expect(complete.status).toBe(201);
    expect((await complete.json()).scanState).toBe("VERIFIED");
    const read = await fetch(
      base + "/api/v1/tickets/" + id + "/evidence/" + ev.id,
      { headers: headers("requester") },
    );
    expect(read.status).toBe(200);
    expect(await read.text()).toBe(content.toString());
  });
});
