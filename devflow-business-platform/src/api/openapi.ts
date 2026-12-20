import { type INestApplication } from "@nestjs/common";
import {
  DocumentBuilder,
  SwaggerModule,
  type SchemaObject,
} from "@nestjs/swagger";
import { z } from "zod";
import { passwordLoginSchema } from "./identity.js";
import {
  aiResultSchema,
  commandSchema,
  reviewInputSchema,
  sessionSchema,
  ticketInputSchema,
  ticketSchema,
  ticketSummarySchema,
} from "../contracts/legacy.js";

// Reuse the runtime validators so request constraints stay aligned with the API.
const models = {
  TicketInput: ticketInputSchema,
  ReviewInput: reviewInputSchema,
  Ticket: ticketSchema,
  TicketSummary: ticketSummarySchema,
  Session: sessionSchema,
  PasswordLogin: passwordLoginSchema,
  CredentialSession: z.object({ accessToken: z.string() }),
  DemoAccounts: z.object({
    accounts: z.array(
      z.object({
        id: z.string(),
        username: z.string(),
        email: z.string(),
        displayName: z.string(),
        role: z.enum(["REQUESTER", "SUPPORT_ENGINEER", "APPROVER", "ADMIN"]),
      }),
    ),
    demoCredentials: passwordLoginSchema.nullable(),
  }),
  Command: commandSchema,
  AiResult: aiResultSchema,
  TicketContext: z.object({
    ticket_id: z.string(),
    tenant_id: z.string(),
    project_id: z.string(),
    workflow_instance_id: z.string(),
    step_attempt_id: z.string(),
    correlation_id: z.string(),
    title: z.string(),
    description: z.string(),
    category: ticketInputSchema.shape.type,
    feedback: z.string(),
    attempt_number: z.number().int().min(1),
  }),
  Accepted: z.object({ accepted: z.literal(true) }),
  Liveness: z.object({
    status: z.literal("ok"),
    service: z.literal("business-api"),
  }),
  Readiness: z.object({ status: z.literal("ready") }),
  BoundaryError: z.object({ code: z.string(), message: z.string() }),
  HttpError: z.object({
    statusCode: z.number().int(),
    message: z.union([z.string(), z.array(z.string())]),
    error: z.string().optional(),
  }),
};

export function schemaRef(name: keyof typeof models) {
  return { $ref: `#/components/schemas/${name}` };
}

export function apiError(description: string) {
  return {
    description,
    schema: {
      oneOf: [schemaRef("BoundaryError"), schemaRef("HttpError")],
    },
  };
}

export function createOpenApiDocument(app: INestApplication) {
  const configuration = new DocumentBuilder()
    .setTitle("DevFlow Business Platform API")
    .setDescription(
      "Tickets, workflow review and internal AI callbacks. Use a Requester or Reviewer " +
        "bearer token for /api/v1 endpoints and the internal service token for /internal/v1. " +
        "AI proposals require a human review decision. Health checks are public.",
    )
    .setVersion("0.1.0")
    .addTag("Health", "Liveness and database/data-release readiness")
    .addTag(
      "Session",
      "Authenticated synthetic identity and project membership",
    )
    .addTag(
      "Tickets",
      "Scoped incident requests and immutable review artifacts",
    )
    .addTag("Reviews", "Human approval, rework and rejection")
    .addTag(
      "Internal",
      "Service-authenticated incident context and result callbacks",
    )
    .addBearerAuth(
      {
        type: "http",
        scheme: "bearer",
        description:
          "A configured user session credential; every project member has User permissions. Enter the token only.",
      },
      "userBearer",
    )
    .addBearerAuth(
      {
        type: "http",
        scheme: "bearer",
        description: "INTERNAL_SERVICE_TOKEN; enter the token only.",
      },
      "internalBearer",
    )
    .build();
  const document = SwaggerModule.createDocument(app, configuration, {
    autoTagControllers: false,
    operationIdFactory: (_controller, method) => `business-${method}`,
  });
  document.components ??= {};
  document.components.schemas = {
    ...document.components.schemas,
    ...Object.fromEntries(
      Object.entries(models).map(([name, model]) => [
        name,
        z.toJSONSchema(model, { target: "openapi-3.0" }) as SchemaObject,
      ]),
    ),
  };
  return document;
}

export function setupSwagger(app: INestApplication): void {
  SwaggerModule.setup("docs", app, createOpenApiDocument(app), {
    jsonDocumentUrl: "openapi.json",
    raw: ["json"],
    customSiteTitle: "DevFlow Business API",
    swaggerOptions: {
      filter: true,
      displayRequestDuration: true,
      persistAuthorization: false,
      validatorUrl: null,
    },
  });
}
