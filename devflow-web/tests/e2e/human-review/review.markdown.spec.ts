import { createHash } from "node:crypto";
import { test, caseTest, expect } from "../../fixtures/test";
import { object, rows, text } from "../../fixtures/environment";
import { MarkdownReviewPage } from "../../pages/workspace";
import {
  qualityChecks,
  documentKinds,
  documentNames,
} from "../../selectors/contracts";
import {
  assertApproval,
  assertArtifacts,
  assertHumanGate,
} from "../../utils/assertions";

test(
  ...caseTest(
    "HITL-01",
    { requires: ["artifact-identity-metadata"] },
    async ({ system: s }) => {
      const run = await s.ready(),
        app = await s.app("reviewer");
      await app.openReview(text(run.review.id));
      await app.page
        .getByRole("button", { name: "input.md", exact: true })
        .click();
      const reader = app.page.getByRole("article", {
        name: "Markdown document",
      });
      await expect(reader).toContainText(text(run.ticket.title));
      for (const heading of [
        /Original business request/i,
        /Approved source scope/i,
        /Constraints/i,
        /Requested outcome/i,
      ])
        await expect(
          reader.getByRole("heading", { name: heading }),
        ).toBeVisible();
      await assertArtifacts(s, run);
    },
  ),
);
test(
  ...caseTest("HITL-02", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app("reviewer");
    await app.openReview(text(run.review.id));
    await app.page
      .getByRole("button", { name: "output.md", exact: true })
      .click();
    const reader = app.page.getByRole("article", { name: "Markdown document" });
    for (const heading of [
      /Executive summary/i,
      /Observed findings/i,
      /Possible causes/i,
      /Recommended next actions/i,
      /Risks and limitations/i,
      /References/i,
    ])
      await expect(
        reader.getByRole("heading", { name: heading }),
      ).toBeVisible();
    expect(
      object(object(run.attempt.result).analysis).businessDecision,
    ).toBeNull();
  }),
);
test(
  ...caseTest("HITL-03", { smoke: true }, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app("reviewer"),
      reviewPage = new MarkdownReviewPage(app);
    await app.openReview(text(run.review.id));
    const approve = app.page.getByRole("button", {
      name: "Approve exact package",
      exact: true,
    });
    await expect(approve).toBeDisabled();
    await reviewPage.readAll();
    await expect(approve).toBeDisabled();
    await app.page.getByLabel(qualityChecks[0], { exact: true }).check();
    await expect(approve).toBeDisabled();
    const invalid = s.decision(run.review);
    invalid.checklistResults = {
      answers_request: true,
      evidence_verified: false,
      uncertainty_clear: true,
      action_safe: true,
    };
    await (
      await s.api("reviewer")
    ).send("decision", {
      params: { reviewId: text(run.review.id) },
      body: invalid,
      expected: [422],
    });
    await assertHumanGate(s, run);
  }),
);
test(
  ...caseTest("HITL-04", { smoke: true }, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app("reviewer");
    await app.openReview(text(run.review.id));
    await new MarkdownReviewPage(app).approve();
    await assertApproval(s, run);
    const instance = await (
      await s.api()
    ).get("instance", { params: { instanceId: text(run.instance.id) } });
    expect(
      rows(instance.steps).find((step) => step.id === run.step.id)?.state,
    ).toBe("APPROVED");
  }),
);
test(
  ...caseTest("HITL-05", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app("reviewer");
    await app.openReview(text(run.review.id));
    await app.page
      .getByLabel("Decision", { exact: true })
      .selectOption("REQUEST_REWORK");
    await app.page
      .getByRole("button", { name: "Request rework", exact: true })
      .click();
    const feedback = app.page.getByLabel("Decision feedback");
    expect(
      await feedback.evaluate(
        (e) => (e as HTMLTextAreaElement).validity.valueMissing,
      ),
    ).toBe(true);
    const invalid = s.decision(run.review, "REQUEST_REWORK", "");
    await (
      await s.api("reviewer")
    ).send("decision", {
      params: { reviewId: text(run.review.id) },
      body: invalid,
      expected: [422],
    });
    await new MarkdownReviewPage(app).rework(
      "Synthetic reviewer: add a read-only DNS comparison and state the missing network evidence.",
    );
    const next = await s.ready(
      run.ticket,
      text(run.attempt.id),
      text(run.step.id),
    );
    expect(Number(next.attempt.number)).toBe(Number(run.attempt.number) + 1);
  }),
);
test(
  ...caseTest("HITL-06", { smoke: true }, async ({ system: s }) => {
    const run = await s.ready(),
      api = await s.api(),
      old = await api.artifact(text(run.attempt.id), "output"),
      app = await s.app("reviewer");
    await app.openReview(text(run.review.id));
    const feedback =
      "Add explicit read-only DNS verification; avoid confirming the root cause without new evidence.";
    await new MarkdownReviewPage(app).rework(feedback);
    const next = await s.ready(
      run.ticket,
      text(run.attempt.id),
      text(run.step.id),
    );
    expect(next.attempt.id).not.toBe(run.attempt.id);
    expect(await api.artifact(text(run.attempt.id), "output")).toBe(old);
    expect(await api.artifact(text(next.attempt.id), "output")).not.toBe(old);
    expect(object(next.attempt.inputSnapshot).feedback).toBe(feedback);
    expect(object(object(next.attempt.result).analysis).report).not.toEqual(
      object(object(run.attempt.result).analysis).report,
    );
    await assertHumanGate(s, next);
  }),
);
test(
  ...caseTest("HITL-07", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app("reviewer");
    await app.openReview(text(run.review.id));
    await app.page
      .getByLabel("Decision", { exact: true })
      .selectOption("REJECT");
    await app.page
      .getByLabel("Decision feedback")
      .fill(
        "Synthetic review rejects this proposal because the necessary evidence is unavailable.",
      );
    await app.page
      .getByRole("button", { name: "Reject package", exact: true })
      .click();
    await expect(app.page.getByText("REJECTED", { exact: true })).toBeVisible();
    const instance = await (
      await s.api()
    ).get("instance", { params: { instanceId: text(run.instance.id) } });
    expect(instance.status).toBe("REJECTED");
    expect(
      rows(instance.steps)
        .filter(
          (step) => Number(step.sequenceIndex) > Number(run.step.sequenceIndex),
        )
        .every((step) => rows(step.attempts).length === 0),
    ).toBe(true);
  }),
);
test(
  ...caseTest("HITL-08", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app("reviewer"),
      api = await s.api("reviewer");
    await app.openReview(text(run.review.id));
    const reviewPage = new MarkdownReviewPage(app);
    await reviewPage.readAll();
    await reviewPage.checkAll();
    const sent = app.page.waitForRequest(
      (r) =>
        r.method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/decisions"),
    );
    await app.page
      .getByRole("button", { name: "Approve exact package", exact: true })
      .dblclick();
    const request = await sent,
      key = request.headers()["idempotency-key"]!;
    expect(key).toBeTruthy();
    const again = await api.get("decision", {
      params: { reviewId: text(run.review.id) },
      body: object(request.postDataJSON()),
      key,
    });
    expect(again.id).toBeTruthy();
    await assertApproval(s, run);
    const instance = await (
        await s.api()
      ).get("instance", { params: { instanceId: text(run.instance.id) } }),
      next = rows(instance.steps).find(
        (step) =>
          Number(step.sequenceIndex) === Number(run.step.sequenceIndex) + 1,
      );
    if (next) expect(rows(next.attempts)).toHaveLength(1);
  }),
);
test(
  ...caseTest("HITL-09", {}, async ({ system: s }) => {
    const run = await s.ready(await s.create("APPLICATION_ACCESS")),
      app = await s.app();
    await app.openReview(text(run.review.id));
    await expect(
      app.page.getByRole("button", {
        name: "Approve exact package",
        exact: true,
      }),
    ).toBeDisabled();
    await (
      await s.api()
    ).send("decision", {
      params: { reviewId: text(run.review.id) },
      body: s.decision(run.review),
      expected: [403],
    });
    await assertHumanGate(s, run);
  }),
);
test(
  ...caseTest("HITL-10", {}, async ({ system: s }) => {
    const run = await s.ready(),
      api = await s.api("cityReviewer"),
      app = await s.app("cityReviewer");
    const response = await api.send("review", {
      params: { reviewId: text(run.review.id) },
      expected: [403, 404],
    });
    expect(await response.text()).not.toContain(text(run.review.targetHash));
    await api.send("decision", {
      params: { reviewId: text(run.review.id) },
      body: s.decision(run.review),
      expected: [403, 404],
    });
    await app.route("/approvals/" + encodeURIComponent(text(run.review.id)));
    await expect(app.page.getByRole("alert")).toBeVisible();
    await expect(
      app.page.getByText(text(run.ticket.title), { exact: true }),
    ).toHaveCount(0);
    await assertHumanGate(s, run);
  }),
);
test(
  ...caseTest(
    "HITL-11",
    { requires: ["scenario-control", "mutable-action-fixture"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("immutable-action-review"),
        api = await s.api("reviewer"),
        reviewId = text(scenario.resources.reviewId),
        review = await api.get("review", { params: { reviewId } }),
        app = await s.app("reviewer");
      await app.openReview(reviewId);
      await s.control.act("revise-action-payload", scenario.resources);
      await api.send("decision", {
        params: { reviewId },
        body: s.decision(review),
        expected: [409],
      });
      const observed = await s.control.inspect(scenario.resources);
      expect(observed.approvedDecisions).toBe(0);
      expect(observed.externalWrites).toBe(0);
      const fresh = await api.get("review", {
        params: { reviewId: text(observed.currentReviewId) },
      });
      expect(fresh.targetHash).not.toBe(review.targetHash);
      expect(fresh.status).toBe("PENDING");
    },
  ),
);
test(
  ...caseTest("HITL-12", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app("reviewer");
    await app.openReview(text(run.review.id));
    await new MarkdownReviewPage(app).rework(
      "Synthetic comparison: add read-only DNS verification and document the remaining evidence gap.",
    );
    const next = await s.ready(
      run.ticket,
      text(run.attempt.id),
      text(run.step.id),
    );
    await app.openRuntime(text(run.instance.id));
    await expect(
      app.page.getByRole("heading", {
        name: "Compare immutable attempts",
        exact: true,
      }),
    ).toBeVisible();
    const before = app.page
      .locator("section")
      .filter({
        has: app.page.getByRole("heading", {
          name: "Previous output",
          exact: true,
        }),
      })
      .last();
    const after = app.page
      .locator("section")
      .filter({
        has: app.page.getByRole("heading", {
          name: "Current output",
          exact: true,
        }),
      })
      .last();
    await expect(before.getByRole("article")).toBeVisible();
    await expect(after.getByRole("article")).toContainText(/DNS|reviewer/i);
    expect(object(object(next.attempt.result).analysis).report).not.toEqual(
      object(object(run.attempt.result).analysis).report,
    );
  }),
);
test(
  ...caseTest(
    "HITL-13",
    { requires: ["artifact-identity-metadata"] },
    async ({ system: s }) => {
      const run = await s.ready(),
        app = await s.app("reviewer");
      await app.openReview(text(run.review.id));
      await new MarkdownReviewPage(app).rework(
        "Prepare a revised package with explicit DNS verification and preserve the original evidence.",
      );
      const next = await s.ready(
        run.ticket,
        text(run.attempt.id),
        text(run.step.id),
      );
      await app.openRuntime(text(run.instance.id));
      for (const kind of documentKinds) {
        await app.page
          .getByRole("button", { name: kind + ".md", exact: true })
          .click();
        const event = app.page.waitForEvent("download");
        await app.page
          .getByRole("button", {
            name: "Download " + documentNames[kind],
            exact: true,
          })
          .click();
        const download = await event,
          stream = await download.createReadStream();
        expect(stream).not.toBeNull();
        const chunks: Buffer[] = [];
        for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
        const content = Buffer.concat(chunks).toString("utf8");
        expect(content).toBe(
          await (await s.api()).artifact(text(next.attempt.id), kind),
        );
        expect(content).toContain(text(next.attempt.id));
        expect(content).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{12,}/);
        const manifest = object(
          object(object(next.attempt.result).analysis).manifest,
        );
        expect(
          "sha256:" + createHash("sha256").update(content).digest("hex"),
        ).toBe(object(object(manifest.files)[documentNames[kind]]).contentHash);
      }
    },
  ),
);
test(
  ...caseTest(
    "HITL-14",
    { requires: ["scenario-control", "worker-restart", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("awaiting-review"),
        api = await s.api("reviewer"),
        attemptId = text(scenario.resources.attemptId),
        before = await api.get("attempt", { params: { attemptId } }),
        app = await s.app("reviewer");
      await app.openReview(text(scenario.resources.reviewId));
      await s.control.inject("worker.restart", scenario.resources);
      await s.control.act("await-worker-ready", scenario.resources);
      await app.reload();
      const after = await api.get("attempt", { params: { attemptId } });
      expect(after.result).toEqual(before.result);
      expect(after.state).toBe("WAITING_REVIEW");
      expect(
        (await s.control.inspect(scenario.resources)).approvedDecisions,
      ).toBe(0);
      await expect(
        app.page.getByRole("button", {
          name: "Approve exact package",
          exact: true,
        }),
      ).toBeDisabled();
    },
  ),
);
