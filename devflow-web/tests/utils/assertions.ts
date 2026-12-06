import { createHash } from "node:crypto";
import { expect, type Run, type TestSystem } from "../fixtures/test";
import { object, rows, text, type Json } from "../fixtures/environment";
import type { Fault, Scenario } from "../clients/control-api";
import { documentKinds, documentNames } from "../selectors/contracts";
export const analysisOf = (run: Run) =>
  object(object(run.attempt.result).analysis);
export const reportOf = (run: Run) => object(analysisOf(run).report);
export async function assertHumanGate(s: TestSystem, run: Run) {
  expect(run.attempt.state).toBe("WAITING_REVIEW");
  expect(run.review.status).toBe("PENDING");
  expect(run.instance.currentStepId).toBe(run.step.id);
  expect(reportOf(run).requires_human_review).toBe(true);
  expect(analysisOf(run).businessDecision).toBeNull();
  const reloaded = await (
    await s.api()
  ).get("instance", { params: { instanceId: text(run.instance.id) } });
  expect(reloaded.currentStepId).toBe(run.step.id);
  expect(
    rows(reloaded.steps)
      .filter(
        (step) => Number(step.sequenceIndex) > Number(run.step.sequenceIndex),
      )
      .every((step) => rows(step.attempts).length === 0),
  ).toBe(true);
}
export async function assertArtifacts(s: TestSystem, run: Run) {
  const api = await s.api(),
    manifest = object(analysisOf(run).manifest);
  expect(manifest).toMatchObject({
    attemptId: run.attempt.id,
    inputHash: run.attempt.inputHash,
  });
  for (const kind of documentKinds) {
    const content = await api.artifact(text(run.attempt.id), kind),
      entry = object(object(manifest.files)[documentNames[kind]]);
    expect(content.length).toBeGreaterThan(80);
    expect(entry.contentHash).toBe(
      "sha256:" + createHash("sha256").update(content).digest("hex"),
    );
    expect(content).toContain(text(run.attempt.id));
    expect(content).not.toMatch(
      /(?:Bearer\s+[A-Za-z0-9._-]{12,}|sk-proj-[A-Za-z0-9]{12,}|postgres(?:ql)?:\/\/[^\s]+:[^\s]+@)/i,
    );
  }
}
export async function waitAttempt(
  s: TestSystem,
  attemptId: string,
  allowed: string[],
) {
  let attempt: Json = {};
  await expect
    .poll(
      async () => {
        attempt = await (
          await s.api()
        ).get("attempt", { params: { attemptId } });
        return allowed.includes(String(attempt.state));
      },
      { timeout: 120000, intervals: [300, 700, 1500, 2500] },
    )
    .toBe(true);
  return attempt;
}
export async function faultScenario(
  s: TestSystem,
  fault: Fault,
): Promise<Scenario> {
  const scenario = await s.control.provision("held-ai-attempt");
  await s.control.inject(fault, scenario.resources);
  await s.control.act("release-ai-step", scenario.resources);
  return scenario;
}
export async function noExternalEffects(s: TestSystem, resources: Json) {
  const observed = await s.control.inspect(resources);
  expect(observed.externalWrites).toBe(0);
  expect(observed.grants).toBe(0);
  expect(observed.allocations).toBe(0);
  return observed;
}
export async function assertApproval(
  s: TestSystem,
  run: Run,
  actorRole: "reviewer" | "reviewer2" = "reviewer",
) {
  const api = await s.api(actorRole),
    reviewId = text(run.review.id);
  const stored = await api.get("review", { params: { reviewId } });
  expect(stored.status).toBe("APPROVED");
  expect(Number(stored.version)).toBe(Number(run.review.version) + 1);
  const audit = (await s.audit(reviewId)).filter(
    (a) => a.action === "Review APPROVED",
  );
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({
    actorId: api.actor.userId,
    projectId: s.env.fixture.payProject,
  });
  expect(object(audit[0]!.details).targetHash).toBe(run.review.targetHash);
  expect(Number.isNaN(Date.parse(text(audit[0]!.createdAt)))).toBe(false);
}
