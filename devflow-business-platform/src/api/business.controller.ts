import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  Controller,
  Header,
  NotFoundException,
  HttpCode,
  Get,
  Post,
  Body,
  Param,
  Req,
  Res,
  Inject,
  UnauthorizedException,
  ServiceUnavailableException,
  Optional,
} from "@nestjs/common";
import { type Request, type Response } from "express";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { apiError, schemaRef } from "./openapi.js";
import { DomainError, projectRole, type Actor } from "../common.js";
import { WorkflowService } from "../workflow/workflow.service.js";
import {
  verifyDataRelease,
  verifyWorkspaceCapability,
} from "../database/data-release.js";
import {
  verifiedIdentity,
  syntheticAccounts,
  DEMO_PASSWORD,
  passwordLoginSchema,
} from "./identity.js";
import {
  aiResultSchema,
  ticketInputSchema,
  reviewInputSchema,
  commandSchema,
} from "../contracts/legacy.js";
import { DB, CONFIG, type Database, type Config } from "../config.js";
import { WorkspaceService } from "../workspace/workspace.service.js";
import { TypeOrmWorkspaceStore } from "../database/workspace-store.js";
import { resourceEntity } from "../database/entities.js";

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
@Controller()
export class BusinessController {
  constructor(
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(DB) private readonly db: Database,
    @Inject(CONFIG) private readonly cfg: Config,
    @Optional()
    @Inject(WorkspaceService)
    private readonly workspace?: WorkspaceService,
  ) {}
  private async actor(req: Request): Promise<Actor> {
    const token = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
    let userId: string | null = null;
    let tenantId = "demo-tenant";
    try {
      const identity = await verifiedIdentity(token, this.cfg);
      tenantId = identity.tenantId;
      if (identity.userId) userId = identity.userId;
      else {
        const users = await new TypeOrmWorkspaceStore(this.db).find("users", {
          identity_subject: identity.subject,
          tenant_id: tenantId,
          status: "ACTIVE",
        });
        userId = users[0] ? String(users[0].id) : null;
      }
    } catch {
      throw new UnauthorizedException();
    }
    if (!userId) throw new UnauthorizedException();
    const members = await this.db
      .getRepository(resourceEntity("memberships"))
      .createQueryBuilder("membership")
      .innerJoin(
        resourceEntity("projects").options.name,
        "project",
        "project.id = membership.project_id",
      )
      .innerJoin(
        resourceEntity("users").options.name,
        "account",
        "account.id = membership.user_id AND account.tenant_id = project.tenant_id AND account.status = :status",
        { status: "ACTIVE" },
      )
      .where("membership.user_id = :userId", { userId })
      .andWhere("project.tenant_id = :tenantId", { tenantId })
      .andWhere("membership.status = :status", { status: "ACTIVE" })
      .select("membership.project_id", "projectId")
      .addSelect("membership.role", "role")
      .getRawMany<{ projectId: string; role: string }>();
    if (!members.length)
      throw new UnauthorizedException("Active project membership required");
    return {
      userId,
      tenantId,
      projectIds: members.map((m) => m.projectId),
      role: projectRole(members[0]?.role),
      assignedTeamIds: members.some(
        (m) => projectRole(m.role) === "SUPPORT_ENGINEER",
      )
        ? (
            await new TypeOrmWorkspaceStore(this.db).find("team_members", {
              user_id: userId,
            })
          ).map((m) => String(m.team_id))
        : [],
      projectRoles: Object.fromEntries(
        members.map((m) => [m.projectId, projectRole(m.role)]),
      ),
    };
  }
  private internal(req: Request): void {
    if (
      !equal(
        req.headers.authorization?.replace(/^Bearer /, "") ?? "",
        this.cfg.INTERNAL_SERVICE_TOKEN,
      )
    )
      throw new UnauthorizedException();
  }
  @ApiTags("Health")
  @ApiOperation({ summary: "Check API liveness" })
  @ApiOkResponse({ schema: schemaRef("Liveness") })
  @Get("api/v1/health/live")
  live() {
    return { status: "ok", service: "business-api" };
  }
  @ApiTags("Health")
  @ApiOperation({ summary: "Check database and data-release readiness" })
  @ApiOkResponse({ schema: schemaRef("Readiness") })
  @ApiServiceUnavailableResponse(
    apiError("Database or data release unavailable"),
  )
  @Get("api/v1/health/ready")
  async ready() {
    try {
      await verifyDataRelease(this.db);
      await verifyWorkspaceCapability(this.db);
      return { status: "ready" };
    } catch {
      throw new ServiceUnavailableException("Database unavailable");
    }
  }
  private async availableAccounts() {
    if (
      this.cfg.AUTH_MODE !== "synthetic" ||
      this.cfg.NODE_ENV === "production"
    )
      throw new NotFoundException();
    const store = new TypeOrmWorkspaceStore(this.db);
    const accounts = [];
    for (const account of syntheticAccounts(this.cfg)) {
      const user = (
        await store.find("users", {
          id: account.id,
          tenant_id: "demo-tenant",
          status: "ACTIVE",
        })
      )[0];
      if (!user) continue;
      const memberships = await store.find("memberships", {
        user_id: account.id,
        status: "ACTIVE",
      });
      const projects = await Promise.all(
        memberships.map((m) =>
          store.find("projects", {
            id: m.project_id,
            tenant_id: "demo-tenant",
          }),
        ),
      );
      if (projects.some((project) => project.length > 0))
        accounts.push({
          id: account.id,
          username: account.username,
          email: account.email,
          displayName: String(user.display_name),
          role: projectRole(memberships[0]?.role),
        });
    }
    return accounts;
  }
  @ApiTags("Session")
  @ApiOperation({
    summary: "List available local demo accounts (synthetic environments only)",
  })
  @ApiOkResponse({
    description:
      "Local demo accounts and public prefill credentials; no bearer tokens",
    schema: schemaRef("DemoAccounts"),
  })
  @Header("Cache-Control", "no-store")
  @Get("api/v1/auth/demo-accounts")
  async demoAccounts() {
    const accounts = await this.availableAccounts();
    return {
      accounts,
      demoCredentials: accounts[0]
        ? { identifier: accounts[0].email, password: DEMO_PASSWORD }
        : null,
    };
  }
  @ApiTags("Session")
  @ApiOperation({
    summary:
      "Sign in with username or email and password (synthetic environments only)",
  })
  @ApiBody({ schema: schemaRef("PasswordLogin") })
  @ApiOkResponse({
    description: "Local synthetic user session credential",
    schema: schemaRef("CredentialSession"),
  })
  @ApiUnauthorizedResponse(apiError("Invalid username/email or password"))
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @Post("api/v1/auth/login")
  async passwordLogin(@Body() body: unknown) {
    const accounts = await this.availableAccounts();
    const parsed = passwordLoginSchema.safeParse(body);
    if (!parsed.success)
      throw new UnauthorizedException("Invalid username/email or password");
    const identifier = parsed.data.identifier.toLowerCase();
    const account = syntheticAccounts(this.cfg).find(
      (account) =>
        [account.username, account.email, account.id].includes(identifier) &&
        accounts.some((active) => active.id === account.id),
    );
    const passwordMatches = equal(parsed.data.password, DEMO_PASSWORD);
    if (!account || !passwordMatches)
      throw new UnauthorizedException("Invalid username/email or password");
    return { accessToken: account.token };
  }
  @ApiTags("Session")
  @ApiOperation({
    summary: "Get the authenticated actor and project memberships",
  })
  @ApiBearerAuth("userBearer")
  @ApiOkResponse({ schema: schemaRef("Session") })
  @ApiUnauthorizedResponse(apiError("User bearer token required"))
  @Get("api/v1/session")
  async session(@Req() req: Request) {
    return this.actor(req);
  }
  @ApiTags("Tickets")
  @ApiOperation({ summary: "List tickets visible to the authenticated actor" })
  @ApiBearerAuth("userBearer")
  @ApiOkResponse({
    schema: { type: "array", items: schemaRef("TicketSummary") },
  })
  @ApiUnauthorizedResponse(apiError("User bearer token required"))
  @Get("api/v1/tickets")
  async list(@Req() req: Request) {
    return this.workflow.list(await this.actor(req));
  }
  @ApiTags("Tickets")
  @ApiOperation({ summary: "Create an incident and request AI triage" })
  @ApiBearerAuth("userBearer")
  @ApiHeader({
    name: "x-correlation-id",
    required: false,
    description:
      "Optional trace identifier; a UUID is generated when absent or invalid.",
    schema: { type: "string", pattern: "^[a-zA-Z0-9-]{1,100}$" },
  })
  @ApiBody({
    schema: schemaRef("TicketInput"),
    examples: {
      incident: {
        value: {
          projectId: "demo-sdlc",
          type: "SOFTWARE_SUPPORT",
          title: "Synthetic deployment timeout",
          description:
            "Investigate the synthetic application deployment timeout.",
        },
      },
    },
  })
  @ApiCreatedResponse({ schema: schemaRef("Ticket") })
  @ApiBadRequestResponse(apiError("Invalid ticket input"))
  @ApiUnauthorizedResponse(apiError("User bearer token required"))
  @ApiNotFoundResponse(apiError("Project is outside the actor's scope"))
  @ApiResponse({ status: 413, ...apiError("Request body exceeds 256 KB") })
  @Post("api/v1/tickets")
  async create(@Req() req: Request, @Body() body: unknown) {
    const incoming = req.headers["x-correlation-id"];
    const correlationId =
      typeof incoming === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(incoming)
        ? incoming
        : randomUUID();
    return this.workflow.create(
      await this.actor(req),
      ticketInputSchema.parse(body),
      correlationId,
    );
  }
  @ApiTags("Tickets")
  @ApiOperation({ summary: "Get a ticket with attempts and review state" })
  @ApiBearerAuth("userBearer")
  @ApiParam({ name: "id", description: "Ticket ID" })
  @ApiOkResponse({ schema: schemaRef("Ticket") })
  @ApiUnauthorizedResponse(apiError("User bearer token required"))
  @ApiNotFoundResponse(
    apiError("Ticket does not exist or is outside the actor's scope"),
  )
  @Get("api/v1/tickets/:id")
  async get(@Req() req: Request, @Param("id") id: string) {
    const actor = await this.actor(req);
    if (this.workspace) {
      const row = (
        await new TypeOrmWorkspaceStore(this.db).find("tickets", { id })
      )[0];
      if (
        row &&
        !["TRIAGE", "PENDING_APPROVAL", "CLOSED", "REJECTED"].includes(
          String(row.status),
        )
      )
        return this.workspace.handle(
          { userId: actor.userId, tenantId: actor.tenantId },
          "ticketDetail",
          { projectId: row.project_id, ticketId: id },
        );
    }
    return this.workflow.get(actor, id);
  }
  @ApiTags("Reviews")
  @ApiOperation({
    summary: "Approve, request rework or reject the current review",
    description:
      "Requires a Reviewer distinct from the requester. Use the current reviewId, " +
      "stepAttemptId and artifact hash returned by the ticket. Approval requires all " +
      "checklist items; rework and rejection require feedback.",
  })
  @ApiBearerAuth("userBearer")
  @ApiParam({ name: "id", description: "Ticket ID" })
  @ApiParam({ name: "reviewId", description: "Current review ID" })
  @ApiBody({ schema: schemaRef("ReviewInput") })
  @ApiCreatedResponse({ schema: schemaRef("Ticket") })
  @ApiBadRequestResponse(apiError("Invalid review input"))
  @ApiUnauthorizedResponse(apiError("User bearer token required"))
  @ApiForbiddenResponse(
    apiError(
      "Active project membership required; users may review their own requests",
    ),
  )
  @ApiNotFoundResponse(apiError("Ticket unavailable"))
  @ApiConflictResponse(
    apiError("Review, attempt, checklist or artifact hash is stale or invalid"),
  )
  @Post("api/v1/tickets/:id/reviews/:reviewId/decisions")
  async decide(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("reviewId") reviewId: string,
    @Body() body: unknown,
  ) {
    return this.workflow.decide(
      await this.actor(req),
      id,
      reviewId,
      reviewInputSchema.parse(body),
    );
  }
  @ApiTags("Tickets")
  @ApiOperation({ summary: "Read an immutable Markdown review artifact" })
  @ApiBearerAuth("userBearer")
  @ApiParam({ name: "id", description: "Ticket ID" })
  @ApiParam({ name: "attemptId", description: "Attempt ID from the ticket" })
  @ApiParam({ name: "kind", enum: ["input", "output", "review"] })
  @ApiProduces("text/markdown")
  @ApiOkResponse({
    content: { "text/markdown": { schema: { type: "string" } } },
    headers: {
      "Cache-Control": {
        schema: { type: "string", example: "private, no-store" },
      },
    },
  })
  @ApiUnauthorizedResponse(apiError("User bearer token required"))
  @ApiNotFoundResponse(apiError("Ticket, attempt or artifact unavailable"))
  @Get("api/v1/tickets/:id/attempts/:attemptId/artifacts/:kind")
  async artifact(
    @Req() req: Request,
    @Param("id") id: string,
    @Param("attemptId") attemptId: string,
    @Param("kind") kind: string,
    @Res() res: Response,
  ) {
    const ticket = await this.workflow.get(await this.actor(req), id);
    const attempt = ticket.attempts.find((a) => a.id === attemptId);
    if (!attempt?.result || !["input", "output", "review"].includes(kind))
      throw new DomainError("NOT_FOUND", "Artifact not found", 404);
    res.setHeader("Cache-Control", "private, no-store");
    res
      .type("text/markdown")
      .send(attempt.result.documents[kind as "input" | "output" | "review"]);
  }
  @ApiTags("Internal")
  @ApiOperation({
    summary: "Get authorized context for the current incident triage attempt",
    description:
      "Accepts ai.triage.requested.v1 commands for the configured synthetic scope.",
  })
  @ApiBearerAuth("internalBearer")
  @ApiBody({ schema: schemaRef("Command") })
  @ApiCreatedResponse({ schema: schemaRef("TicketContext") })
  @ApiBadRequestResponse(apiError("Invalid command envelope"))
  @ApiUnauthorizedResponse(apiError("Internal service bearer token required"))
  @ApiForbiddenResponse(apiError("Service scope or event type denied"))
  @ApiConflictResponse(apiError("Attempt context is stale or unavailable"))
  @Post("internal/v1/ai/context")
  async context(@Req() req: Request, @Body() body: unknown) {
    this.internal(req);
    const command = commandSchema.parse(body);
    if (
      command.event_type !== "ai.triage.requested.v1" ||
      command.tenant_id !== "demo-tenant" ||
      command.project_id !== "demo-sdlc"
    )
      throw new DomainError("SCOPE_DENIED", "Service scope denied", 403);
    const ticket = await this.workflow.context(command);
    return {
      ticket_id: ticket.id,
      tenant_id: ticket.tenantId,
      project_id: ticket.projectId,
      workflow_instance_id: ticket.workflowId,
      step_attempt_id: ticket.currentAttemptId,
      correlation_id: ticket.correlationId,
      title: ticket.title,
      description: ticket.description,
      category: ticket.type,
      feedback:
        ticket.attempts.find((a) => a.id === ticket.currentAttemptId)
          ?.feedback ?? "",
      attempt_number: ticket.attempts.length,
    };
  }
  @ApiTags("Internal")
  @ApiOperation({
    summary: "Accept an immutable AI triage result for human review",
    description:
      "Identical callbacks are idempotent; changed or stale results are rejected.",
  })
  @ApiBearerAuth("internalBearer")
  @ApiBody({ schema: schemaRef("AiResult") })
  @ApiCreatedResponse({ schema: schemaRef("Accepted") })
  @ApiBadRequestResponse(apiError("Invalid AI result"))
  @ApiUnauthorizedResponse(apiError("Internal service bearer token required"))
  @ApiForbiddenResponse(apiError("Service scope denied"))
  @ApiNotFoundResponse(apiError("Ticket or attempt unavailable"))
  @ApiConflictResponse(apiError("Result conflict or stale attempt"))
  @ApiResponse({ status: 413, ...apiError("Request body exceeds 256 KB") })
  @Post("internal/v1/ai/results")
  async result(@Req() req: Request, @Body() body: unknown) {
    this.internal(req);
    const result = aiResultSchema.parse(body);
    if (result.tenant_id !== "demo-tenant" || result.project_id !== "demo-sdlc")
      throw new DomainError("SCOPE_DENIED", "Service scope denied", 403);
    await this.workflow.receiveResult(result);
    return { accepted: true };
  }
}
