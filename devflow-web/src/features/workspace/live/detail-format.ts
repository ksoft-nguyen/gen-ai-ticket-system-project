export function detailStatus(value: unknown): string {
  const status = String(value ?? "");
  return (
    (
      {
        WAITING_REVIEW: "Awaiting review",
        WAITING_APPROVAL: "Awaiting approval",
        IN_PROGRESS: "In progress",
        NEED_INFO: "Needs information",
        REWORK_REQUESTED: "Rework requested",
        ESCALATED_TO_HUMAN: "Needs human review",
        PENDING: "Pending",
        APPROVED: "Approved",
        COMPLETED: "Completed",
        FAILED: "Failed",
        RUNNING: "Running",
        OPEN: "Open",
        RESOLVED: "Resolved",
        CLOSED: "Closed",
        REJECTED: "Rejected",
      } as Record<string, string>
    )[status] ?? status.replaceAll("_", " ")
  );
}
