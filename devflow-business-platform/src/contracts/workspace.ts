import { BPMN_MAX_BYTES } from "./bpmn.js";
import { z } from "zod";
const id = z.string().min(1).max(200),
  note = z.string().trim().max(4000),
  title = z.string().trim().min(1).max(200);
const json = z.record(z.string(), z.unknown());
const type = z.enum([
  "SOFTWARE_SUPPORT",
  "APPLICATION_ACCESS",
  "DEVICE_PROVISIONING",
]);
const empty = z.object({}).strict();
export const requestActionInputSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("APPLICATION_ACCESS"),
      applicationId: id,
      accessRole: title,
      scope: title,
      durationDays: z.number().int().min(1).max(365),
      justification: note.min(10),
    })
    .strict(),
  z
    .object({
      kind: z.literal("DEVICE_PROVISIONING"),
      assetId: id,
      durationDays: z.number().int().min(1).max(365),
      justification: note.min(10),
    })
    .strict(),
]);
export const requestActionDecisionSchema = z
  .object({
    decision: z.enum(["APPROVE", "REJECT"]),
    expectedVersion: z.number().int().positive(),
    expectedPayloadHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    confirmExactPayload: z.literal(true),
    feedback: note,
  })
  .strict();
const ticket = z
  .object({
    type,
    title,
    description: z.string().trim().min(18).max(10000),
    subtype: id.optional(),
    service: note.optional(),
    component: note.optional(),
    environment: note.optional(),
    impact: note.optional(),
    urgency: note.optional(),
    affectedUsers: note.optional(),
    firstObservedAt: z.iso.datetime().optional(),
    buildVersion: note.optional(),
    expected: note.optional(),
    actual: note.optional(),
    assigneeTeamId: id.nullable().optional(),
    tags: z.array(title).max(30).optional(),
    reproduction: z.array(note).max(50).optional(),
    acceptance: z.array(note).max(50).optional(),
  })
  .strict();
export interface WorkspaceRoute {
  operation: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  schema: z.ZodType;
  status?: number;
}
const r = (
  operation: string,
  method: WorkspaceRoute["method"],
  path: string,
  schema: z.ZodType = empty,
  status?: number,
): WorkspaceRoute => ({
  operation,
  method,
  path,
  schema,
  ...(status ? { status } : {}),
});
export const workspaceRoutes: WorkspaceRoute[] = [
  r("requestCatalog", "GET", "projects/:projectId/request-catalog"),
  r("projectRequestActions", "GET", "projects/:projectId/request-actions"),
  r("requestActions", "GET", "tickets/:ticketId/request-actions"),
  r(
    "requestCreate",
    "POST",
    "tickets/:ticketId/request-actions",
    requestActionInputSchema,
  ),
  r(
    "requestRevise",
    "PATCH",
    "request-actions/:requestActionId",
    requestActionInputSchema,
  ),
  r("requestSubmit", "POST", "request-actions/:requestActionId/review"),
  r(
    "requestDecide",
    "POST",
    "request-actions/:requestActionId/decisions",
    requestActionDecisionSchema,
  ),
  r(
    "requestExecute",
    "POST",
    "request-actions/:requestActionId/execution",
    z
      .object({
        expectedPayloadHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
      })
      .strict(),
  ),
  r("cpConversations", "GET", "copilot/conversations"),
  r(
    "cpCreate",
    "POST",
    "copilot/conversations",
    z.object({ projectId: id, contextTicketId: id.optional() }).strict(),
  ),
  r("cpConversation", "GET", "copilot/conversations/:conversationId"),
  r(
    "cpSend",
    "POST",
    "copilot/conversations/:conversationId/messages",
    z
      .object({
        text: z.string().trim().min(1).max(2500),
        context: z.object({ ticketId: id }).strict().optional(),
      })
      .strict(),
    202,
  ),
  r(
    "cpContext",
    "PATCH",
    "copilot/conversations/:conversationId/context",
    z.object({ ticketId: id.nullable() }).strict(),
  ),
  r("cpArchive", "POST", "copilot/conversations/:conversationId/archive"),
  r("cpDelete", "DELETE", "copilot/conversations/:conversationId"),
  r("cpRun", "GET", "copilot/runs/:runId"),
  r("cpRetry", "POST", "copilot/runs/:runId/retry", empty, 202),
  r("cpCancel", "POST", "copilot/runs/:runId/cancel"),
  r(
    "cpFeedback",
    "POST",
    "copilot/answers/:answerId/feedback",
    z
      .object({
        rating: z.enum(["helpful", "needs-improvement"]),
        reasonCode: z
          .enum(["INCORRECT", "MISSING_EVIDENCE", "UNCLEAR", "OTHER"])
          .optional(),
      })
      .strict(),
  ),
  r("cpCitation", "GET", "copilot/answers/:answerId/citations/:citationId"),
  r("cpDraft", "GET", "copilot/drafts/:draftId"),
  r(
    "cpConfirm",
    "POST",
    "copilot/drafts/:draftId/confirm",
    z.object({ version: z.number().int().positive(), fields: ticket }).strict(),
  ),
  r("ticketDetail", "GET", "projects/:projectId/tickets/:ticketId"),
  r("me", "GET", "me"),
  r("projects", "GET", "projects"),
  r("teams", "GET", "projects/:projectId/teams"),
  r("dashboard", "GET", "projects/:projectId/dashboard"),
  r("tickets", "GET", "projects/:projectId/tickets"),
  r("createTicket", "POST", "projects/:projectId/tickets", ticket),
  r(
    "patchTicket",
    "PATCH",
    "tickets/:ticketId",
    ticket.partial().omit({ type: true, subtype: true }),
  ),
  r(
    "clarifyTicket",
    "POST",
    "tickets/:ticketId/clarifications",
    z.object({ message: z.string().trim().min(1).max(4000) }).strict(),
  ),
  r("activity", "GET", "tickets/:ticketId/activity"),
  r(
    "evidence",
    "POST",
    "tickets/:ticketId/evidence",
    z
      .object({
        title,
        kind: title,
        classification: z.enum(["INTERNAL", "RESTRICTED", "SYNTHETIC"]),
        excerpt: z.string().max(100000).optional(),
        sizeBytes: z.number().int().positive().max(10485760).optional(),
        mediaType: z
          .enum(["text/plain", "application/pdf", "image/png", "image/jpeg"])
          .optional(),
      })
      .strict(),
  ),
  r(
    "completeEvidence",
    "POST",
    "tickets/:ticketId/evidence/:evidenceId/complete",
    z
      .object({ contentHash: z.string().regex(/^sha256:[a-f0-9]{64}$/) })
      .strict(),
  ),
  r("getEvidence", "GET", "tickets/:ticketId/evidence/:evidenceId"),
  r(
    "linkTicket",
    "POST",
    "tickets/:ticketId/links",
    z.object({ relatedTicketId: id, relationType: title }).strict(),
  ),
  r("search", "GET", "projects/:projectId/search"),
  r("start", "POST", "tickets/:ticketId/workflow-instances"),
  r("instances", "GET", "projects/:projectId/workflow-instances"),
  r("instance", "GET", "workflow-instances/:instanceId"),
  r("history", "GET", "workflow-instances/:instanceId/history"),
  r("attempts", "GET", "workflow-steps/:stepId/attempts"),
  r("attempt", "GET", "attempts/:attemptId"),
  r("attemptPlan", "GET", "attempts/:attemptId/plan"),
  r(
    "reviseAttemptPlan",
    "PATCH",
    "attempts/:attemptId/plan",
    z
      .object({
        expectedVersion: z.number().int().nonnegative(),
        markdown: z.string().trim().min(18).max(30000),
        changeNote: z.string().trim().min(8).max(500),
      })
      .strict(),
  ),
  r("artifact", "GET", "attempts/:attemptId/artifacts/:kind"),
  r("reviews", "GET", "projects/:projectId/review-requests"),
  r("review", "GET", "review-requests/:reviewId"),
  r(
    "decision",
    "POST",
    "review-requests/:reviewId/decisions",
    z
      .object({
        decision: z.enum(["APPROVE", "REQUEST_REWORK", "REJECT"]),
        expectedRequestVersion: z.number().int().positive(),
        expectedTargetHash: id,
        checklistVersionId: id,
        checklistResults: z.record(z.string(), z.boolean()),
        feedback: note,
        reasonCodes: z
          .array(
            z.enum([
              "UNSUPPORTED_CLAIM",
              "INSUFFICIENT_EVIDENCE",
              "MISSING_INFORMATION",
              "UNSAFE_ACTION",
              "OTHER",
            ]),
          )
          .max(5)
          .optional(),
        requiredChanges: z.array(note).max(20).optional(),
      })
      .strict(),
  ),
  r(
    "retry",
    "POST",
    "attempts/:attemptId/retries",
    z.object({ reason: note.min(1) }).strict(),
  ),
  r("templates", "GET", "workflow-templates"),
  r(
    "createTemplate",
    "POST",
    "workflow-templates",
    z
      .object({
        projectId: id,
        name: title,
        category: type,
        summary: note.optional(),
      })
      .strict(),
  ),
  r("templateVersions", "GET", "workflow-templates/:templateId/versions"),
  r("templateVersion", "GET", "template-versions/:versionId"),
  r("templateBpmn", "GET", "template-versions/:versionId/bpmn"),
  r(
    "saveBpmn",
    "PUT",
    "template-versions/:versionId/bpmn",
    z.object({ xml: z.string().min(1).max(BPMN_MAX_BYTES) }).strict(),
  ),
  r(
    "validateBpmn",
    "POST",
    "template-versions/:versionId/bpmn/validation",
    z.object({ xml: z.string().min(1).max(BPMN_MAX_BYTES) }).strict(),
  ),
  r(
    "cloneTemplate",
    "POST",
    "template-versions/:versionId/clones",
    z.object({ version: title, name: title.optional() }).strict(),
  ),
  r(
    "saveDefinition",
    "PUT",
    "template-versions/:versionId/definition",
    z
      .object({
        nodes: z
          .array(
            z
              .object({
                id,
                title: title.optional(),
                name: title,
                kind: z.enum([
                  "start",
                  "end",
                  "ai",
                  "human",
                  "task",
                  "integration",
                  "gateway",
                ]),
                config: json,
                position: json.optional(),
              })
              .strict(),
          )
          .min(3)
          .max(100),
        edges: z
          .array(z.object({ from: id, to: id }).strict())
          .min(2)
          .max(150),
        reviewPolicy: json.optional(),
      })
      .strict(),
  ),
  r("validateTemplate", "POST", "template-versions/:versionId/validation"),
  r("reviewTemplate", "POST", "template-versions/:versionId/review-requests"),
  r("exportTemplate", "GET", "template-versions/:versionId/export"),
  r("bindings", "GET", "projects/:projectId/workflow-bindings"),
  r(
    "createBinding",
    "POST",
    "projects/:projectId/workflow-bindings",
    z
      .object({
        templateVersionId: id,
        ticketType: type,
        policy: json.optional(),
      })
      .strict(),
  ),
  r(
    "knowledgeSearch",
    "POST",
    "projects/:projectId/knowledge/search",
    z
      .object({
        query: z.string().trim().min(1).max(2000),
        mode: z
          .enum(["Keyword", "Vector", "Hybrid", "Graph"])
          .default("Keyword"),
        limit: z.number().int().min(1).max(50).default(10),
      })
      .strict(),
    200,
  ),
  r(
    "knowledgeAnswer",
    "POST",
    "projects/:projectId/knowledge/answers",
    z
      .object({
        query: z.string().trim().min(1).max(2000),
        mode: z
          .enum(["Keyword", "Vector", "Hybrid", "Graph"])
          .default("Keyword"),
      })
      .strict(),
    202,
  ),
  r(
    "documentVersion",
    "GET",
    "knowledge/documents/:documentId/versions/:versionId",
  ),
  r("graph", "GET", "projects/:projectId/knowledge/graph-context"),
  r("sources", "GET", "projects/:projectId/sources"),
  r(
    "createSource",
    "POST",
    "projects/:projectId/sources",
    z
      .object({
        name: title,
        type: title,
        classification: z.enum(["INTERNAL", "RESTRICTED", "SYNTHETIC"]),
        connectorId: id.optional(),
      })
      .strict(),
  ),
  r("source", "GET", "sources/:sourceId"),
  r(
    "sourceVersion",
    "POST",
    "sources/:sourceId/versions",
    z
      .object({
        sourceVersion: title,
        classification: z.enum(["INTERNAL", "RESTRICTED", "SYNTHETIC"]),
        processingAuthorized: z.literal(true),
        manifest: z
          .object({
            documents: z
              .array(
                z
                  .object({
                    externalKey: id,
                    title,
                    content: z.string().min(1).max(100000),
                    sourceUri: z.string().max(2000),
                  })
                  .strict(),
              )
              .min(1)
              .max(50),
          })
          .strict(),
      })
      .strict(),
  ),
  r("ingest", "POST", "source-versions/:versionId/ingestions", empty, 202),
  r("job", "GET", "projects/:projectId/jobs/:jobId"),
  r("reviewSource", "POST", "source-versions/:versionId/review-requests"),
  r(
    "revokeSource",
    "POST",
    "source-versions/:versionId/revocations",
    z.object({ reason: note.min(1) }).strict(),
  ),
  r("drafts", "GET", "projects/:projectId/jira-drafts"),
  r(
    "createDraft",
    "POST",
    "tickets/:ticketId/jira-drafts",
    z
      .object({
        connectorId: id,
        artifactIds: z.array(id).min(1).max(20),
        issueType: z.enum(["Task", "Bug", "Story"]),
        title,
        description: z.string().min(1).max(10000),
      })
      .strict(),
  ),
  r("draft", "GET", "jira-drafts/:draftId"),
  r(
    "reviseDraft",
    "POST",
    "jira-drafts/:draftId/revisions",
    z
      .object({
        title,
        description: z.string().min(1).max(10000),
        issueType: z.enum(["Task", "Bug", "Story"]),
      })
      .strict(),
  ),
  r("reviewDraft", "POST", "jira-draft-revisions/:revisionId/review-requests"),
  r("action", "GET", "external-actions/:actionId"),
  r(
    "reconcile",
    "POST",
    "external-actions/:actionId/reconciliations",
    z.object({ reason: note.min(1), externalIssueKey: id.optional() }).strict(),
  ),
  r("audit", "GET", "projects/:projectId/audit-events"),
  r("auditExport", "POST", "projects/:projectId/audit-exports", empty, 202),
  r("memberships", "GET", "projects/:projectId/memberships"),
  r(
    "membership",
    "PUT",
    "projects/:projectId/memberships/:userId",
    z
      .object({
        role: z
          .enum(["REQUESTER", "SUPPORT_ENGINEER", "APPROVER", "ADMIN"])
          .default("REQUESTER"),
        status: z.enum(["ACTIVE", "DISABLED"]),
      })
      .strict(),
  ),
  r(
    "createTeam",
    "POST",
    "projects/:projectId/teams",
    z.object({ name: title }).strict(),
  ),
  r("teamMember", "PUT", "teams/:teamId/members/:userId"),
  r("removeTeamMember", "DELETE", "teams/:teamId/members/:userId"),
  r(
    "project",
    "PATCH",
    "projects/:projectId",
    z
      .object({
        name: title.optional(),
        settings: z
          .object({ locale: z.enum(["en-US", "en-GB"]).optional() })
          .strict()
          .optional(),
      })
      .strict(),
  ),
  r("connectors", "GET", "projects/:projectId/connectors"),
  r(
    "createConnector",
    "POST",
    "projects/:projectId/connectors",
    z
      .object({
        provider: z.enum(["JIRA", "DOCUMENTS"]),
        secretReference: z
          .string()
          .regex(/^secret:\/\/[a-zA-Z0-9/_-]+$/)
          .optional(),
        config: z
          .object({
            jiraProjectKey: z
              .string()
              .regex(/^[A-Z][A-Z0-9]{1,20}$/)
              .optional(),
          })
          .strict(),
      })
      .strict(),
  ),
  r(
    "testConnector",
    "POST",
    "connectors/:connectorId/connection-tests",
    empty,
    200,
  ),
];
export const workspaceQuerySchema = z
  .object({
    projectId: id.optional(),
    q: z.string().max(2000).optional(),
    query: z.string().max(2000).optional(),
    status: id.optional(),
    type: id.optional(),
    priority: id.optional(),
    assigneeTeamId: id.optional(),
    ticketId: id.optional(),
    targetType: z.enum(["attempt", "template", "source", "jira"]).optional(),
    actorId: id.optional(),
    action: title.optional(),
    subjectId: id.optional(),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
    includeDrafts: z.enum(["true", "false"]).optional(),
  })
  .strict();
const stepResultBase = z.object({
  contractVersion: z.literal("step-result.v2"),
  inputHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  executionMode: z.enum(["LIVE", "SIMULATED", "BUSINESS_DRAFT"]),
  documents: z
    .object({
      input: z.string().min(1).max(100000),
      output: z.string().min(1).max(100000),
      review: z.string().min(1).max(100000),
    })
    .strict(),
  analysis: z
    .object({
      contractVersion: z.literal("sdlc-analysis.v1"),
      report: json,
      relatedTickets: z.array(json).max(20).optional(),
      manifest: json,
      provenance: json,
      usage: json,
      businessDecision: z.null(),
    })
    .strict()
    .optional(),
  citations: z.array(z.object({ chunkId: z.string().min(1) }).strict()).max(50),
});
export const workspaceStepResultSchema = z.discriminatedUnion("operation", [
  stepResultBase.extend({ operation: z.literal("investigate") }).strict(),
  stepResultBase.extend({ operation: z.literal("incident-triage") }).strict(),
  stepResultBase.extend({ operation: z.literal("human-review") }).strict(),
  stepResultBase.extend({ operation: z.literal("action-draft") }).strict(),
]);
