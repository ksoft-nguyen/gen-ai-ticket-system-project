import { z } from "zod";
const id = z.string().min(1).max(100);
export const commandSchema = z
  .object({
    schema_version: z.literal("1.0"),
    event_type: z.enum(["ai.triage.requested.v1", "workflow.resume.v1"]),
    message_id: id,
    correlation_id: id,
    causation_id: id,
    occurred_at: z.iso.datetime(),
    producer: z.literal("devflow-business-platform"),
    tenant_id: id,
    project_id: id,
    workflow_instance_id: id,
    step_id: z.literal("incident-triage"),
    step_attempt_id: id,
    payload: z
      .object({ ticket_id: id, contract_version: z.literal("ai-triage.v1") })
      .strict(),
  })
  .strict();
export type Command = z.infer<typeof commandSchema>;
export const triageSchema = z
  .object({
    category: z.enum([
      "SOFTWARE_SUPPORT",
      "DEVICE_PROVISIONING",
      "APPLICATION_ACCESS",
    ]),
    impact: z.enum(["LOW", "MEDIUM", "HIGH"]),
    urgency: z.enum(["LOW", "MEDIUM", "HIGH"]),
    missing_fields: z.array(z.string().max(200)).max(20),
    summary: z.string().min(1).max(2000),
    evidence_refs: z.array(z.string().max(200)).max(20),
  })
  .strict();
export const documentsSchema = z
  .object({
    input: z.string().min(1).max(50000),
    output: z.string().min(1).max(50000),
    review: z.string().min(1).max(50000),
  })
  .strict();
export const aiResultSchema = z
  .object({
    contract_version: z.literal("ai-result.v1"),
    tenant_id: id,
    project_id: id,
    ticket_id: id,
    workflow_instance_id: id,
    step_attempt_id: id,
    correlation_id: id,
    result: triageSchema,
    documents: documentsSchema,
    prompt_version: z.literal("triage-prompt@1"),
    model_id: z.literal("mock-classifier-v1"),
  })
  .strict();
export type AiResult = z.infer<typeof aiResultSchema>;
export const ticketInputSchema = z
  .object({
    projectId: id,
    type: triageSchema.shape.category,
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(10000),
  })
  .strict();
export const reviewInputSchema = z
  .object({
    stepAttemptId: id,
    expectedArtifactHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    checklistVersion: z.literal(1),
    decision: z.enum(["APPROVE", "REQUEST_REWORK", "REJECT"]),
    checklistResults: z
      .object({
        input_understood: z.boolean(),
        evidence_verified: z.boolean(),
        output_complete: z.boolean(),
      })
      .strict(),
    feedback: z.string().max(4000),
  })
  .strict();

export const ticketSchema = ticketInputSchema.extend({
  id: z.string(),
  tenantId: z.string(),
  requesterId: z.string(),
  status: z.enum(["TRIAGE", "PENDING_APPROVAL", "CLOSED", "REJECTED"]),
  version: z.number().int(),
  workflowId: z.string(),
  templateVersion: z.string(),
  bindingVersion: z.string(),
  correlationId: z.string(),
  currentAttemptId: z.string(),
  attempts: z.array(
    z.object({
      id: z.string(),
      number: z.number().int(),
      state: z.enum([
        "WAITING_AI",
        "WAITING_REVIEW",
        "APPROVED",
        "REWORK_REQUESTED",
        "REJECTED",
      ]),
      feedback: z.string(),
      result: aiResultSchema.nullable(),
      artifactHash: z.string().nullable(),
      reviewId: z.string().nullable(),
      decision: reviewInputSchema
        .extend({ actorId: z.string(), decidedAt: z.string() })
        .nullable(),
    }),
  ),
});
export const sessionSchema = z.object({
  userId: z.string(),
  tenantId: z.string(),
  projectIds: z.array(z.string()),
  role: z.enum(["REQUESTER", "SUPPORT_ENGINEER", "APPROVER", "ADMIN"]),
});

export const ticketSummarySchema = ticketSchema
  .omit({ attempts: true })
  .extend({ attemptCount: z.number().int().min(1) });
