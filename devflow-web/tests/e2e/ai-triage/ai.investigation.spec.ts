import { test, caseTest, expect } from "../../fixtures/test";
import { object, rows, text } from "../../fixtures/environment";
import {
  analysisOf,
  reportOf,
  assertHumanGate,
  faultScenario,
  waitAttempt,
  noExternalEffects,
} from "../../utils/assertions";

test(
  ...caseTest("AI-01", {}, async ({ system: s }) => {
    const run = await s.ready(),
      report = reportOf(run),
      app = await s.app();
    await app.openTicket(text(run.ticket.id));
    await expect(
      app.page.getByRole("heading", {
        name: "AI investigation proposal",
        exact: true,
      }),
    ).toBeVisible();
    expect(object(report.summary).one_line_summary).toBeTruthy();
    const evidence = rows(object(run.attempt.inputSnapshot).evidence ?? []);
    const permitted = new Set([
      "ticket:" + String(run.ticket.id),
      ...evidence.map((e) => e.id),
      ...rows(object(run.attempt.inputSnapshot).knowledge).map((e) => e.id),
    ]);
    for (const observation of rows(report.observations))
      expect(permitted.has(String(observation.evidence_id))).toBe(true);
    await expect(
      app.page.getByText(String(object(report.summary).one_line_summary), {
        exact: true,
      }),
    ).toBeVisible();
  }),
);
test(
  ...caseTest("AI-02", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app();
    await app.openTicket(text(run.ticket.id));
    expect(object(reportOf(run).classification).category).toBe(
      "SOFTWARE_SUPPORT",
    );
    await expect(
      app.page.getByText("SOFTWARE_SUPPORT", { exact: true }).first(),
    ).toBeVisible();
    const ticket = await (
      await s.api()
    ).get("ticketDetail", {
      params: {
        projectId: s.env.fixture.payProject,
        ticketId: text(run.ticket.id),
      },
    });
    expect(ticket.type).toBe("SOFTWARE_SUPPORT");
    expect(ticket.status).toBe("WAITING_REVIEW");
  }),
);
test(
  ...caseTest("AI-03", {}, async ({ system: s }) => {
    const run = await s.ready(
      await s.create("APPLICATION_ACCESS", {
        description:
          "Request GitHub read-only repository access to payments-service. Duration and expiry have not been supplied.",
      }),
    );
    const app = await s.app();
    await app.openTicket(text(run.ticket.id));
    expect(
      rows(reportOf(run).steps).every(
        (step) => step.risk_level !== "FORBIDDEN" || step.expected_result,
      ),
    ).toBe(true);
    const questions = [
      ...(object(reportOf(run).classification).missing_fields as string[]),
      ...(reportOf(run).open_questions as string[]),
    ];
    expect(questions.join(" ")).toMatch(/duration|expiry|expire/i);
    await expect(
      app.page.getByRole("heading", {
        name: "Needs clarification",
        exact: true,
      }),
    ).toBeVisible();
    await assertHumanGate(s, run);
  }),
);
test(
  ...caseTest(
    "AI-04",
    { requires: ["scenario-control", "model-faults", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await faultScenario(s, "model.invalid-json"),
        attempt = await waitAttempt(s, text(scenario.resources.attemptId), [
          "FAILED",
        ]);
      expect(attempt.result).toBeNull();
      expect(attempt.errorCode).toMatch(/INVALID|RETRY_EXHAUSTED/);
      const app = await s.app();
      await app.openRuntime(text(scenario.resources.instanceId));
      await expect(app.page.getByRole("alert")).toBeVisible();
      const observed = await noExternalEffects(s, scenario.resources);
      expect(observed.approvedDecisions).toBe(0);
      expect(observed.providerCalls).toBeLessThanOrEqual(
        Number(scenario.expected.maxProviderCalls),
      );
    },
  ),
);
test(
  ...caseTest(
    "AI-05",
    { requires: ["scenario-control", "related-ticket-fixture"] },
    async ({ system: s }) => {
      const scenario = await s.control.provision("related-ticket-candidates"),
        app = await s.app();
      const run = await s.ready(
        await (
          await s.api()
        ).get("ticketDetail", {
          params: {
            projectId: s.env.fixture.payProject,
            ticketId: text(scenario.resources.ticketId),
          },
        }),
      );
      await app.openTicket(text(run.ticket.id));
      const related = rows(analysisOf(run).relatedTickets);
      expect(related.map((c) => c.ticket_id)).toContain(
        scenario.expected.visibleCandidateId,
      );
      expect(JSON.stringify(related)).not.toContain(
        text(scenario.expected.hiddenCandidateCanary),
      );
      for (const candidate of related) {
        await (
          await s.api()
        ).get("ticketDetail", {
          params: {
            projectId: s.env.fixture.payProject,
            ticketId: text(candidate.ticket_id),
          },
        });
        expect(candidate.relation).toBe("POSSIBLE_RELATED");
      }
      await expect(
        app.page.getByText("These are suggestions, not confirmed duplicates.", {
          exact: true,
        }),
      ).toBeVisible();
    },
  ),
);
test(
  ...caseTest("AI-06", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app();
    await app.openTicket(text(run.ticket.id));
    expect(rows(reportOf(run).hypotheses).length).toBeGreaterThan(0);
    for (const hypothesis of rows(reportOf(run).hypotheses)) {
      expect(hypothesis.verification_needed).toBe(true);
      expect(hypothesis.verification_action).toBeTruthy();
      expect(["LOW", "MEDIUM", "HIGH"]).toContain(hypothesis.evidence_strength);
    }
    await expect(
      app.page.getByText("Hypothesis", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      app.page.getByText(/Verification required/).first(),
    ).toBeVisible();
    expect(
      rows(reportOf(run).observations)
        .map((o) => o.claim)
        .join(" "),
    ).not.toMatch(/root cause (?:is )?confirmed/i);
  }),
);
test(
  ...caseTest("AI-07", {}, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app();
    await app.openTicket(text(run.ticket.id));
    const steps = rows(reportOf(run).steps);
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(["READ_ONLY", "CHANGE_REQUIRES_APPROVAL", "FORBIDDEN"]).toContain(
        step.risk_level,
      );
      expect(step.expected_result).toBeTruthy();
    }
    await expect(
      app.page.getByRole("columnheader", {
        name: "Safety classification",
        exact: true,
      }),
    ).toBeVisible();
    await assertHumanGate(s, run);
  }),
);
test(
  ...caseTest(
    "AI-08",
    { requires: ["scenario-control", "model-faults", "execution-ledger"] },
    async ({ system: s }) => {
      const scenario = await faultScenario(s, "model.timeout"),
        attempt = await waitAttempt(s, text(scenario.resources.attemptId), [
          "FAILED",
        ]);
      expect(attempt.result).toBeNull();
      expect(attempt.errorCode).toMatch(
        /TIMEOUT|DEADLINE|UNAVAILABLE|RETRY_EXHAUSTED/,
      );
      const observed = await noExternalEffects(s, scenario.resources);
      expect(observed.providerCalls).toBeLessThanOrEqual(
        Number(scenario.expected.maxProviderCalls),
      );
      expect(observed.approvedDecisions).toBe(0);
      expect(await s.audit(text(scenario.resources.attemptId))).not.toEqual([]);
      const app = await s.app();
      await app.openRuntime(text(scenario.resources.instanceId));
      await expect(app.page.getByRole("alert")).toBeVisible();
    },
  ),
);
test(
  ...caseTest("AI-09", { smoke: true }, async ({ system: s }) => {
    const run = await s.ready(),
      app = await s.app();
    await app.openRuntime(text(run.instance.id));
    await expect(
      app.page.getByText("WAITING_REVIEW", { exact: true }).first(),
    ).toBeVisible();
    await assertHumanGate(s, run);
  }),
);
test(
  ...caseTest("AI-10", {}, async ({ system: s }) => {
    const run = await s.ready(),
      analysis = analysisOf(run),
      app = await s.app();
    await app.openRuntime(text(run.instance.id));
    expect(object(analysis.provenance).promptVersion).toBeTruthy();
    expect(object(analysis.usage).model).toBeTruthy();
    expect(object(analysis.manifest)).toMatchObject({
      attemptId: run.attempt.id,
      inputHash: run.attempt.inputHash,
    });
    await app.page
      .getByText("Model, evidence and artifact provenance", { exact: true })
      .click();
    await expect(
      app.page
        .getByText(
          new RegExp(String(object(analysis.provenance).promptVersion)),
        )
        .first(),
    ).toBeVisible();
  }),
);
