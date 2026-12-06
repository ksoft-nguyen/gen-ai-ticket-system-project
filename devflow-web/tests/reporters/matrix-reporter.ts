import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type {
  Reporter,
  FullConfig,
  FullResult,
  Suite,
  TestCase,
  TestResult,
  TestStep,
  TestError,
} from "@playwright/test/reporter";
import matrix from "../e2e/matrix.generated.json" with { type: "json" };
import { evaluateGate, type CaseOutcome } from "../utils/release-gate";
import { object } from "../fixtures/environment";
import { configuredSecrets, redact } from "../utils/redaction";

export default class MatrixReporter implements Reporter {
  private executions = new Map<
    string,
    { test: TestCase; results: TestResult[] }
  >();
  private browsers: string[] = [];
  private secrets = configuredSecrets();
  onStepBegin(_test: TestCase, _result: TestResult, step: TestStep) {
    step.title = redact(step.title, this.secrets);
  }
  onStepEnd(test: TestCase, result: TestResult, step: TestStep) {
    this.onStepBegin(test, result, step);
    if (step.error) this.onError(step.error);
  }
  onError(error: TestError) {
    for (const field of ["message", "stack", "snippet", "value"] as const) {
      if (typeof error[field] === "string")
        error[field] = redact(error[field], this.secrets);
    }
  }

  onBegin(_config: FullConfig, suite: Suite) {
    for (const test of suite.allTests()) {
      const id = test.title.match(/^\[([A-Z]+-\d{2})\]/)?.[1];
      if (!id) continue;
      const browser = test.parent.project()!.name;
      this.executions.set(browser + ":" + id, { test, results: [] });
      if (!this.browsers.includes(browser)) this.browsers.push(browser);
    }
  }
  onTestEnd(test: TestCase, result: TestResult) {
    for (const error of result.errors) this.onError(error);
    if (result.error) this.onError(result.error);
    const id = test.title.match(/^\[([A-Z]+-\d{2})\]/)?.[1];
    if (!id) return;
    this.executions
      .get(test.parent.project()!.name + ":" + id)
      ?.results.push(result);
  }
  async onEnd(result: FullResult) {
    const outcomes: CaseOutcome[] = [];
    for (const [key, { test, results }] of this.executions) {
      const last = results.at(-1),
        [browser, id] = key.split(":") as [string, string];
      const state = !last
        ? "NOT_RUN"
        : last.status === "skipped"
          ? "BLOCKED"
          : last.status !== "passed"
            ? "FAILED"
            : results.some((r) => r.status !== "passed") || last.retry > 0
              ? "FLAKY"
              : "PASSED";
      outcomes.push({
        id,
        browser,
        state,
        durationMs: results.reduce((total, r) => total + r.duration, 0),
        retries: last?.retry ?? 0,
        reasons: test.annotations
          .filter((a) => ["skip", "requires"].includes(a.type))
          .map((a) => a.description ?? a.type),
      });
    }
    const scope = process.env.E2E_GATE_SCOPE ?? "none";
    if (!["none", "smoke", "p0", "full"].includes(scope))
      throw Error("Invalid E2E_GATE_SCOPE");
    const gate = evaluateGate(
      outcomes,
      scope as "none" | "smoke" | "p0" | "full",
      (process.env.E2E_GATE_BROWSERS ?? this.browsers.join(","))
        .split(",")
        .filter(Boolean),
    );
    let provenance: Record<string, unknown> = { status: "NOT_CONFIGURED" };
    if (process.env.E2E_ENV_MANIFEST) {
      const source = object(
        JSON.parse(readFileSync(process.env.E2E_ENV_MANIFEST, "utf8")),
      );
      // Copy only approved provenance fields. Actor files and all secret env values are excluded.
      provenance = Object.fromEntries(
        [
          "environment",
          "classification",
          "testRunId",
          "tenantId",
          "dataset",
          "schemaRevision",
          "repositories",
          "imageDigests",
        ].map((key) => [key, source[key]]),
      );
    }
    const summary = {
      testPlanVersion: "1.0",
      matrixSha256: matrix.sourceSha256,
      runStatus: outcomes.some((r) => r.state !== "NOT_RUN")
        ? result.status
        : "NOT_RUN",
      provenance,
      browserGate: gate,
      releaseReady: false,
      releaseRequirements: [
        "Separate independent AI evaluation",
        "Human QA/security/PO/DevOps sign-off",
      ],
      cases: matrix.cases.map((entry) => ({
        ...entry,
        results: outcomes.filter((r) => r.id === entry.id),
        status: outcomes.some((r) => r.id === entry.id)
          ? "SEE_BROWSER_RESULTS"
          : "NOT_RUN",
      })),
      uiContractTestsExcludedFromIntegrationGate: true,
      flaky: outcomes
        .filter((r) => r.state === "FLAKY")
        .map((r) => r.browser + ":" + r.id),
    };
    mkdirSync("test-results", { recursive: true, mode: 0o700 });
    writeFileSync(
      "test-results/matrix-summary.json",
      JSON.stringify(summary, null, 2) + "\n",
      { mode: 0o600 },
    );
    if (scope !== "none" && !gate.passed) return { status: "failed" as const };
  }
}
