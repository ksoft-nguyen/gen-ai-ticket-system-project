import { test, caseTest, expect } from "../../fixtures/test";
import { object, rows, text } from "../../fixtures/environment";
import { MarkdownReviewPage } from "../../pages/workspace";
import {
  assertApproval,
  assertHumanGate,
  faultScenario,
  waitAttempt,
} from "../../utils/assertions";
import { cloneTemplate, publishDraft } from "../../utils/templates";

test(
  ...caseTest("WR-01", {}, async ({ system: s }) => {
    const run = await s.ready(),
      api = await s.api(),
      versionId = text(run.instance.templateVersionId);
    expect(versionId).toBe(s.env.fixture.templates.SOFTWARE_SUPPORT);
    const template = await api.get("templateVersion", {
      params: { versionId },
    });
    const before = rows(run.instance.steps).map((step) => ({
      id: step.id,
      name: object(step.node).name,
      config: object(step.node).config,
    }));
    const app = await s.app();
    await app.openRuntime(text(run.instance.id));
    await app.reload();
    const persisted = await api.get("instance", {
      params: { instanceId: text(run.instance.id) },
    });
    expect(persisted.templateVersionId).toBe(versionId);
    expect(template.status).toBe("PUBLISHED");
    expect(
      rows(persisted.steps).map((step) => ({
        id: step.id,
        name: object(step.node).name,
        config: object(step.node).config,
      })),
    ).toEqual(before);
  }),
);
test(
  ...caseTest("WR-02", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app();
    await app.openRuntime(text(run.instance.id));
    const definition = object(
      (
        await (
          await s.api()
        ).get("templateVersion", {
          params: { versionId: text(run.instance.templateVersionId) },
        })
      ).definition,
    );
    const executable = rows(definition.nodes).filter(
      (n) => !["start", "end"].includes(String(n.kind)),
    );
    expect(
      rows(run.instance.steps).map((step) => object(step.node).name),
    ).toEqual(executable.map((n) => n.name));
    for (const node of executable)
      await expect(
        app.page.getByRole("button", { name: text(node.name), exact: true }),
      ).toBeVisible();
  }),
);
test(
  ...caseTest("WR-03", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app();
    await app.openRuntime(text(run.instance.id));
    const current = app.page.getByTestId("runtime-step-" + String(run.step.id));
    await expect(current).toHaveAttribute("aria-pressed", "true");
    await expect(
      app.page.getByTestId("attempt-" + String(run.attempt.id)),
    ).toContainText("WAITING_REVIEW");
    expect(
      rows(run.instance.steps)
        .filter(
          (step) => Number(step.sequenceIndex) < Number(run.step.sequenceIndex),
        )
        .every((step) => step.state === "APPROVED"),
    ).toBe(true);
  }),
);
test(
  ...caseTest(
    "WR-04",
    { requires: ["artifact-identity-metadata"] },
    async ({ system: s }) => {
      const run = await s.ready(),
        input = await (await s.api()).artifact(text(run.attempt.id), "input"),
        app = await s.app();
      await app.openRuntime(text(run.instance.id));
      await app.page
        .getByRole("button", { name: "input.md", exact: true })
        .click();
      await expect(
        app.page.getByRole("article", { name: "Markdown document" }),
      ).toContainText(text(run.ticket.title));
      for (const expected of [
        run.ticket.id,
        s.env.fixture.payProject,
        run.attempt.id,
        run.instance.templateVersionId,
      ])
        expect(input).toContain(String(expected));
    },
  ),
);
test(
  ...caseTest("WR-05", {}, async ({ system: s }) => {
    const run = await s.ready(),
      api = await s.api("reviewer"),
      app = await s.app();
    await app.openRuntime(text(run.instance.id));
    await assertHumanGate(s, run);
    await api.send("retry", {
      params: { attemptId: text(run.attempt.id) },
      body: { reason: "Attempt to bypass pending review" },
      expected: [409],
    });
    await api.send("start", {
      params: { ticketId: text(run.ticket.id) },
      expected: [409],
    });
    const decision = s.decision(run.review);
    decision.checklistResults = {};
    await api.send("decision", {
      params: { reviewId: text(run.review.id) },
      body: decision,
      expected: [422],
    });
    await assertHumanGate(s, run);
  }),
);
test(
  ...caseTest("WR-06", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app("reviewer");
    await app.openReview(text(run.review.id));
    await new MarkdownReviewPage(app).approve();
    await assertApproval(s, run);
    const instance = await (
      await s.api()
    ).get("instance", { params: { instanceId: text(run.instance.id) } });
    const ordered = rows(instance.steps).sort(
        (a, b) => Number(a.sequenceIndex) - Number(b.sequenceIndex),
      ),
      next = ordered.find(
        (step) => Number(step.sequenceIndex) > Number(run.step.sequenceIndex),
      );
    expect(ordered.find((step) => step.id === run.step.id)?.state).toBe(
      "APPROVED",
    );
    if (next) {
      expect(instance.currentStepId).toBe(next.id);
      expect(rows(next.attempts)).toHaveLength(1);
    } else expect(instance.status).toBe("COMPLETED");
  }),
);
test(
  ...caseTest(
    "WR-07",
    { requires: ["scenario-control", "gateway-runtime", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("deterministic-gateway-rules"),
        api = await s.api("reviewer");
      for (const [field, decision] of [
        ["approvedReviewId", "APPROVE"],
        ["rejectedReviewId", "REJECT"],
      ] as const) {
        const reviewId = text(scenario.resources[field]),
          review = await api.get("review", { params: { reviewId } });
        await api.get("decision", {
          params: { reviewId },
          body: s.decision(
            review,
            decision,
            "Synthetic rule-branch verification",
          ),
        });
      }
      const observed = await s.control.inspect(scenario.resources);
      expect(observed.approvedBranchNodeId).toBe(
        scenario.expected.approvedBranchNodeId,
      );
      expect(observed.rejectedBranchNodeId).toBe(
        scenario.expected.rejectedBranchNodeId,
      );
      expect(observed.aiRuleOverrides).toBe(0);
      const app = await s.app("reviewer");
      await app.openRuntime(text(scenario.resources.approvedInstanceId));
      await expect(
        app.page
          .getByText(text(scenario.expected.approvedBranchName), {
            exact: true,
          })
          .first(),
      ).toBeVisible();
    },
  ),
);
test(
  ...caseTest(
    "WR-08",
    { requires: ["scenario-control", "parallel-runtime", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("parallel-join"),
        api = await s.api("reviewer");
      const decide = async (reviewId: string) => {
        const review = await api.get("review", { params: { reviewId } });
        await api.get("decision", {
          params: { reviewId },
          body: s.decision(review),
        });
      };
      await decide(text(scenario.resources.firstReviewId));
      const before = await s.control.inspect(scenario.resources);
      expect(before.joinReleased).toBe(false);
      expect(before.downstreamAttempts).toBe(0);
      await decide(text(scenario.resources.secondReviewId));
      await expect
        .poll(
          async () =>
            (await s.control.inspect(scenario.resources)).joinReleased,
          { timeout: 30000, intervals: [200, 500, 1000] },
        )
        .toBe(true);
      const after = await s.control.inspect(scenario.resources);
      expect(after.downstreamAttempts).toBe(1);
      expect(after.joinTokens).toBe(2);
      const app = await s.app("reviewer");
      await app.openRuntime(text(scenario.resources.instanceId));
      await expect(
        app.page.getByTestId(
          "runtime-step-" + text(scenario.expected.nextStepId),
        ),
      ).toHaveAttribute("aria-pressed", "true");
    },
  ),
);
test(
  ...caseTest("WR-09", {}, async ({ system: s }) => {
    const run = await s.ready(),
      before = rows(run.instance.steps).map((step) => object(step.node)),
      { api, draft } = await cloneTemplate(s);
    const definition = object(draft.definition);
    definition.nodes = rows(definition.nodes).map((n) =>
      n.kind === "ai" ? { ...n, name: "New version investigation" } : n,
    );
    const updated = await api.get("saveDefinition", {
      params: { versionId: text(draft.id) },
      version: draft.revision,
      body: definition,
    });
    await publishDraft(s, updated);
    const current = await (
      await s.api()
    ).get("instance", { params: { instanceId: text(run.instance.id) } });
    expect(current.templateVersionId).toBe(run.instance.templateVersionId);
    expect(rows(current.steps).map((step) => object(step.node))).toEqual(
      before,
    );
    const app = await s.app();
    await app.openRuntime(text(run.instance.id));
    await expect(
      app.page.getByText("New version investigation", { exact: true }),
    ).toHaveCount(0);
  }),
);
test(
  ...caseTest(
    "WR-10",
    { requires: ["scenario-control", "runtime-history-fixture"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("runtime-status-history"),
        api = await s.api("reviewer"),
        app = await s.app("reviewer");
      const first = await api.get("instances", {
        params: { projectId: s.env.fixture.payProject },
        query: { limit: 1 },
      });
      expect(rows(first.items)).toHaveLength(1);
      expect(object(first.page).hasMore).toBe(true);
      const second = await api.get("instances", {
        params: { projectId: s.env.fixture.payProject },
        query: { limit: 1, cursor: text(object(first.page).nextCursor) },
      });
      expect(rows(second.items)[0]!.id).not.toBe(rows(first.items)[0]!.id);
      for (const resource of rows(scenario.resources.runs)) {
        const instanceId = text(resource.id),
          instance = await api.get("instance", { params: { instanceId } });
        expect(instance.status).toBe(resource.status);
        const history = await api.list("history", { params: { instanceId } });
        expect(history.length).toBeGreaterThan(0);
        await app.openRuntime(instanceId);
        await expect(
          app.page.getByText(text(resource.status), { exact: true }).first(),
        ).toBeVisible();
      }
    },
  ),
);
test(
  ...caseTest("WR-11", {}, async ({ system: s }) => {
    const { api, draft } = await cloneTemplate(s),
      definition = object(draft.definition);
    definition.nodes = rows(definition.nodes).map((n) =>
      n.kind === "ai"
        ? { ...n, config: { operation: "grant_admin_access" } }
        : n,
    );
    await api.get("saveDefinition", {
      params: { versionId: text(draft.id) },
      version: draft.revision,
      body: definition,
    });
    const validation = await api.get("validateTemplate", {
      params: { versionId: text(draft.id) },
    });
    expect(validation.valid).toBe(false);
    await api.send("reviewTemplate", {
      params: { versionId: text(draft.id) },
      expected: [422],
    });
    const app = await s.app("admin");
    await app.openTemplate(text(draft.id));
    await app.page
      .getByRole("button", { name: "Validate graph", exact: true })
      .click();
    await expect(app.page.getByRole("dialog")).toContainText(
      /operation|unsupported/i,
    );
  }),
);
test(
  ...caseTest(
    "WR-12",
    { requires: ["scenario-control", "model-faults"] },
    async ({ system: s }) => {
      const scenario = await faultScenario(s, "model.invalid-json"),
        original = await waitAttempt(s, text(scenario.resources.attemptId), [
          "FAILED",
        ]);
      await s.control.act("clear-provider-faults", scenario.resources);
      const api = await s.api("reviewer"),
        next = await api.get("retry", {
          params: { attemptId: text(original.id) },
          body: { reason: "Provider restored; retry synthetic investigation" },
        });
      expect(next.id).not.toBe(original.id);
      expect(Number(next.number)).toBe(Number(original.number) + 1);
      const ticket = await (
          await s.api()
        ).get("ticketDetail", {
          params: {
            projectId: s.env.fixture.payProject,
            ticketId: text(scenario.resources.ticketId),
          },
        }),
        run = await s.ready(ticket, text(original.id));
      await assertHumanGate(s, run);
      const app = await s.app();
      await app.openRuntime(text(run.instance.id));
      await expect(
        app.page.getByText("WAITING_REVIEW", { exact: true }).first(),
      ).toBeVisible();
    },
  ),
);
