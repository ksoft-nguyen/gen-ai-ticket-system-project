import { createHash, randomUUID } from "node:crypto";
import {
  DomainError,
  type Actor,
  assertScope,
  projectRole,
} from "../common.js";
import {
  transition,
  type TicketInput,
  assertDecision,
  type ReviewInput,
  type Attempt,
  type Ticket,
  type TicketSummary,
  type WorkflowStore,
} from "./workflow.js";
import { type AiResult, type Command } from "../contracts/legacy.js";
export function artifactHash(documents: AiResult["documents"]): string {
  // Explicit order, UTF-8, no delimiter ambiguity: identical in Python.
  return (
    "sha256:" +
    createHash("sha256")
      .update(
        JSON.stringify([documents.input, documents.output, documents.review]),
      )
      .digest("hex")
  );
}
export class WorkflowService {
  constructor(private readonly store: WorkflowStore) {}
  private attempt(number: number, feedback = ""): Attempt {
    return {
      id: randomUUID(),
      number,
      feedback,
      state: "WAITING_AI",
      result: null,
      artifactHash: null,
      reviewId: null,
      decision: null,
    };
  }
  private event(ticket: Ticket, eventType: Command["event_type"]): Command {
    return {
      schema_version: "1.0",
      event_type: eventType,
      message_id: randomUUID(),
      correlation_id: ticket.correlationId,
      causation_id: ticket.currentAttemptId,
      occurred_at: new Date().toISOString(),
      producer: "devflow-business-platform",
      tenant_id: ticket.tenantId,
      project_id: ticket.projectId,
      workflow_instance_id: ticket.workflowId,
      step_id: "incident-triage",
      step_attempt_id: ticket.currentAttemptId,
      payload: { ticket_id: ticket.id, contract_version: "ai-triage.v1" },
    };
  }
  async create(
    actor: Actor,
    input: TicketInput,
    correlationId: string,
  ): Promise<Ticket> {
    assertScope(actor, "demo-tenant", input.projectId);
    const attempt = this.attempt(1);
    const ticket: Ticket = {
      ...input,
      id: randomUUID(),
      tenantId: actor.tenantId,
      requesterId: actor.userId,
      status: "TRIAGE",
      version: 1,
      workflowId: randomUUID(),
      templateVersion: "incident-triage@1.0.0",
      bindingVersion: "demo-sdlc@1",
      currentAttemptId: attempt.id,
      attempts: [attempt],
      correlationId,
    };
    await this.store.create(
      ticket,
      this.event(ticket, "ai.triage.requested.v1"),
    );
    return ticket;
  }
  async get(actor: Actor, id: string): Promise<Ticket> {
    const ticket = await this.store.get(id);
    if (!ticket) throw new DomainError("NOT_FOUND", "Resource not found", 404);
    assertScope(actor, ticket.tenantId, ticket.projectId);
    const role = projectRole(
      actor.projectRoles?.[ticket.projectId] ?? actor.role,
    );
    if (
      ticket.requesterId !== actor.userId &&
      !["APPROVER", "ADMIN"].includes(role) &&
      !(
        role === "SUPPORT_ENGINEER" &&
        ticket.assigneeTeamId &&
        actor.assignedTeamIds?.includes(ticket.assigneeTeamId)
      )
    )
      throw new DomainError("NOT_FOUND", "Resource not found", 404);
    return ticket;
  }
  async list(actor: Actor): Promise<TicketSummary[]> {
    const tickets = await this.store.list(actor.tenantId, actor.projectIds);
    return tickets.filter(
      (t) =>
        actor.tenantId === t.tenantId &&
        actor.projectIds.includes(t.projectId) &&
        (t.requesterId === actor.userId ||
          ["APPROVER", "ADMIN"].includes(
            projectRole(actor.projectRoles?.[t.projectId] ?? actor.role),
          ) ||
          (projectRole(actor.projectRoles?.[t.projectId] ?? actor.role) ===
            "SUPPORT_ENGINEER" &&
            !!t.assigneeTeamId &&
            !!actor.assignedTeamIds?.includes(t.assigneeTeamId))),
    );
  }

  async context(command: Command): Promise<Ticket> {
    const ticket = await this.store.get(command.payload.ticket_id);
    if (
      !ticket ||
      ticket.tenantId !== command.tenant_id ||
      ticket.projectId !== command.project_id ||
      ticket.workflowId !== command.workflow_instance_id ||
      ticket.currentAttemptId !== command.step_attempt_id ||
      ticket.correlationId !== command.correlation_id
    ) {
      throw new DomainError(
        "STALE_OR_OUT_OF_SCOPE",
        "Attempt context is unavailable",
        409,
      );
    }
    return ticket;
  }
  async receiveResult(result: AiResult): Promise<void> {
    const ticket = await this.store.get(result.ticket_id);
    if (
      !ticket ||
      ticket.tenantId !== result.tenant_id ||
      ticket.projectId !== result.project_id ||
      ticket.workflowId !== result.workflow_instance_id ||
      ticket.correlationId !== result.correlation_id
    )
      throw new DomainError("NOT_FOUND", "Resource not found", 404);
    const attempt = ticket.attempts.find(
      (a) => a.id === result.step_attempt_id,
    );
    if (!attempt)
      throw new DomainError("UNKNOWN_ATTEMPT", "Attempt not found", 404);
    if (attempt.result) {
      if (JSON.stringify(attempt.result) === JSON.stringify(result)) return;
      throw new DomainError(
        "RESULT_CONFLICT",
        "An immutable result already exists",
      );
    }
    if (
      ticket.currentAttemptId !== attempt.id ||
      attempt.state !== "WAITING_AI"
    )
      throw new DomainError("STALE_ATTEMPT", "Result is no longer current");
    attempt.result = result;
    attempt.artifactHash = artifactHash(result.documents);
    attempt.reviewId = randomUUID();
    attempt.state = "WAITING_REVIEW";
    ticket.status = transition(ticket.status, "PENDING_APPROVAL");
    await this.store.save(ticket, ticket.version);
  }
  async decide(
    actor: Actor,
    ticketId: string,
    reviewId: string,
    input: ReviewInput,
  ): Promise<Ticket> {
    const ticket = await this.get(actor, ticketId);
    if (
      ticket.requesterId === actor.userId ||
      !["APPROVER", "ADMIN"].includes(
        projectRole(actor.projectRoles?.[ticket.projectId] ?? actor.role),
      )
    )
      throw new DomainError(
        "REVIEW_FORBIDDEN",
        "An independent authorized approver is required",
        403,
      );
    const attempt = ticket.attempts.find(
      (a) => a.id === ticket.currentAttemptId,
    );
    if (
      !attempt ||
      attempt.state !== "WAITING_REVIEW" ||
      attempt.reviewId !== reviewId ||
      !attempt.artifactHash
    )
      throw new DomainError("STALE_REVIEW", "Review is no longer current");
    assertDecision(input, attempt.id, attempt.artifactHash);
    attempt.decision = {
      ...input,
      actorId: actor.userId,
      decidedAt: new Date().toISOString(),
    };
    let event: Command | undefined;
    if (input.decision === "REQUEST_REWORK") {
      attempt.state = "REWORK_REQUESTED";
      const next = this.attempt(attempt.number + 1, input.feedback);
      ticket.attempts.push(next);
      ticket.currentAttemptId = next.id;
      ticket.status = transition(ticket.status, "TRIAGE");
      event = this.event(ticket, "ai.triage.requested.v1");
    } else if (input.decision === "REJECT") {
      attempt.state = "REJECTED";
      ticket.status = transition(ticket.status, "REJECTED");
    } else {
      attempt.state = "APPROVED";
      event = this.event(ticket, "workflow.resume.v1");
    }
    await this.store.save(ticket, ticket.version, event);
    return ticket;
  }
  async resume(command: Command): Promise<void> {
    if (await this.store.hasProcessed(command.message_id)) return;
    const ticket = await this.context(command);
    const attempt = ticket.attempts.find(
      (a) => a.id === ticket.currentAttemptId,
    );
    if (ticket.status === "CLOSED") return;
    if (attempt?.state !== "APPROVED")
      throw new DomainError(
        "UNAPPROVED",
        "Resume requires approved current output",
      );
    ticket.status = transition(ticket.status, "CLOSED");
    await this.store.save(
      ticket,
      ticket.version,
      undefined,
      command.message_id,
    );
  }
}
