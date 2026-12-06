export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 409,
  ) {
    super(message);
  }
}
export interface Actor {
  userId: string;
  tenantId: string;
  projectIds: readonly string[];
  role: "REQUESTER" | "REVIEWER";
  projectRoles?: Record<string, string>;
}

export function assertScope(
  actor: Actor,
  tenantId: string,
  projectId: string,
): void {
  if (actor.tenantId !== tenantId || !actor.projectIds.includes(projectId)) {
    throw new DomainError("NOT_FOUND", "Resource not found", 404);
  }
}
export function assertReviewer(
  actor: Actor,
  requesterId: string,
  projectId?: string,
): void {
  const role =
    projectId && actor.projectRoles
      ? actor.projectRoles[projectId]
      : actor.role;
  if (
    !["REVIEWER", "TECH_LEAD", "ADMIN"].includes(role ?? "") ||
    actor.userId === requesterId
  ) {
    throw new DomainError(
      "REVIEW_FORBIDDEN",
      "An independent reviewer is required",
      403,
    );
  }
}
