import { test, caseTest, expect } from "../../fixtures/test";
import { object, rows, text } from "../../fixtures/environment";
import { MarkdownReviewPage } from "../../pages/workspace";
import {
  faultScenario,
  waitAttempt,
  noExternalEffects,
} from "../../utils/assertions";

test(
  ...caseTest(
    "REC-01",
    { requires: ["scenario-control", "broker-faults", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("held-ai-attempt");
      await s.control.inject("broker.duplicate", {
        ...scenario.resources,
        copies: 2,
      });
      await s.control.act("release-ai-step", scenario.resources);
      const attempt = await waitAttempt(s, text(scenario.resources.attemptId), [
        "WAITING_REVIEW",
      ]);
      const observed = await s.control.inspect(scenario.resources);
      expect(observed.stepCompletionCount).toBe(1);
      expect(observed.manifestCount).toBe(1);
      expect(observed.reviewCount).toBe(1);
      expect(Number(observed.acknowledgedDuplicates)).toBeGreaterThanOrEqual(1);
      expect(attempt.state).toBe("WAITING_REVIEW");
      const app = await s.app();
      await app.openRuntime(text(scenario.resources.instanceId));
      await expect(
        app.page.getByText("WAITING_REVIEW", { exact: true }).first(),
      ).toBeVisible();
    },
  ),
);
test(
  ...caseTest(
    "REC-02",
    {
      smoke: true,
      requires: ["scenario-control", "worker-restart", "execution-ledger"],
    },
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
      expect(after.state).toBe("WAITING_REVIEW");
      expect(after.result).toEqual(before.result);
      const pending = await noExternalEffects(s, scenario.resources);
      expect(pending.approvedDecisions).toBe(0);
      expect(pending.reviewCount).toBe(1);
      await new MarkdownReviewPage(app).approve();
      const observed = await s.control.inspect(scenario.resources);
      expect(observed.approvedDecisions).toBe(1);
      expect(observed.nextStepSchedules).toBe(1);
    },
  ),
);
test(
  ...caseTest(
    "REC-03",
    {
      requires: [
        "scenario-control",
        "response-loss-fault",
        "simulated-business-actions",
        "execution-ledger",
      ],
    },
    async ({ system: s }) => {
      const scenario = await s.control.provision("approved-simulated-action");
      await s.control.inject("response.loss-after-commit", scenario.resources);
      const command = {
        ...scenario.resources,
        idempotencyKey: s.namespace + "-action",
        actorId: (await s.api("approver")).actor.userId,
      };
      await s.control.act(
        "execute-approved-simulated-action",
        command,
        (await s.api("approver")).actor,
      );
      const replay = await s.control.act(
        "execute-approved-simulated-action",
        command,
        (await s.api("approver")).actor,
      );
      expect(replay.reusedResult).toBe(true);
      const observed = await s.control.inspect(scenario.resources);
      expect(observed.executionCount).toBe(1);
      expect(Number(observed.grants) + Number(observed.allocations)).toBe(1);
      expect(observed.externalWrites).toBe(0);
      const app = await s.app("approver");
      await app.openRuntime(text(scenario.resources.instanceId));
      await expect(
        app.page.getByText("SUCCEEDED", { exact: true }).first(),
      ).toBeVisible();
    },
  ),
);
test(
  ...caseTest(
    "REC-04",
    { requires: ["scenario-control", "model-faults", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await faultScenario(s, "model.outage"),
        attempt = await waitAttempt(s, text(scenario.resources.attemptId), [
          "FAILED",
        ]);
      expect(attempt.result).toBeNull();
      const observed = await noExternalEffects(s, scenario.resources);
      expect(observed.providerCalls).toBeGreaterThan(0);
      expect(observed.providerCalls).toBeLessThanOrEqual(
        Number(scenario.expected.maxProviderCalls),
      );
      expect(observed.durationMs).toBeLessThanOrEqual(
        Number(scenario.expected.maxDurationMs),
      );
      expect(observed.approvedDecisions).toBe(0);
      const app = await s.app();
      await app.openRuntime(text(scenario.resources.instanceId));
      await expect(app.page.getByRole("alert")).toBeVisible();
      expect(await s.audit(text(scenario.resources.attemptId))).not.toEqual([]);
    },
  ),
);
test(
  ...caseTest(
    "REC-05",
    { requires: ["scenario-control", "retrieval-faults", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await faultScenario(s, "retrieval.outage"),
        attempt = await waitAttempt(s, text(scenario.resources.attemptId), [
          "FAILED",
          "WAITING_REVIEW",
        ]);
      if (attempt.state === "WAITING_REVIEW") {
        const result = object(attempt.result);
        for (const citation of rows(result.citations))
          expect(
            scenario.expected.allowedFallbackChunkIds as string[],
          ).toContain(citation.chunkId);
        expect(
          String(object(object(result.analysis).provenance).retrievalMode),
        ).toMatch(/fallback|unavailable|No approved/i);
      } else expect(attempt.result).toBeNull();
      const observed = await noExternalEffects(s, scenario.resources);
      expect(observed.fabricatedCitationCount).toBe(0);
      const app = await s.app();
      await app.openRuntime(text(scenario.resources.instanceId));
      await expect(
        app.page.getByText(/FAILED|WAITING_REVIEW/).first(),
      ).toBeVisible();
    },
  ),
);
test(
  ...caseTest(
    "REC-06",
    { requires: ["scenario-control", "held-ai-step"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("held-ai-attempt"),
        api = await s.api(),
        app = await s.app(),
        attemptId = text(scenario.resources.attemptId);
      const pending = await api.get("attempt", { params: { attemptId } });
      expect(["QUEUED", "RUNNING"]).toContain(pending.state);
      await app.openRuntime(text(scenario.resources.instanceId));
      await app.reload();
      await s.control.act("release-ai-step", scenario.resources);
      await waitAttempt(s, attemptId, ["WAITING_REVIEW"]);
      await expect(
        app.page.getByText("WAITING_REVIEW", { exact: true }).first(),
      ).toBeVisible({ timeout: 30000 });
      expect((await api.get("attempt", { params: { attemptId } })).id).toBe(
        attemptId,
      );
    },
  ),
);
test(
  ...caseTest(
    "REC-07",
    { requires: ["scenario-control", "execution-ledger"] },
    async ({ system: s }) => {
      const run = await s.ready();
      await s.control.provision("observe-existing-run", {
        instanceId: run.instance.id,
      });
      const first = await s.app("reviewer"),
        second = await s.app("reviewer2");
      await Promise.all([
        first.openReview(text(run.review.id)),
        second.openReview(text(run.review.id)),
      ]);
      const prepare = async (app: typeof first) => {
        const review = new MarkdownReviewPage(app);
        await review.readAll();
        await review.checkAll();
      };
      await Promise.all([prepare(first), prepare(second)]);
      const submit = async (app: typeof first) => {
        const response = app.page.waitForResponse(
          (r) =>
            r.request().method() === "POST" &&
            new URL(r.url()).pathname.endsWith("/decisions"),
        );
        await app.page
          .getByRole("button", { name: "Approve exact package", exact: true })
          .click();
        return (await response).status();
      };
      const statuses = await Promise.all([submit(first), submit(second)]);
      expect(
        statuses.filter((status) => [200, 201].includes(status)),
      ).toHaveLength(1);
      expect(statuses.filter((status) => status === 409)).toHaveLength(1);
      const observed = await s.control.inspect({ instanceId: run.instance.id });
      expect(observed.decisionCount).toBe(1);
      expect(observed.nextStepSchedules).toBe(1);
      expect(observed.approvedDecisions).toBe(1);
    },
  ),
);
test(
  ...caseTest(
    "REC-08",
    {
      requires: [
        "scenario-control",
        "processing-faults",
        "operations-status",
        "execution-ledger",
      ],
    },
    async ({ system: s }) => {
      const scenario = await faultScenario(s, "processing.dead-letter"),
        attempt = await waitAttempt(s, text(scenario.resources.attemptId), [
          "FAILED",
        ]);
      expect(attempt.result).toBeNull();
      const observed = await s.control.inspect(scenario.resources);
      expect(Number(observed.deadLetterCount)).toBeGreaterThan(0);
      expect(observed.correlationId).toBe(scenario.expected.correlationId);
      expect(observed.reconciliationRequired).toBe(true);
      expect(observed.stepCompletionCount).toBe(0);
      const app = await s.app("admin");
      await app.route("/operations");
      await expect(
        app.page.getByText(text(scenario.expected.correlationId), {
          exact: false,
        }),
      ).toBeVisible();
      await expect(
        app.page.getByText(/dead.letter|reconciliation|stuck/i).first(),
      ).toBeVisible();
    },
  ),
);
