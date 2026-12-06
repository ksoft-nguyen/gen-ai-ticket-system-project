import {
  Controller,
  Post,
  Get,
  Req,
  Param,
  Body,
  Inject,
  UnauthorizedException,
  UseFilters,
} from "@nestjs/common";
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiBody,
  type SchemaObject,
} from "@nestjs/swagger";
import { type Request } from "express";
import { timingSafeEqual, createHmac } from "node:crypto";
import { z } from "zod";
import { workspaceStepResultSchema } from "../contracts/workspace.js";
import { WorkspaceService } from "../workspace/workspace.service.js";
import { object, rows, text, type Row } from "../workspace/types.js";
import { CONFIG, type Config } from "../config.js";
import { WorkspaceBoundary } from "./workspace.controller.js";
@Controller("internal/v2/projects/:projectId/attempts/:attemptId")
@ApiTags("Internal workspace v12")
@ApiBearerAuth("internalBearer")
@UseFilters(WorkspaceBoundary)
export class WorkspaceInternalController {
  constructor(
    @Inject(WorkspaceService) private readonly service: WorkspaceService,
    @Inject(CONFIG) private readonly cfg: Config,
  ) {}
  private authorize(req: Request, project: string) {
    const token = Buffer.from(
        req.headers.authorization?.replace(/^Bearer /, "") ?? "",
      ),
      expected = Buffer.from(this.cfg.INTERNAL_SERVICE_TOKEN);
    if (
      token.length !== expected.length ||
      !timingSafeEqual(token, expected) ||
      !(process.env.INTERNAL_ALLOWED_PROJECT_IDS ?? "demo-sdlc")
        .split(",")
        .includes(project)
    )
      throw new UnauthorizedException();
    return process.env.INTERNAL_TENANT_ID ?? "demo-tenant";
  }
  @Get("ai-context")
  async aiContext(
    @Req() req: Request,
    @Param("projectId") project: string,
    @Param("attemptId") attempt: string,
  ) {
    const task = await this.service.aiContext(
      this.authorize(req, project),
      project,
      attempt,
    );
    const claims = {
      tenantId: task.tenant_id,
      projectId: project,
      attemptId: attempt,
      inputHash: task.input_hash,
      expiresAt: Math.floor(Date.now() / 1000) + 300,
      evidenceIds: rows(task.evidence).map((e) => e.evidence_id),
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    task.scope_ref =
      payload +
      "." +
      createHmac("sha256", this.cfg.INTERNAL_SERVICE_TOKEN)
        .update(payload)
        .digest("hex");
    return task;
  }
  @Post("failures")
  failure(
    @Req() req: Request,
    @Param("projectId") project: string,
    @Param("attemptId") attempt: string,
    @Body() body: unknown,
  ) {
    const b = z
      .object({
        code: z.string().regex(/^[A-Z_]{1,80}$/),
        inputHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
      })
      .strict()
      .parse(body);
    return this.service.failAiAttempt(
      this.authorize(req, project),
      project,
      attempt,
      b.inputHash,
      b.code,
    );
  }
  @Get("context")
  @ApiOperation({ summary: "Read current v2 step input under service scope" })
  context(
    @Req() req: Request,
    @Param("projectId") project: string,
    @Param("attemptId") attempt: string,
  ) {
    return this.service.stepContext(
      this.authorize(req, project),
      project,
      attempt,
    );
  }
  @ApiBody({
    schema: z.toJSONSchema(workspaceStepResultSchema, {
      target: "openapi-3.0",
    }) as SchemaObject,
  })
  @Post("results")
  @ApiOperation({
    summary: "Accept immutable current v2 step artifacts for review",
  })
  result(
    @Req() req: Request,
    @Param("projectId") project: string,
    @Param("attemptId") attempt: string,
    @Body() body: unknown,
  ) {
    return this.service.receiveStepResult(
      this.authorize(req, project),
      project,
      attempt,
      workspaceStepResultSchema.parse(body),
    );
  }
}

@Controller("internal/v1/tools")
@ApiTags("Authorized AI read tools")
@ApiBearerAuth("internalBearer")
@UseFilters(WorkspaceBoundary)
export class AiToolsController {
  constructor(
    @Inject(WorkspaceService) private readonly service: WorkspaceService,
    @Inject(CONFIG) private readonly cfg: Config,
  ) {}
  private async read(req: Request, body: unknown, name: string): Promise<Row> {
    const b = z
      .object({
        projectId: z.string().min(1).max(200),
        attemptId: z.string().min(1).max(200),
        scopeRef: z.string().max(30000),
        query: z.string().max(4000).default(""),
      })
      .strict()
      .parse(body);
    const given = Buffer.from(
        req.headers.authorization?.replace(/^Bearer /, "") ?? "",
      ),
      expected = Buffer.from(this.cfg.INTERNAL_SERVICE_TOKEN);
    if (
      given.length !== expected.length ||
      !timingSafeEqual(given, expected) ||
      !(process.env.INTERNAL_ALLOWED_PROJECT_IDS ?? "demo-sdlc")
        .split(",")
        .includes(b.projectId)
    )
      throw new UnauthorizedException();
    try {
      const [payload, signature] = b.scopeRef.split(".");
      if (!payload || !signature) throw Error();
      const signed = createHmac("sha256", this.cfg.INTERNAL_SERVICE_TOKEN)
        .update(payload)
        .digest("hex");
      if (
        signature.length !== signed.length ||
        !timingSafeEqual(Buffer.from(signature), Buffer.from(signed))
      )
        throw Error();
      const claims = object(
        JSON.parse(Buffer.from(payload, "base64url").toString()),
      );
      if (
        Number(claims.expiresAt) < Date.now() / 1000 ||
        claims.projectId !== b.projectId ||
        claims.attemptId !== b.attemptId ||
        claims.tenantId !== (process.env.INTERNAL_TENANT_ID ?? "demo-tenant")
      )
        throw Error();
      const task = await this.service.aiContext(
        text(claims.tenantId),
        b.projectId,
        b.attemptId,
      );
      if (task.input_hash !== claims.inputHash) throw Error();
      return this.service.aiTool(
        text(claims.tenantId),
        b.projectId,
        b.attemptId,
        name,
      );
    } catch {
      throw new UnauthorizedException();
    }
  }
  @Post("tickets/context") context(@Req() r: Request, @Body() b: unknown) {
    return this.read(r, b, "get_ticket_context");
  }
  @Post("policies/query") policy(@Req() r: Request, @Body() b: unknown) {
    return this.read(r, b, "get_policy");
  }
  @Post("tickets/search") similar(@Req() r: Request, @Body() b: unknown) {
    return this.read(r, b, "search_similar_tickets");
  }
  @Post("assets/access-status") status(@Req() r: Request, @Body() b: unknown) {
    return this.read(r, b, "get_asset_or_access_status");
  }
  @Post("ownership/query") owner(@Req() r: Request, @Body() b: unknown) {
    return this.read(r, b, "get_service_owner");
  }
}
