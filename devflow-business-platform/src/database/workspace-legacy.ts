import { createHash } from "node:crypto";
import { type Ticket } from "../workflow/workflow.js";
import { digest } from "../workspace/workspace.service.js";
import type { WorkspaceStore } from "../workspace/types.js";
// V1 writes and their v12 read projections commit in the same database transaction.
export async function mirrorLegacy(
  db: WorkspaceStore,
  t: Ticket,
): Promise<void> {
  const existing = (await db.find("instances", { id: t.workflowId }))[0];
  if (!existing) return;
  const templateId = "legacy:" + t.tenantId + ":" + t.projectId,
    vid = templateId + ":incident-triage@1.0.0",
    nodeId = vid + ":triage",
    stepId = "legacy-step:" + t.workflowId;
  if (!(await db.find("template_versions", { id: vid })).length) {
    if (!(await db.find("users", { id: t.requesterId })).length)
      await db.insert("users", {
        id: t.requesterId,
        tenant_id: t.tenantId,
        display_name: t.requesterId,
        identity_subject: t.requesterId,
        classification: "SYNTHETIC",
      });
    if (!(await db.find("templates", { id: templateId })).length)
      await db.insert("templates", {
        id: templateId,
        tenant_id: t.tenantId,
        project_id: t.projectId,
        name: "Legacy incident triage",
        category: "SOFTWARE_SUPPORT",
        owner_id: t.requesterId,
      });
    const definition = {
      nodes: [
        { id: "start", kind: "start", name: "START", config: {} },
        {
          id: "triage",
          kind: "ai",
          name: "INCIDENT TRIAGE",
          config: { operation: "incident-triage" },
        },
        { id: "end", kind: "end", name: "END", config: {} },
      ],
      edges: [
        { from: "start", to: "triage" },
        { from: "triage", to: "end" },
      ],
    };
    await db.insert("template_versions", {
      id: vid,
      tenant_id: t.tenantId,
      project_id: t.projectId,
      template_id: templateId,
      owner_id: t.requesterId,
      name: "Legacy incident triage",
      version: "1.0.0",
      status: "DRAFT",
      definition,
      definition_hash: digest(definition),
    });
    await db.insert("nodes", {
      id: nodeId,
      template_version_id: vid,
      node_key: "triage",
      name: "INCIDENT TRIAGE",
      kind: "ai",
      config: { operation: "incident-triage" },
    });
    await db.update("template_versions", { id: vid }, { status: "PUBLISHED" });
  }
  // Existing backfilled versions/nodes remain pinned; newly created legacy instances get a compatible pin.
  const versionId = existing.template_version_id ?? vid;
  const pinnedNode = existing.template_version_id
    ? (await db.find("nodes", { template_version_id: versionId }))[0]?.id
    : nodeId;
  await db.update(
    "instances",
    { id: t.workflowId },
    {
      template_version_id: versionId,
      tenant_id: t.tenantId,
      project_id: t.projectId,
    },
  );
  if (!(await db.find("steps", { id: stepId })).length)
    await db.insert("steps", {
      id: stepId,
      tenant_id: t.tenantId,
      project_id: t.projectId,
      instance_id: t.workflowId,
      node_id: pinnedNode ?? nodeId,
      sequence_index: 0,
    });
  for (const a of t.attempts) {
    await db.update(
      "attempts",
      { id: a.id },
      { step_id: stepId, operation: "incident-triage" },
    );
    if (a.result && a.reviewId && a.artifactHash) {
      for (const kind of ["input", "output", "review"] as const)
        if (!(await db.find("artifacts", { attempt_id: a.id, kind })).length)
          await db.insert("artifacts", {
            id: a.id + ":" + kind,
            attempt_id: a.id,
            kind,
            markdown: a.result.documents[kind],
            content_hash:
              "sha256:" +
              createHash("sha256")
                .update(a.result.documents[kind])
                .digest("hex"),
          });
      const status = a.decision
        ? a.decision.decision === "APPROVE"
          ? "APPROVED"
          : a.decision.decision === "REQUEST_REWORK"
            ? "REWORK_REQUESTED"
            : "REJECTED"
        : "PENDING";
      if (!(await db.find("reviews", { id: a.reviewId })).length)
        await db.insert("reviews", {
          id: a.reviewId,
          tenant_id: t.tenantId,
          project_id: t.projectId,
          attempt_id: a.id,
          target_hash: a.artifactHash,
          target_snapshot: a.result,
          checklist_version_id: "legacy-quality-v1",
          status,
          requester_id: t.requesterId,
        });
      else await db.update("reviews", { id: a.reviewId }, { status });
    }
  }
  const current = t.attempts.find((a) => a.id === t.currentAttemptId)!;
  await db.update(
    "steps",
    { id: stepId },
    {
      current_attempt_id: current.id,
      state: current.state === "WAITING_AI" ? "RUNNING" : current.state,
    },
  );
  await db.update(
    "instances",
    { id: t.workflowId },
    {
      current_step_id: stepId,
      status:
        t.status === "CLOSED"
          ? "COMPLETED"
          : t.status === "REJECTED"
            ? "REJECTED"
            : current.state === "WAITING_REVIEW"
              ? "WAITING_REVIEW"
              : "RUNNING",
    },
  );
}
