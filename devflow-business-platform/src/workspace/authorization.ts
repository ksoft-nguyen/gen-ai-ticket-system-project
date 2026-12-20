import { DomainError, projectRole, type ProjectRole } from "../common.js";
import {
  text,
  type Row,
  type WorkspaceActor,
  type WorkspaceStore,
} from "./types.js";

export async function membership(
  db: WorkspaceStore,
  actor: WorkspaceActor,
  projectId: string,
): Promise<ProjectRole> {
  const user = (
    await db.find("users", { id: actor.userId, tenant_id: actor.tenantId })
  )[0];
  const project = (
    await db.find("projects", { id: projectId, tenant_id: actor.tenantId })
  )[0];
  const member = (
    await db.find("memberships", {
      project_id: projectId,
      user_id: actor.userId,
      status: "ACTIVE",
    })
  )[0];
  if (!user || user.status !== "ACTIVE" || !project || !member)
    throw new DomainError("NOT_FOUND", "Resource unavailable", 404);
  return projectRole(member.role);
}

export async function canReadTicket(
  db: WorkspaceStore,
  actor: WorkspaceActor,
  ticket: Row,
): Promise<boolean> {
  if (ticket.tenant_id !== actor.tenantId) return false;
  let role: ProjectRole;
  try {
    role = await membership(db, actor, text(ticket.project_id));
  } catch (error) {
    if (error instanceof DomainError) return false;
    throw error;
  }
  if (
    ticket.requester_id === actor.userId ||
    role === "ADMIN" ||
    role === "APPROVER"
  )
    return true;
  if (role !== "SUPPORT_ENGINEER" || !ticket.assignee_team_id) return false;
  return !!(
    await db.find("team_members", {
      team_id: ticket.assignee_team_id,
      user_id: actor.userId,
    })
  )[0];
}

export async function canDecideReview(
  db: WorkspaceStore,
  actor: WorkspaceActor,
  review: Row,
): Promise<boolean> {
  const role = await membership(db, actor, text(review.project_id));
  if (
    !["APPROVER", "ADMIN"].includes(role) ||
    review.requester_id === actor.userId
  )
    return false;
  if (review.expected_user_id && review.expected_user_id !== actor.userId)
    return false;
  if (
    review.expected_team_id &&
    !(
      await db.find("team_members", {
        team_id: review.expected_team_id,
        user_id: actor.userId,
      })
    )[0]
  )
    return false;
  // USER is an old broad review target, never a permission on the actor.
  if (
    review.expected_role &&
    review.expected_role !== "USER" &&
    role !== "ADMIN" &&
    projectRole(review.expected_role) !== role
  )
    return false;
  if (review.attempt_id) {
    const attempt = (await db.find("attempts", { id: review.attempt_id }))[0];
    const instance =
      attempt && (await db.find("instances", { id: attempt.workflow_id }))[0];
    const ticket =
      instance && (await db.find("tickets", { id: instance.ticket_id }))[0];
    if (
      !ticket ||
      ticket.requester_id === actor.userId ||
      !(await canReadTicket(db, actor, ticket))
    )
      return false;
  }
  if (review.jira_draft_revision_id) {
    const revision = (
      await db.find("revisions", { id: review.jira_draft_revision_id })
    )[0];
    const draft =
      revision && (await db.find("drafts", { id: revision.draft_id }))[0];
    const ticket =
      draft && (await db.find("tickets", { id: draft.ticket_id }))[0];
    if (
      !ticket ||
      revision?.author_id === actor.userId ||
      ticket.requester_id === actor.userId
    )
      return false;
  }
  return true;
}

export async function canExecuteDemoRequest(
  db: WorkspaceStore,
  actor: WorkspaceActor,
  ticket: Row,
): Promise<boolean> {
  if (ticket.tenant_id !== actor.tenantId) return false;
  const role = await membership(db, actor, text(ticket.project_id));
  if (role === "ADMIN") return true;
  return (
    role === "SUPPORT_ENGINEER" &&
    !!ticket.assignee_team_id &&
    !!(
      await db.find("team_members", {
        team_id: ticket.assignee_team_id,
        user_id: actor.userId,
      })
    )[0]
  );
}
