import { randomUUID } from "node:crypto";
import { canonicalDigest as digest, DomainError } from "../common.js";
import {
  requestActionInputSchema,
  requestActionDecisionSchema,
} from "../contracts/workspace.js";
import {
  canReadTicket,
  canExecuteDemoRequest,
  membership,
} from "./authorization.js";
import {
  object,
  text,
  type Row,
  type WorkspaceActor,
  type WorkspaceStore,
} from "./types.js";

const uid = () => randomUUID();
const policy = "demo-request-policy-v1";
function fail(code: string, message: string, status = 409): never {
  throw new DomainError(code, message, status);
}
const camel = (body: Row) =>
  Object.fromEntries(
    Object.entries(body).map(([k, v]) => [
      k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()),
      v,
    ]),
  );

export async function requestStatus(
  db: WorkspaceStore,
  tenantId: string,
  projectId: string,
  userId: string,
): Promise<Row> {
  const where = { tenant_id: tenantId, project_id: projectId };
  return {
    status: "VERIFIED_DEMO",
    verified: true,
    executionMode: "SIMULATED",
    policy,
    applications: await db.find("demo_applications", where),
    assets: await db.find("demo_assets", where),
    grants: await db.find("demo_grants", { ...where, user_id: userId }),
    allocations: await db.find("demo_allocations", {
      ...where,
      user_id: userId,
    }),
  };
}

// The caller owns a project transaction for writes. No provider can call these APIs as a user.
export class RequestActions {
  constructor(
    private readonly db: WorkspaceStore,
    private readonly actor: WorkspaceActor,
    private readonly projectId: string,
    private readonly role: string,
  ) {}
  private async one(table: string, where: Row): Promise<Row> {
    return (
      (await this.db.find(table, where))[0] ??
      fail("NOT_FOUND", "Request resource unavailable", 404)
    );
  }
  private async ticket(id: unknown): Promise<Row> {
    const t = await this.one("tickets", {
      id,
      tenant_id: this.actor.tenantId,
      project_id: this.projectId,
    });
    if (!(await canReadTicket(this.db, this.actor, t)))
      fail("NOT_FOUND", "Ticket unavailable", 404);
    return t;
  }
  private match(action: Row, headers: Row): void {
    const version = text(headers.ifMatch).replace(/^"|"$/g, "");
    if (!version)
      fail("PRECONDITION_REQUIRED", "If-Match resource version required", 428);
    if (version !== String(action.version))
      fail(
        "PRECONDITION_FAILED",
        "Request changed; reload before editing",
        412,
      );
  }
  private async payload(body: Row, ticket: Row): Promise<Row> {
    const input = requestActionInputSchema.parse(camel(body));
    if (input.kind !== ticket.type)
      fail(
        "REQUEST_TYPE_MISMATCH",
        "Action must match the ticket category",
        422,
      );
    const beneficiary = {
      userId: text(ticket.requester_id),
      tenantId: this.actor.tenantId,
    };
    await membership(this.db, beneficiary, this.projectId);
    if (input.kind === "APPLICATION_ACCESS") {
      const app = await this.one("demo_applications", {
        id: input.applicationId,
        tenant_id: this.actor.tenantId,
        project_id: this.projectId,
      });
      if (
        !(app.allowed_roles as string[]).includes(input.accessRole) ||
        !(app.allowed_scopes as string[]).includes(input.scope) ||
        input.durationDays > Number(app.max_duration_days)
      )
        fail(
          "REQUEST_POLICY_DENIED",
          "Role, scope or duration is outside the application policy",
          422,
        );
    } else {
      const asset = await this.one("demo_assets", {
        id: input.assetId,
        tenant_id: this.actor.tenantId,
        project_id: this.projectId,
      });
      if (
        asset.status !== "AVAILABLE" ||
        (await this.db.find("demo_allocations", { asset_id: asset.id })).length
      )
        fail("ASSET_UNAVAILABLE", "The device is already allocated");
    }
    return {
      ...input,
      beneficiaryId: ticket.requester_id,
      policyVersion: policy,
      executionMode: "SIMULATED",
    };
  }
  private async revision(action: Row, payload: Row): Promise<Row> {
    const prior = await this.db.find("request_revisions", {
      action_id: action.id,
    });
    const revision = await this.db.insert("request_revisions", {
      id: uid(),
      action_id: action.id,
      revision: prior.length + 1,
      author_id: this.actor.userId,
      exact_payload: payload,
      payload_hash: digest(payload),
    });
    return (
      await this.db.update(
        "request_actions",
        { id: action.id },
        {
          current_revision_id: revision.id,
          state: "DRAFT",
          version: Number(action.version) + 1,
        },
      )
    )[0]!;
  }
  private async record(
    action: Row,
    event: string,
    details: Row = {},
  ): Promise<void> {
    const context = {
      tenant_id: this.actor.tenantId,
      project_id: this.projectId,
      actor_id: this.actor.userId,
      correlation_id: uid(),
      details: {
        ...details,
        policyVersion: policy,
        executionMode: "SIMULATED",
      },
    };
    await this.db.insert("audit", {
      id: uid(),
      ...context,
      action: event,
      object_type: "request_action",
      object_id: action.id,
    });
    await this.db.insert("activity", {
      id: uid(),
      ...context,
      ticket_id: action.ticket_id,
      event_type: event,
    });
  }
  private async view(action: Row): Promise<Row> {
    const revision = await this.one("request_revisions", {
      id: action.current_revision_id,
      action_id: action.id,
    });
    const approval =
      (
        await this.db.find("request_approvals", { revision_id: revision.id })
      )[0] ?? null;
    const execution =
      (await this.db.find("request_executions", { action_id: action.id }))[0] ??
      null;
    const t = await this.ticket(action.ticket_id);
    const independent =
      ["APPROVER", "ADMIN"].includes(this.role) &&
      this.actor.userId !== t.requester_id &&
      this.actor.userId !== revision.author_id;
    return {
      ...action,
      revision,
      approval,
      execution,
      execution_mode: "SIMULATED",
      capabilities: {
        canEdit:
          action.state !== "EXECUTED" &&
          (this.role !== "APPROVER" || t.requester_id === this.actor.userId),
        canSubmit:
          action.state === "DRAFT" &&
          (this.role !== "APPROVER" || t.requester_id === this.actor.userId),
        canDecide: action.state === "PENDING_APPROVAL" && independent,
        canExecute:
          action.state === "APPROVED" &&
          (await canExecuteDemoRequest(this.db, this.actor, t)),
      },
    };
  }
  async handle(op: string, params: Row, body: Row, headers: Row): Promise<Row> {
    if (op === "projectRequestActions") {
      const visible: Row[] = [];
      for (const action of await this.db.find("request_actions", {
        tenant_id: this.actor.tenantId,
        project_id: this.projectId,
      })) {
        const ticket = await this.one("tickets", { id: action.ticket_id });
        if (await canReadTicket(this.db, this.actor, ticket))
          visible.push(await this.view(action));
      }
      return { items: visible };
    }
    if (op === "requestCatalog")
      return {
        applications: await this.db.find("demo_applications", {
          tenant_id: this.actor.tenantId,
          project_id: this.projectId,
        }),
        assets: await this.db.find("demo_assets", {
          tenant_id: this.actor.tenantId,
          project_id: this.projectId,
        }),
        execution_mode: "SIMULATED",
        policy_version: policy,
      };
    if (op === "requestCreate" || op === "requestActions") {
      const t = await this.ticket(params.ticketId);
      if (op === "requestActions")
        return {
          items: await Promise.all(
            (await this.db.find("request_actions", { ticket_id: t.id })).map(
              (a) => this.view(a),
            ),
          ),
        };
      const payload = await this.payload(body, t);
      const action = await this.db.insert("request_actions", {
        id: uid(),
        tenant_id: this.actor.tenantId,
        project_id: this.projectId,
        ticket_id: t.id,
        kind: t.type,
        state: "DRAFT",
        version: 1,
      });
      const updated = await this.revision(action, payload);
      await this.record(updated, "Demo action drafted", {
        payloadHash: digest(payload),
      });
      return this.view(updated);
    }
    const action = await this.one("request_actions", {
      id: params.requestActionId,
      tenant_id: this.actor.tenantId,
      project_id: this.projectId,
    });
    const t = await this.ticket(action.ticket_id);
    if (op === "requestRevise") {
      this.match(action, headers);
      if (action.state === "EXECUTED")
        fail("REQUEST_FROZEN", "Executed actions cannot change");
      const updated = await this.revision(action, await this.payload(body, t));
      await this.record(
        updated,
        "Demo action revised; prior approval superseded",
      );
      return this.view(updated);
    }
    const revision = await this.one("request_revisions", {
      id: action.current_revision_id,
      action_id: action.id,
    });
    const payload = object(revision.exact_payload);
    if (digest(payload) !== revision.payload_hash)
      fail(
        "REQUEST_PAYLOAD_CONFLICT",
        "Request payload integrity check failed",
      );
    if (op === "requestSubmit") {
      this.match(action, headers);
      if (action.state !== "DRAFT")
        fail("INVALID_REQUEST_STATE", "Only a draft can request approval");
      await this.db.update(
        "request_actions",
        { id: action.id },
        { state: "PENDING_APPROVAL", version: Number(action.version) + 1 },
      );
      await this.record(action, "Demo action approval requested", {
        revisionId: revision.id,
        payloadHash: revision.payload_hash,
      });
    } else if (op === "requestDecide") {
      const input = requestActionDecisionSchema.parse(camel(body));
      if (
        !["APPROVER", "ADMIN"].includes(this.role) ||
        this.actor.userId === t.requester_id ||
        this.actor.userId === revision.author_id
      )
        fail(
          "REVIEW_FORBIDDEN",
          "An independent authorized approver is required",
          403,
        );
      if (
        action.state !== "PENDING_APPROVAL" ||
        input.expectedVersion !== action.version ||
        input.expectedPayloadHash !== revision.payload_hash
      )
        fail(
          "STALE_REVIEW_TARGET",
          "Review the current exact request revision",
        );
      if (input.decision === "REJECT" && input.feedback.trim().length < 8)
        fail("FEEDBACK_REQUIRED", "Explain the rejection", 422);
      const approval = await this.db.insert("request_approvals", {
        id: uid(),
        revision_id: revision.id,
        actor_id: this.actor.userId,
        decision: input.decision,
        payload_hash: revision.payload_hash,
        feedback: input.feedback,
        expires_at: new Date(Date.now() + 86400000).toISOString(),
      });
      await this.db.update(
        "request_actions",
        { id: action.id },
        {
          state: input.decision === "APPROVE" ? "APPROVED" : "REJECTED",
          version: Number(action.version) + 1,
        },
      );
      await this.record(action, "Demo action " + input.decision, {
        approvalId: approval.id,
        payloadHash: revision.payload_hash,
      });
    } else if (op === "requestExecute") {
      if (!(await canExecuteDemoRequest(this.db, this.actor, t)))
        fail(
          "EXECUTION_FORBIDDEN",
          "Assigned support or an administrator must execute",
          403,
        );
      if (body.expected_payload_hash !== revision.payload_hash)
        fail("STALE_REVIEW_TARGET", "Execution payload changed");
      const prior = (
        await this.db.find("request_executions", { action_id: action.id })
      )[0];
      if (prior) return this.view(action);
      const approval = (
        await this.db.find("request_approvals", { revision_id: revision.id })
      )[0];
      if (
        action.state !== "APPROVED" ||
        !approval ||
        approval.decision !== "APPROVE" ||
        approval.payload_hash !== revision.payload_hash ||
        Date.parse(text(approval.expires_at)) <= Date.now()
      )
        fail(
          "APPROVAL_REQUIRED",
          "An unexpired approval of this exact revision is required",
          403,
        );
      const approverRole = await membership(
        this.db,
        { userId: text(approval.actor_id), tenantId: this.actor.tenantId },
        this.projectId,
      );
      if (
        !["APPROVER", "ADMIN"].includes(approverRole) ||
        approval.actor_id === t.requester_id ||
        approval.actor_id === revision.author_id
      )
        fail("APPROVAL_REVOKED", "Approver authority is no longer valid", 403);
      const input = { ...payload };
      delete input.beneficiaryId;
      delete input.policyVersion;
      delete input.executionMode;
      await this.payload(
        Object.fromEntries(
          Object.entries(input).map(([k, v]) => [
            k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()),
            v,
          ]),
        ),
        t,
      );
      const created = new Date(),
        executionId = uid(),
        expires = new Date(
          created.getTime() + Number(payload.durationDays) * 86400000,
        ).toISOString();
      const result = {
        simulated: true,
        beneficiaryId: t.requester_id,
        kind: action.kind,
        resourceId: payload.applicationId ?? payload.assetId,
      };
      await this.db.insert("request_executions", {
        id: executionId,
        action_id: action.id,
        revision_id: revision.id,
        approval_id: approval.id,
        actor_id: this.actor.userId,
        payload_hash: revision.payload_hash,
        execution_mode: "SIMULATED",
        result,
        created_at: created.toISOString(),
      });
      const scope = {
        id: uid(),
        tenant_id: this.actor.tenantId,
        project_id: this.projectId,
        user_id: t.requester_id,
        execution_id: executionId,
      };
      if (action.kind === "APPLICATION_ACCESS") {
        if (
          (
            await this.db.find("demo_grants", {
              project_id: this.projectId,
              user_id: t.requester_id,
              application_id: payload.applicationId,
              access_role: payload.accessRole,
              scope: payload.scope,
            })
          ).length
        )
          fail(
            "ALREADY_GRANTED",
            "This exact application permission already exists",
          );
        await this.db.insert("demo_grants", {
          ...scope,
          application_id: payload.applicationId,
          access_role: payload.accessRole,
          scope: payload.scope,
          expires_at: expires,
        });
      } else {
        await this.db.insert("demo_allocations", {
          ...scope,
          asset_id: payload.assetId,
          starts_at: created.toISOString(),
          ends_at: expires,
        });
        await this.db.update(
          "demo_assets",
          { id: payload.assetId },
          { status: "ALLOCATED" },
        );
      }
      await this.db.update(
        "request_actions",
        { id: action.id },
        { state: "EXECUTED", version: Number(action.version) + 1 },
      );
      await this.record(action, "Demo action executed", {
        executionId,
        approvalId: approval.id,
        payloadHash: revision.payload_hash,
      });
    } else fail("NOT_FOUND", "Request operation unavailable", 404);
    return this.view(await this.one("request_actions", { id: action.id }));
  }
}
