import { DomainError } from "../common.js";
import { type AiResult, type Command } from "../contracts/legacy.js";
export type TicketType =
  "SOFTWARE_SUPPORT" | "DEVICE_PROVISIONING" | "APPLICATION_ACCESS";
export type TicketStatus =
  "TRIAGE" | "PENDING_APPROVAL" | "CLOSED" | "REJECTED";
const transitions: Record<TicketStatus, readonly TicketStatus[]> = {
  TRIAGE: ["PENDING_APPROVAL"],
  PENDING_APPROVAL: ["TRIAGE", "CLOSED", "REJECTED"],
  CLOSED: [],
  REJECTED: [],
};
export function transition(from: TicketStatus, to: TicketStatus): TicketStatus {
  if (!transitions[from].includes(to))
    throw new DomainError(
      "INVALID_TRANSITION",
      `Cannot transition ${from} to ${to}`,
    );
  return to;
}
export interface TicketInput {
  projectId: string;
  type: TicketType;
  title: string;
  description: string;
}

export interface ReviewInput {
  stepAttemptId: string;
  expectedArtifactHash: string;
  checklistVersion: number;
  decision: "APPROVE" | "REQUEST_REWORK" | "REJECT";
  checklistResults: {
    input_understood: boolean;
    evidence_verified: boolean;
    output_complete: boolean;
  };
  feedback: string;
}
export function assertDecision(
  input: ReviewInput,
  currentAttempt: string,
  hash: string,
): void {
  if (
    input.stepAttemptId !== currentAttempt ||
    input.expectedArtifactHash !== hash ||
    input.checklistVersion !== 1
  ) {
    throw new DomainError(
      "STALE_REVIEW",
      "Review the current attempt and document version",
    );
  }
  if (
    input.decision === "APPROVE" &&
    !Object.values(input.checklistResults).every(Boolean)
  ) {
    throw new DomainError(
      "INCOMPLETE_CHECKLIST",
      "Complete the required checklist",
      422,
    );
  }
  if (input.decision !== "APPROVE" && input.feedback.trim().length === 0) {
    throw new DomainError(
      "FEEDBACK_REQUIRED",
      "Explain the requested decision",
      422,
    );
  }
}

export interface Attempt {
  id: string;
  number: number;
  state:
    | "WAITING_AI"
    | "WAITING_REVIEW"
    | "APPROVED"
    | "REWORK_REQUESTED"
    | "REJECTED";
  feedback: string;
  result: AiResult | null;
  artifactHash: string | null;
  reviewId: string | null;
  decision: (ReviewInput & { actorId: string; decidedAt: string }) | null;
}
export interface Ticket extends TicketInput {
  assigneeTeamId?: string;
  id: string;
  tenantId: string;
  requesterId: string;
  status: TicketStatus;
  version: number;
  workflowId: string;
  templateVersion: string;
  bindingVersion: string;
  correlationId: string;
  currentAttemptId: string;
  attempts: Attempt[];
}
export type TicketSummary = Omit<Ticket, "attempts"> & { attemptCount: number };
export interface WorkflowStore {
  create(ticket: Ticket, event: Command): Promise<void>;
  get(id: string): Promise<Ticket | null>;
  list(
    tenantId: string,
    projectIds: readonly string[],
  ): Promise<TicketSummary[]>;
  save(
    ticket: Ticket,
    expectedVersion: number,
    event?: Command,
    processedMessageId?: string,
  ): Promise<void>;
  hasProcessed(messageId: string): Promise<boolean>;
}
