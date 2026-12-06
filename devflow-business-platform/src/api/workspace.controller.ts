import {
  Controller,
  Inject,
  Req,
  Res,
  Get,
  Param,
  Post,
  Put,
  Patch,
  Delete,
  HttpCode,
  Catch,
  UseFilters,
  UnauthorizedException,
  HttpException,
  type ExceptionFilter,
  type ArgumentsHost,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  type SchemaObject,
} from "@nestjs/swagger";
import { z, ZodError } from "zod";
import { type Request, type Response } from "express";
import { DomainError } from "../common.js";
import {
  workspaceRoutes,
  workspaceQuerySchema,
} from "../contracts/workspace.js";
import { WorkspaceService } from "../workspace/workspace.service.js";
import { CopilotService } from "../workspace/copilot.service.js";
import { type Row, type WorkspaceActor } from "../workspace/types.js";
import { TypeOrmWorkspaceStore } from "../database/workspace-store.js";
import {
  uploadEvidence,
  inspectEvidence,
  evidencePath,
} from "./evidence-storage.js";
import { readFile } from "node:fs/promises";
import { verifiedIdentity } from "./identity.js";
import { DB, CONFIG, type Database, type Config } from "../config.js";
@Catch(DomainError, ZodError, HttpException)
export class WorkspaceBoundary implements ExceptionFilter {
  catch(error: DomainError | ZodError | HttpException, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<Request>();
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(
        error instanceof DomainError
          ? error.status
          : error instanceof HttpException
            ? error.getStatus()
            : 400,
      )
      .json({
        error: {
          code:
            error instanceof DomainError
              ? error.code
              : error instanceof HttpException
                ? "HTTP_" + error.getStatus()
                : "INVALID_REQUEST",
          message:
            error instanceof DomainError || error instanceof HttpException
              ? error.message
              : "Request failed schema validation",
          correlationId: req.headers["x-correlation-id"] ?? null,
          retryable:
            error instanceof DomainError &&
            ["RATE_LIMITED", "MODEL_UNAVAILABLE", "CONCURRENT_CHANGE"].includes(
              error.code,
            ),
          ...(error instanceof DomainError && error.code === "RATE_LIMITED"
            ? { retryAfterSeconds: 60 }
            : {}),
        },
      });
  }
}
const preserveJson = new Set([
  "definition",
  "config",
  "position",
  "target_snapshot",
  "exact_payload",
  "payload",
  "input_snapshot",
  "result",
  "checklist_results",
  "manifest",
  "input",
  "settings",
  "details",
  "review_policy",
]);
function dto(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dto);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()),
        preserveJson.has(k) ? v : dto(v),
      ]),
    );
  return value;
}
@Controller("api/v1")
@ApiTags("Workspace v12")
@ApiBearerAuth("userBearer")
@UseFilters(WorkspaceBoundary)
export class WorkspaceController {
  constructor(
    @Inject(WorkspaceService) readonly workspace: WorkspaceService,
    @Inject(DB) readonly db: Database,
    @Inject(CONFIG) readonly cfg: Config,
  ) {}
  @ApiConsumes("application/octet-stream")
  @ApiBody({ schema: { type: "string", format: "binary" } })
  @Put("tickets/:ticketId/evidence/:evidenceId/content")
  @ApiOperation({ summary: "Upload scoped evidence content" })
  @ApiHeader({ name: "Content-Type", required: true })
  async upload(
    @Req() req: Request,
    @Param("ticketId") ticketId: string,
    @Param("evidenceId") evidenceId: string,
  ) {
    const actor = await this.identity(req);
    const metadata = (await this.workspace.handle(
      actor,
      "evidenceUploadIntent",
      { ticketId, evidenceId },
    )) as Row;
    if (!Buffer.isBuffer(req.body))
      throw new DomainError(
        "INVALID_MEDIA",
        "Use application/octet-stream",
        415,
      );
    await uploadEvidence(evidenceId, req.body, metadata);
    return { uploaded: true };
  }
  async identity(req: Request): Promise<WorkspaceActor> {
    try {
      const id = await verifiedIdentity(
        req.headers.authorization?.replace(/^Bearer /, "") ?? "",
        this.cfg,
      );
      const store = new TypeOrmWorkspaceStore(this.db);
      const users = await store.find(
        "users",
        id.userId
          ? { id: id.userId, tenant_id: id.tenantId }
          : { identity_subject: id.subject, tenant_id: id.tenantId },
      );
      if (!users[0] || users[0].status !== "ACTIVE")
        throw Error("Inactive identity");
      return { userId: String(users[0].id), tenantId: id.tenantId };
    } catch {
      throw new UnauthorizedException();
    }
  }
}
for (const route of workspaceRoutes) {
  const name = route.operation;
  Object.defineProperty(WorkspaceController.prototype, name, {
    value: async function (
      this: WorkspaceController,
      req: Request,
      res: Response,
    ) {
      const actor = await this.identity(req);
      const body = route.schema.parse(req.body ?? {}) as Row;
      const query = workspaceQuerySchema.parse(req.query) as Row;
      let inspection: Row | undefined;
      if (name === "completeEvidence") {
        const metadata = (await this.workspace.handle(
          actor,
          "evidenceUploadIntent",
          req.params,
        )) as Row;
        inspection = await inspectEvidence(
          String(req.params.evidenceId),
          metadata,
        );
      }
      const handler = name.startsWith("cp")
        ? new CopilotService(new TypeOrmWorkspaceStore(this.db), {
            enabled: process.env.COPILOT_ENABLED !== "false",
            providerConfigured: !!process.env.COPILOT_AI_URL,
            executionMode: ["mock", "SIMULATED"].includes(
              process.env.COPILOT_EXECUTION_MODE ?? "",
            )
              ? "SIMULATED"
              : ["openai", "LIVE"].includes(
                    process.env.COPILOT_EXECUTION_MODE ?? "",
                  )
                ? "LIVE"
                : "UNAVAILABLE",
          })
        : this.workspace;
      const result = await handler.handle(
        actor,
        name,
        req.params,
        body,
        query,
        {
          idempotencyKey: req.headers["idempotency-key"],
          ifMatch: req.headers["if-match"],
          correlationId: req.headers["x-correlation-id"],
          ...(inspection ? { inspection } : {}),
        },
      );
      if (
        name === "getEvidence" &&
        result &&
        typeof result === "object" &&
        (result as Row).storage_key
      ) {
        const metadata = result as Row;
        res
          .type(String(metadata.media_type))
          .setHeader("Content-Disposition", 'attachment; filename="evidence"');
        res.setHeader("Cache-Control", "private, no-store");
        res.send(await readFile(evidencePath(String(req.params.evidenceId))));
        return;
      }
      if (name === "getEvidence") {
        res.json(dto(result));
        return;
      }
      if (name === "artifact") {
        res
          .type("text/markdown")
          .setHeader("Cache-Control", "private, no-store");
        res.send(result);
        return;
      }
      if (result && typeof result === "object" && !Array.isArray(result)) {
        const record = result as Row;
        if (record.version || record.revision)
          res.setHeader(
            "ETag",
            '"' + String(record.revision ?? record.version) + '"',
          );
      }
      if (
        name.startsWith("cp") ||
        name === "attemptPlan" ||
        name === "reviseAttemptPlan"
      )
        res.setHeader("Cache-Control", "private, no-store");
      return dto(result);
    },
    writable: true,
    configurable: true,
  });
  const descriptor = Object.getOwnPropertyDescriptor(
    WorkspaceController.prototype,
    name,
  )!;
  ({ GET: Get, POST: Post, PUT: Put, PATCH: Patch, DELETE: Delete })[
    route.method
  ](route.path)(WorkspaceController.prototype, name, descriptor);
  Req()(WorkspaceController.prototype, name, 0);
  Res({ passthrough: !["getEvidence", "artifact"].includes(name) })(
    WorkspaceController.prototype,
    name,
    1,
  );
  ApiOperation({
    summary: name.replace(/[A-Z]/g, (c) => " " + c.toLowerCase()),
    operationId: "workspace-" + name,
  })(WorkspaceController.prototype, name, descriptor);
  ApiResponse({
    status: route.status ?? (route.method === "POST" ? 201 : 200),
    description:
      "Scoped workspace result; paginated collections return items and page",
  })(WorkspaceController.prototype, name, descriptor);
  if (route.status)
    HttpCode(route.status)(WorkspaceController.prototype, name, descriptor);
  if (route.method !== "GET")
    ApiBody({
      schema: z.toJSONSchema(route.schema, {
        target: "openapi-3.0",
      }) as SchemaObject,
    })(WorkspaceController.prototype, name, descriptor);
  for (const match of route.path.matchAll(/:([a-zA-Z]+)/g))
    ApiParam({ name: match[1]!, type: String })(
      WorkspaceController.prototype,
      name,
      descriptor,
    );
  if (!["GET"].includes(route.method))
    ApiHeader({ name: "Idempotency-Key", required: true })(
      WorkspaceController.prototype,
      name,
      descriptor,
    );
}
