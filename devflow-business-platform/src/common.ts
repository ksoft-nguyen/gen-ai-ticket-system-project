import { createHash } from "node:crypto";
export function canonicalDigest(input: unknown): string {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, v]) => [k, canonical(v)]),
          )
        : value;
  return (
    "sha256:" +
    createHash("sha256")
      .update(JSON.stringify(canonical(input)))
      .digest("hex")
  );
}
export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 409,
  ) {
    super(message);
  }
}
export type ProjectRole =
  "REQUESTER" | "SUPPORT_ENGINEER" | "APPROVER" | "ADMIN";
export function projectRole(value: unknown): ProjectRole {
  if (value === "TECH_LEAD" || value === "REVIEWER") return "APPROVER";
  return value === "ADMIN" ||
    value === "SUPPORT_ENGINEER" ||
    value === "APPROVER"
    ? value
    : "REQUESTER";
}
export interface Actor {
  userId: string;
  tenantId: string;
  projectIds: readonly string[];
  role: ProjectRole | "USER";
  assignedTeamIds?: readonly string[];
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
// USER in released source metadata means all human members; other roles remain scoped.
export function visibleToUser(
  scope: Record<string, unknown>,
  userId: string,
  role: string = "REQUESTER",
): boolean {
  return (
    (!Array.isArray(scope.user_ids) || scope.user_ids.includes(userId)) &&
    (!Array.isArray(scope.roles) ||
      scope.roles.some(
        (value) =>
          value === "USER" ||
          ([
            "REQUESTER",
            "REVIEWER",
            "SUPPORT_ENGINEER",
            "TECH_LEAD",
            "APPROVER",
            "ADMIN",
          ].includes(String(value)) &&
            projectRole(value) === projectRole(role)),
      ))
  );
}
