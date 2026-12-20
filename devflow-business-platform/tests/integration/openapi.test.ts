import "reflect-metadata";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Module, RequestMethod, type INestApplication } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants.js";
import { NestFactory } from "@nestjs/core";
import { WorkflowService } from "../../dist/workflow/workflow.service.js";
import { BusinessController } from "../../dist/api/business.controller.js";
import { CONFIG, DB } from "../../dist/config.js";
import { setupSwagger } from "../../dist/api/openapi.js";

const requesterToken = "synthetic-swagger-requester";
const internalToken = "synthetic-swagger-internal-token";
let app: INestApplication;
let base: string;

beforeAll(async () => {
  class DocumentationModule {}
  Module({
    controllers: [BusinessController],
    providers: [
      { provide: WorkflowService, useValue: {} },
      {
        provide: DB,
        useValue: {
          getRepository: () => ({
            createQueryBuilder: () => ({
              limit() {
                return this;
              },
              innerJoin() {
                return this;
              },
              where() {
                return this;
              },
              andWhere() {
                return this;
              },
              select() {
                return this;
              },
              addSelect() {
                return this;
              },
              getRawMany: async () => [
                { projectId: "demo-sdlc", role: "REQUESTER" },
              ],
            }),
          }),
        },
      },
      {
        provide: CONFIG,
        useValue: {
          AUTH_MODE: "synthetic",
          NODE_ENV: "test",
          DEV_REQUESTER_TOKEN: requesterToken,
          DEV_REVIEWER_TOKEN: "synthetic-swagger-reviewer",
          INTERNAL_SERVICE_TOKEN: internalToken,
        },
      },
    ],
  })(DocumentationModule);
  app = await NestFactory.create(DocumentationModule, { logger: false });
  app.useGlobalFilters(new BoundaryFilter());
  setupSwagger(app);
  await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  app?.getHttpServer().closeAllConnections();
  await app?.close();
});

describe("Swagger HTTP documentation", () => {
  it("serves the UI and documents every controller route with resolved schemas", async () => {
    const ui = await fetch(`${base}/docs`);
    expect(ui.status).toBe(200);
    expect(await ui.text()).toContain("swagger-ui");
    expect((await fetch(`${base}/docs/swagger-ui-bundle.js`)).status).toBe(200);
    const response = await fetch(`${base}/openapi.json`);
    expect(response.status).toBe(200);
    const document = await response.json();
    const prototype = BusinessController.prototype;
    for (const name of Object.getOwnPropertyNames(prototype)) {
      const handler = Object.getOwnPropertyDescriptor(prototype, name)?.value;
      if (typeof handler !== "function") continue;
      const path: string | undefined = Reflect.getMetadata(
        PATH_METADATA,
        handler,
      );
      const method: RequestMethod | undefined = Reflect.getMetadata(
        METHOD_METADATA,
        handler,
      );
      if (path === undefined || method === undefined) continue;
      const url = "/" + path.replace(/:([^/]+)/g, "{$1}");
      const operation =
        document.paths[url][RequestMethod[method].toLowerCase()];
      expect(operation.summary).toBeTruthy();
      expect(operation.responses).toBeTruthy();
      if (url.includes("/health/") || url.includes("/auth/")) {
        expect(operation.security).toBeUndefined();
      } else {
        const scheme = url.startsWith("/internal/")
          ? "internalBearer"
          : "userBearer";
        expect(operation.security).toEqual([{ [scheme]: [] }]);
      }
    }
    const visit = (value: unknown): void => {
      if (!value || typeof value !== "object") return;
      if ("$ref" in value && typeof value.$ref === "string") {
        expect(value.$ref).toMatch(/^#\/components\/schemas\//);
        expect(
          document.components.schemas[value.$ref.split("/").at(-1)!],
        ).toBeDefined();
      }
      Object.values(value).forEach(visit);
    };
    visit(document);
    expect(document.paths["/api/v1/tickets"].post.requestBody.required).toBe(
      true,
    );
    expect(document.components.schemas.TicketInput.additionalProperties).toBe(
      false,
    );
    expect(JSON.stringify(document)).not.toContain(requesterToken);
    expect(JSON.stringify(document)).not.toContain(internalToken);
  });

  it("keeps health public and enforces distinct user and internal bearer tokens", async () => {
    expect((await fetch(`${base}/api/v1/health/live`)).status).toBe(200);
    expect((await fetch(`${base}/api/v1/session`)).status).toBe(401);
    const session = await fetch(`${base}/api/v1/session`, {
      headers: { Authorization: `Bearer ${requesterToken}` },
    });
    expect(session.status).toBe(200);
    expect((await session.json()).role).toBe("REQUESTER");
    for (const [token, status] of [
      [requesterToken, 401],
      [internalToken, 400],
    ] as const) {
      const result = await fetch(`${base}/internal/v1/ai/context`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      });
      expect(result.status).toBe(status);
    }
  });
});

import { BoundaryFilter } from "../../dist/api/boundary.filter.js";
