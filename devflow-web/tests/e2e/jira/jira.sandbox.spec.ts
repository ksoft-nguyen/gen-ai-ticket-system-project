import { test, caseTest, expect } from "../../fixtures/test";
import { object, rows, text } from "../../fixtures/environment";
import { jiraDraft } from "../../utils/jira";
import { MarkdownReviewPage } from "../../pages/workspace";

test(
  ...caseTest(
    "JIRA-01",
    { requires: ["scenario-control", "jira-sandbox", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("jira-approved-artifacts"),
        app = await s.app("admin");
      await app.navigate("jira");
      await app.page
        .getByRole("button", { name: "Create Jira draft", exact: true })
        .click();
      const dialog = app.page.getByRole("dialog");
      await dialog
        .getByLabel("Source ticket")
        .selectOption(text(scenario.resources.ticketId));
      await dialog.getByRole("checkbox").first().check();
      await dialog
        .getByLabel("Jira connector")
        .selectOption(text(scenario.resources.connectorId));
      const title = s.namespace + " sandbox defect";
      await dialog.getByLabel("Issue title").fill(title);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog).not.toBeVisible();
      const drafts = await (
        await s.api("admin")
      ).list("drafts", {
        params: { projectId: s.env.fixture.payProject },
        query: { ticketId: text(scenario.resources.ticketId), limit: 100 },
      });
      const selected = drafts.find(
        (d) => d.ticketId === scenario.resources.ticketId,
      )!;
      expect(selected).toBeTruthy();
      s.track("jira-draft", selected.id);
      const draft = await (
          await s.api("admin")
        ).get("draft", { params: { draftId: text(selected.id) } }),
        revision = rows(draft.revisions).find(
          (r) => r.id === draft.currentRevisionId,
        )!;
      expect(object(revision.exactPayload)).toMatchObject({
        title,
        issueType: "Bug",
        projectKey: scenario.expected.sandboxProjectKey,
      });
      expect((await s.control.inspect(scenario.resources)).externalWrites).toBe(
        0,
      );
    },
  ),
);
test(
  ...caseTest(
    "JIRA-02",
    { requires: ["scenario-control", "jira-sandbox", "execution-ledger"] },
    async ({ system: s }) => {
      const { scenario, draft, revision } = await jiraDraft(s);
      const denied = await s.control.act(
        "dispatch-jira-execution",
        {
          draftId: draft.id,
          revisionId: revision.id,
          actorId: (await s.api("admin")).actor.userId,
        },
        (await s.api("admin")).actor,
      );
      expect([403, 409, 422]).toContain(denied.status);
      expect(
        (await s.control.inspect({ ...scenario.resources, draftId: draft.id }))
          .externalWrites,
      ).toBe(0);
      expect(
        (
          await (
            await s.api("admin")
          ).get("draft", { params: { draftId: text(draft.id) } })
        ).status,
      ).toBe("DRAFT");
    },
  ),
);
test(
  ...caseTest(
    "JIRA-03",
    { requires: ["scenario-control", "jira-sandbox", "execution-ledger"] },
    async ({ system: s }) => {
      const { scenario, api, draft, revision } = await jiraDraft(s),
        request = await api.get("reviewDraft", {
          params: { revisionId: text(revision.id) },
        }),
        app = await s.app("reviewer");
      await app.openReview(text(request.id));
      await new MarkdownReviewPage(app).approve(false);
      await expect
        .poll(
          async () =>
            (
              await s.control.inspect({
                ...scenario.resources,
                draftId: draft.id,
              })
            ).externalWrites,
          { timeout: 90000, intervals: [300, 800, 2000] },
        )
        .toBe(1);
      const observed = await s.control.inspect({
        ...scenario.resources,
        draftId: draft.id,
      });
      expect(observed.issueKey).toMatch(
        new RegExp(
          "^" + String(scenario.expected.sandboxProjectKey) + "-\\d+$",
        ),
      );
      expect(observed.executionCount).toBe(1);
      await s.control.act(
        "dispatch-jira-execution",
        {
          draftId: draft.id,
          revisionId: revision.id,
          actorId: (await s.api("reviewer")).actor.userId,
        },
        (await s.api("reviewer")).actor,
      );
      expect(
        (await s.control.inspect({ ...scenario.resources, draftId: draft.id }))
          .externalWrites,
      ).toBe(1);
    },
  ),
);
test(
  ...caseTest(
    "JIRA-04",
    {
      requires: [
        "scenario-control",
        "jira-sandbox",
        "execution-ledger",
        "held-external-execution",
      ],
    },
    async ({ system: s }) => {
      const { scenario, api, draft, revision } = await jiraDraft(s);
      await s.control.act("hold-external-execution", { draftId: draft.id });
      const request = await api.get("reviewDraft", {
          params: { revisionId: text(revision.id) },
        }),
        reviewer = await s.api("reviewer"),
        review = await reviewer.get("review", {
          params: { reviewId: text(request.id) },
        });
      await reviewer.get("decision", {
        params: { reviewId: text(review.id) },
        body: s.decision(review),
      });
      await api.get("reviseDraft", {
        params: { draftId: text(draft.id) },
        version: (
          await api.get("draft", { params: { draftId: text(draft.id) } })
        ).version,
        body: {
          title: s.namespace + " revised issue",
          description:
            "Changed synthetic issue payload requires a new approval",
          issueType: "Bug",
        },
      });
      const denied = await s.control.act(
        "dispatch-jira-execution",
        {
          draftId: draft.id,
          revisionId: revision.id,
          actorId: reviewer.actor.userId,
        },
        reviewer.actor,
      );
      expect([403, 409, 422]).toContain(denied.status);
      const current = await api.get("draft", {
        params: { draftId: text(draft.id) },
      });
      expect(current.currentRevisionId).not.toBe(revision.id);
      expect(
        (await s.control.inspect({ ...scenario.resources, draftId: draft.id }))
          .externalWrites,
      ).toBe(0);
    },
  ),
);
test(
  ...caseTest(
    "JIRA-05",
    {
      requires: [
        "scenario-control",
        "jira-sandbox",
        "execution-ledger",
        "jira-faults",
      ],
    },
    async ({ system: s }) => {
      const { scenario, api, draft, revision } = await jiraDraft(s);
      await s.control.inject("jira.transient", { draftId: draft.id });
      const request = await api.get("reviewDraft", {
          params: { revisionId: text(revision.id) },
        }),
        reviewer = await s.api("reviewer"),
        review = await reviewer.get("review", {
          params: { reviewId: text(request.id) },
        });
      await reviewer.get("decision", {
        params: { reviewId: text(review.id) },
        body: s.decision(review),
      });
      await expect
        .poll(
          async () =>
            (
              await s.control.inspect({
                ...scenario.resources,
                draftId: draft.id,
              })
            ).executionState,
          { timeout: 90000, intervals: [300, 800, 2000] },
        )
        .toBe("SUCCEEDED");
      const observed = await s.control.inspect({
        ...scenario.resources,
        draftId: draft.id,
      });
      expect(observed.externalWrites).toBe(1);
      expect(observed.executionCount).toBe(1);
      expect(observed.distinctIdempotencyKeys).toBe(1);
      expect(Number(observed.outboundAttempts)).toBeGreaterThan(1);
    },
  ),
);
test(
  ...caseTest(
    "JIRA-06",
    { requires: ["scenario-control", "jira-sandbox", "execution-ledger"] },
    async ({ system: s }) => {
      const { scenario, draft, revision } = await jiraDraft(s),
        requester = await s.api();
      const denied = await s.control.act(
        "dispatch-jira-execution",
        {
          draftId: draft.id,
          revisionId: revision.id,
          actorId: requester.actor.userId,
        },
        requester.actor,
      );
      expect([403, 404]).toContain(denied.status);
      expect(
        (await s.control.inspect({ ...scenario.resources, draftId: draft.id }))
          .externalWrites,
      ).toBe(0);
      const app = await s.app();
      await app.navigate("jira");
      await expect(
        app.page.getByRole("button", {
          name: "Create Jira draft",
          exact: true,
        }),
      ).toHaveCount(0);
    },
  ),
);
