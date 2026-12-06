import { test, caseTest, expect } from "../../fixtures/test";
import { object, rows, text } from "../../fixtures/environment";
import { TicketsPage, MarkdownReviewPage } from "../../pages/workspace";
import {
  analysisOf,
  assertApproval,
  assertArtifacts,
} from "../../utils/assertions";

test(
  ...caseTest("AUD-01", {}, async ({ system: s }) => {
    const app = await s.app(),
      ticketId = await new TicketsPage(app).create({
        type: "SOFTWARE_SUPPORT",
        title: s.namespace + " audit intake",
        description:
          "Synthetic audit test for an authorized UAT investigation.",
      });
    s.track("ticket", ticketId);
    const audit = await s.audit(ticketId),
      actor = (await s.api()).actor;
    expect(audit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "Ticket created",
          actorId: actor.userId,
          projectId: s.env.fixture.payProject,
        }),
      ]),
    );
    const event = audit.find((a) => a.action === "Ticket created")!;
    expect(event.correlationId).toBeTruthy();
    expect(Number.isNaN(Date.parse(text(event.createdAt)))).toBe(false);
    const admin = await s.app("admin");
    await admin.navigate("audit");
    await expect(
      admin.page.getByRole("heading", {
        name: "Audit & Workflow History",
        exact: true,
      }),
    ).toBeVisible();
  }),
);
test(
  ...caseTest(
    "AUD-02",
    { requires: ["artifact-identity-metadata"] },
    async ({ system: s }) => {
      const run = await s.ready(),
        analysis = analysisOf(run);
      expect(object(analysis.provenance).promptVersion).toBeTruthy();
      expect(object(analysis.usage).model).toBeTruthy();
      expect(object(analysis.manifest).attemptId).toBe(run.attempt.id);
      expect(run.ticket.correlationId).toBeTruthy();
      await assertArtifacts(s, run);
      const app = await s.app();
      await app.openRuntime(text(run.instance.id));
      await app.page
        .getByText("Artifact hashes and citations", { exact: true })
        .click();
      await expect(
        app.page
          .getByText(String(rows(run.attempt.artifacts)[0]!.contentHash), {
            exact: false,
          })
          .first(),
      ).toBeVisible();
    },
  ),
);
test(
  ...caseTest(
    "AUD-03",
    { requires: ["scenario-control", "execution-ledger"] },
    async ({ system: s }) => {
      const run = await s.ready();
      await s.control.provision("observe-existing-run", {
        instanceId: run.instance.id,
      });
      const app = await s.app("reviewer");
      await app.openReview(text(run.review.id));
      await new MarkdownReviewPage(app).approve();
      await assertApproval(s, run);
      const observed = await s.control.inspect({
        instanceId: run.instance.id,
        attemptId: run.attempt.id,
      });
      expect(observed.decisionCount).toBe(1);
      const decision = object(observed.decision);
      expect(decision).toMatchObject({
        actorId: (await s.api("reviewer")).actor.userId,
        targetHash: run.review.targetHash,
        attemptId: run.attempt.id,
      });
      expect(
        Object.values(object(decision.checklistResults)).every(
          (v) => v === true,
        ),
      ).toBe(true);
      expect(text(decision.decidedAt)).toMatch(/Z$|\+00:00$/);
      await s.control
        .act("attempt-decision-update", {
          decisionId: decision.id,
          feedback: "Tamper attempt",
        })
        .then((result) => expect([403, 409]).toContain(result.status));
      expect(
        object(
          (await s.control.inspect({ instanceId: run.instance.id })).decision,
        ),
      ).toEqual(decision);
    },
  ),
);
test(
  ...caseTest("AUD-04", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app("reviewer");
    await app.openReview(text(run.review.id));
    const feedback =
      "Synthetic audit review: add explicit read-only DNS verification and document missing evidence.";
    await new MarkdownReviewPage(app).rework(feedback);
    const next = await s.ready(
      run.ticket,
      text(run.attempt.id),
      text(run.step.id),
    );
    await app.openRuntime(text(run.instance.id));
    await app.reload();
    const attempts = await (
      await s.api()
    ).list("attempts", { params: { stepId: text(run.step.id) } });
    expect(attempts.map((a) => a.id)).toEqual(
      expect.arrayContaining([run.attempt.id, next.attempt.id]),
    );
    expect(attempts.find((a) => a.id === next.attempt.id)?.feedback).toBe(
      feedback,
    );
    await expect(
      app.page.getByLabel("Attempt", { exact: true }).getByRole("option"),
    ).toHaveCount(2);
    expect(
      await (await s.api()).artifact(text(next.attempt.id), "input"),
    ).toContain(feedback);
  }),
);
test(
  ...caseTest("AUD-05", {}, async ({ system: s }) => {
    const api = await s.api("cityReviewer"),
      events = await api.list("audit", {
        params: { projectId: s.env.fixture.cityProject },
        query: { limit: 100 },
      });
    expect(events.every((e) => e.projectId === s.env.fixture.cityProject)).toBe(
      true,
    );
    expect(JSON.stringify(events)).not.toContain(
      s.env.fixture.knowledge.payCanary,
    );
    await api.send("audit", {
      params: { projectId: s.env.fixture.payProject },
      expected: [403, 404],
    });
    const app = await s.app("cityReviewer");
    await app.navigate("audit");
    await expect(
      app.page.getByText(s.env.fixture.knowledge.payCanary, { exact: false }),
    ).toHaveCount(0);
  }),
);
test(
  ...caseTest(
    "AUD-06",
    { requires: ["scenario-control", "redaction-fixture", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("synthetic-secret-redaction"),
        api = await s.api(),
        app = await s.app();
      const attempt = await api.get("attempt", {
        params: { attemptId: text(scenario.resources.attemptId) },
      });
      const canaries = scenario.expected.secretCanaries as string[];
      for (const kind of ["input", "output", "review"]) {
        const content = await api.artifact(text(attempt.id), kind);
        for (const canary of canaries) expect(content).not.toContain(canary);
      }
      const telemetry = await s.control.inspect(scenario.resources);
      for (const canary of canaries)
        expect(JSON.stringify(telemetry)).not.toContain(canary);
      await app.openRuntime(text(scenario.resources.instanceId));
      for (const canary of canaries)
        await expect(app.page.getByText(canary, { exact: false })).toHaveCount(
          0,
        );
    },
  ),
);
