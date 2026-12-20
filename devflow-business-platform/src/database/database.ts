import "reflect-metadata";
import { DataSource } from "typeorm";
import { databaseEntities, resourceEntity } from "./entities.js";
import { TypeOrmWorkspaceStore } from "./workspace-store.js";
import { mirrorLegacy } from "./workspace-legacy.js";
import { DomainError } from "../common.js";
import {
  type Ticket,
  type Attempt,
  type TicketSummary,
  type WorkflowStore,
} from "../workflow/workflow.js";
import { aiResultSchema, type Command } from "../contracts/legacy.js";
import type { Row, WorkspaceStore } from "../workspace/types.js";

export function createDatabase(url: string): DataSource {
  return new DataSource({
    type: "postgres",
    url,
    schema: "business",
    entities: Object.values(databaseEntities),
    synchronize: false,
    migrationsRun: false,
    dropSchema: false,
    installExtensions: false,
    connectTimeoutMS: 3000,
    poolSize: 10,
    extra: { connectionTimeoutMillis: 3000 },
    invalidWhereValuesBehavior: { null: "throw", undefined: "throw" },
  });
}

export class TypeOrmWorkflowStore implements WorkflowStore {
  constructor(private readonly db: DataSource) {}
  private async writeAttempts(
    store: WorkspaceStore,
    ticket: Ticket,
  ): Promise<void> {
    for (const attempt of ticket.attempts) {
      const changes = {
        state: attempt.state,
        result: attempt.result,
        artifact_hash: attempt.artifactHash,
        review_id: attempt.reviewId,
      };
      if ((await store.find("attempts", { id: attempt.id })).length) {
        await store.update("attempts", { id: attempt.id }, changes);
      } else {
        await store.insert("attempts", {
          id: attempt.id,
          workflow_id: ticket.workflowId,
          number: attempt.number,
          feedback: attempt.feedback,
          ...changes,
        });
      }
      if (
        attempt.decision &&
        !(await store.find("decisions", { attempt_id: attempt.id })).length
      )
        await store.insert("decisions", {
          id: attempt.reviewId!,
          attempt_id: attempt.id,
          actor_id: attempt.decision.actorId,
          payload: attempt.decision,
        });
    }
  }
  async create(ticket: Ticket, event: Command): Promise<void> {
    await new TypeOrmWorkspaceStore(this.db).transaction(
      ticket.tenantId + ":" + ticket.projectId,
      async (store) => {
        await store.insert("tickets", {
          id: ticket.id,
          project_id: ticket.projectId,
          tenant_id: ticket.tenantId,
          requester_id: ticket.requesterId,
          type: ticket.type,
          title: ticket.title,
          description: ticket.description,
          status: ticket.status,
          version: ticket.version,
          correlation_id: ticket.correlationId,
        });
        await store.insert("instances", {
          id: ticket.workflowId,
          ticket_id: ticket.id,
          template_version: ticket.templateVersion,
          binding_version: ticket.bindingVersion,
          current_attempt_id: ticket.currentAttemptId,
        });
        await this.writeAttempts(store, ticket);
        await mirrorLegacy(store, ticket);
        await store.insert("outbox", { id: event.message_id, envelope: event });
      },
    );
  }
  async get(id: string): Promise<Ticket | null> {
    const store = new TypeOrmWorkspaceStore(this.db);
    const ticket = (await store.find("tickets", { id }))[0];
    if (!ticket) return null;
    const workflow = (await store.find("instances", { ticket_id: id }))[0];
    if (!workflow) return null;
    const attempts = await store.find("attempts", { workflow_id: workflow.id });
    const decisions = await Promise.all(
      attempts.map(
        async (attempt) =>
          (await store.find("decisions", { attempt_id: attempt.id }))[0],
      ),
    );
    return {
      id: String(ticket.id),
      tenantId: String(ticket.tenant_id),
      projectId: String(ticket.project_id),
      requesterId: String(ticket.requester_id),
      ...(ticket.assignee_team_id
        ? { assigneeTeamId: String(ticket.assignee_team_id) }
        : {}),
      type: ticket.type as Ticket["type"],
      title: String(ticket.title),
      description: String(ticket.description),
      status: ticket.status as Ticket["status"],
      version: Number(ticket.version),
      correlationId: String(ticket.correlation_id),
      workflowId: String(workflow.id),
      templateVersion: String(workflow.template_version),
      bindingVersion: String(workflow.binding_version),
      currentAttemptId: String(workflow.current_attempt_id),
      attempts: attempts
        .map((attempt, index) => ({
          id: String(attempt.id),
          number: Number(attempt.number),
          state: attempt.state as Attempt["state"],
          feedback: String(attempt.feedback),
          result: attempt.result ? aiResultSchema.parse(attempt.result) : null,
          artifactHash: attempt.artifact_hash as string | null,
          reviewId: attempt.review_id as string | null,
          decision: (decisions[index]?.payload as Attempt["decision"]) ?? null,
        }))
        .sort((a, b) => a.number - b.number),
    };
  }
  async list(
    tenantId: string,
    projectIds: readonly string[],
  ): Promise<TicketSummary[]> {
    if (!projectIds.length) return [];
    const query = this.db
      .getRepository(resourceEntity("tickets"))
      .createQueryBuilder("ticket")
      .innerJoin(
        resourceEntity("instances").options.name,
        "workflow",
        "workflow.ticket_id = ticket.id",
      )
      .where("ticket.tenant_id = :tenantId", { tenantId })
      .andWhere("ticket.project_id IN (:...projectIds)", {
        projectIds: [...projectIds],
      })
      .andWhere(
        "(workflow.current_step_id IS NULL OR workflow.current_step_id LIKE :legacy)",
        { legacy: "legacy-step:%" },
      )
      .orderBy("ticket.created_at", "DESC")
      .limit(100);
    const selection: Record<string, string> = {
      id: "ticket.id",
      tenantId: "ticket.tenant_id",
      projectId: "ticket.project_id",
      requesterId: "ticket.requester_id",
      assigneeTeamId: "ticket.assignee_team_id",
      type: "ticket.type",
      title: "ticket.title",
      description: "ticket.description",
      status: "ticket.status",
      version: "ticket.version",
      correlationId: "ticket.correlation_id",
      workflowId: "workflow.id",
      templateVersion: "workflow.template_version",
      bindingVersion: "workflow.binding_version",
      currentAttemptId: "workflow.current_attempt_id",
    };
    query.select([]);
    for (const [alias, column] of Object.entries(selection))
      query.addSelect(column, alias);
    query.addSelect(
      (subquery) =>
        subquery
          .select("COUNT(*)")
          .from(resourceEntity("attempts"), "attempt")
          .where("attempt.workflow_id = workflow.id"),
      "attemptCount",
    );
    const result = await query.getRawMany<Row>();
    return result.map((row) => ({
      ...row,
      version: Number(row.version),
      attemptCount: Number(row.attemptCount),
    })) as TicketSummary[];
  }
  async save(
    ticket: Ticket,
    expectedVersion: number,
    event?: Command,
    processedMessageId?: string,
  ): Promise<void> {
    await new TypeOrmWorkspaceStore(this.db).transaction(
      ticket.tenantId + ":" + ticket.projectId,
      async (store) => {
        const updated = await store.update(
          "tickets",
          { id: ticket.id, version: expectedVersion },
          { status: ticket.status, version: expectedVersion + 1 },
        );
        if (updated.length !== 1)
          throw new DomainError(
            "CONCURRENT_CHANGE",
            "Reload the current state",
          );
        await store.update(
          "instances",
          { id: ticket.workflowId },
          { current_attempt_id: ticket.currentAttemptId },
        );
        await this.writeAttempts(store, ticket);
        await mirrorLegacy(store, ticket);
        if (event)
          await store.insert("outbox", {
            id: event.message_id,
            envelope: event,
          });
        if (processedMessageId)
          await store.insert("processed_messages", { id: processedMessageId });
      },
    );
    ticket.version = expectedVersion + 1;
  }
  async hasProcessed(messageId: string): Promise<boolean> {
    return !!(
      await new TypeOrmWorkspaceStore(this.db).find("processed_messages", {
        id: messageId,
      })
    ).length;
  }
}
