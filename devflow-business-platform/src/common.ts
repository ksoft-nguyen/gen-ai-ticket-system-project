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
  role: "USER";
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
// Legacy visibility lists remain readable without rewriting immutable source versions.
// Project membership is checked by the caller; explicit user restrictions still apply.
export function visibleToUser(
  scope: Record<string, unknown>,
  userId: string,
): boolean {
  const humanRoles = [
    "USER",
    "REQUESTER",
    "REVIEWER",
    "SUPPORT_ENGINEER",
    "TECH_LEAD",
    "ADMIN",
  ];
  return (
    (!Array.isArray(scope.user_ids) || scope.user_ids.includes(userId)) &&
    (!Array.isArray(scope.roles) ||
      scope.roles.some((role) => humanRoles.includes(String(role))))
  );
}
