import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createDatabase } from "../../dist/database/database.js";
import { TypeOrmWorkspaceStore } from "../../dist/database/workspace-store.js";
import { WorkspaceService } from "../../dist/workspace/workspace.service.js";
import { legacyBpmn } from "../../dist/workspace/bpmn.js";
import { object, rows, text, type Row } from "../../dist/workspace/types.js";

const url = process.env.V12_DATABASE_URL;
const db = url ? createDatabase(url) : null;
const store = db ? new TypeOrmWorkspaceStore(db) : null;
const service = store ? new WorkspaceService(store) : null;
const project = "bpmn-" + randomUUID(),
  tenant = "demo-tenant";
const admin = { userId: "demo-admin", tenantId: tenant },
  reviewer = { userId: "demo-reviewer", tenantId: tenant };
const definition = {
  nodes: [
    { id: "start", name: "Start", kind: "start", config: {} },
    {
      id: "investigate",
      name: "Review a BPMN proposal",
      kind: "ai",
      config: { operation: "investigate" },
    },
    { id: "end", name: "End", kind: "end", config: {} },
  ],
  edges: [
    { from: "start", to: "investigate" },
    { from: "investigate", to: "end" },
  ],
};
const call = async (
  operation: string,
  params: Row = {},
  body: Row = {},
  actor = admin,
  headers: Row = {},
) =>
  object(
    await service!.handle(
      actor,
      operation,
      params,
      body,
      {},
      { idempotencyKey: randomUUID(), ...headers },
    ),
  );
async function approve(review: Row, actor = reviewer) {
  return call(
    "decision",
    { reviewId: review.id },
    {
      decision: "APPROVE",
      expectedRequestVersion: review.version,
      expectedTargetHash: review.target_hash,
      checklistVersionId: review.checklist_version_id,
      checklistResults: {
        answers_request: true,
        evidence_verified: true,
        uncertainty_clear: true,
        action_safe: true,
      },
      feedback: "Reviewed this exact BPMN version and its original evidence.",
    },
    actor,
  );
}

describe.runIf(!!url)(
  "BPMN with real PostgreSQL persistence and review guards",
  () => {
    beforeAll(async () => {
      await db!.initialize();
      await store!.insert("projects", {
        id: project,
        tenant_id: tenant,
        name: "Isolated BPMN verification",
        key: "BPMN" + randomUUID().slice(0, 5),
        settings: {},
      });
      await store!.insert("memberships", {
        project_id: project,
        user_id: admin.userId,
        role: "ADMIN",
        status: "ACTIVE",
      });
      await store!.insert("memberships", {
        project_id: project,
        user_id: reviewer.userId,
        role: "TECH_LEAD",
        status: "ACTIVE",
      });
    });
    afterAll(async () => {
      await db!.destroy();
    });

    it("saves, reloads, publishes, binds and executes the exact reviewed BPMN projection", async () => {
      const version = await call(
        "createTemplate",
        { projectId: project },
        { name: "BPMN reviewed lifecycle", category: "SOFTWARE_SUPPORT" },
      );
      const params = { versionId: version.id },
        xml = await legacyBpmn(definition, "BPMN reviewed lifecycle");
      const saved = await call("saveBpmn", params, { xml }, admin, {
        ifMatch: "1",
      });
      expect(saved.revision).toBe(2);
      const reloaded = await call("templateBpmn", params);
      expect(reloaded.xml).toBe(xml);
      expect((await call("validateTemplate", params)).valid).toBe(true);
      await expect(
        call("saveBpmn", params, { xml }, admin, { ifMatch: "1" }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      const publication = await call("reviewTemplate", params);
      await expect(approve(publication, admin)).rejects.toMatchObject({
        status: 403,
      });
      await approve(publication);
      const published = await call("templateVersion", params);
      expect(published.status).toBe("PUBLISHED");
      expect(object(published.definition).bpmnXml).toBe(xml);
      await expect(
        call("saveBpmn", params, { xml }, admin, { ifMatch: "2" }),
      ).rejects.toMatchObject({ code: "IMMUTABLE_DEFINITION" });
      await call(
        "createBinding",
        { projectId: project },
        { ticketType: "SOFTWARE_SUPPORT", templateVersionId: version.id },
      );
      const ticket = await call(
        "createTicket",
        { projectId: project },
        {
          type: "SOFTWARE_SUPPORT",
          title: "BPMN execution integration verification",
          description:
            "Synthetic request verifying the pinned XML-derived graph and independent review.",
        },
      );
      const instance = await call("start", { ticketId: ticket.id });
      expect(instance.template_version_id).toBe(version.id);
      await service!.processPending(tenant, project, "synthetic");
      const steps = await store!.find("steps", { instance_id: instance.id });
      expect(steps).toHaveLength(1);
      const request = (
        await store!.find("reviews", {
          attempt_id: steps[0]!.current_attempt_id,
          status: "PENDING",
        })
      )[0]!;
      await expect(approve(request, admin)).rejects.toMatchObject({
        status: 403,
      });
      await approve(request);
      expect(
        (await store!.find("instances", { id: instance.id }))[0]!.status,
      ).toBe("COMPLETED");
      expect((await store!.find("tickets", { id: ticket.id }))[0]!.status).toBe(
        "RESOLVED",
      );
      const clone = await call("cloneTemplate", params, {
        version: "clone-" + randomUUID(),
      });
      expect(object(clone.definition).bpmnXml).toBe(xml);
      expect(rows(object(clone.definition).nodes)).toHaveLength(3);
    });

    it("round-trips unsupported draft elements without permitting publication or cross-project access", async () => {
      const version = await call(
        "createTemplate",
        { projectId: project },
        { name: "BPMN subprocess draft", category: "SOFTWARE_SUPPORT" },
      );
      const params = { versionId: version.id };
      const xml = (
        await legacyBpmn(definition, "Subprocess authoring")
      ).replaceAll("bpmn:serviceTask", "bpmn:subProcess");
      await call("saveBpmn", params, { xml }, admin, { ifMatch: "1" });
      expect((await call("templateBpmn", params)).xml).toBe(xml);
      const validation = await call("validateTemplate", params);
      expect(validation.valid).toBe(false);
      expect(
        rows(validation.issues).some(
          (issue) => issue.code === "UNSUPPORTED_ELEMENT",
        ),
      ).toBe(true);
      await expect(call("reviewTemplate", params)).rejects.toMatchObject({
        code: "INVALID_DEFINITION",
      });
      expect((await call("templateVersion", params)).status).toBe("DRAFT");
      await expect(
        call(
          "templateBpmn",
          params,
          {},
          { userId: "demo-requester", tenantId: tenant },
        ),
      ).rejects.toMatchObject({ status: 404 });
      expect(
        text(
          (await store!.find("template_versions", { id: version.id }))[0]!
            .definition_hash,
        ),
      ).toMatch(/^sha256:/);
    });
  },
);
