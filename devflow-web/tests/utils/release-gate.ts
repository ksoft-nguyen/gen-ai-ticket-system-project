import matrix from "../e2e/matrix.generated.json" with { type: "json" };
export type CaseState = "PASSED" | "FAILED" | "FLAKY" | "BLOCKED" | "NOT_RUN";
export interface CaseOutcome {
  id: string;
  browser: string;
  state: CaseState;
  durationMs: number;
  retries: number;
  reasons: string[];
}
export const smokeIds = [
  "AUTH-01",
  "TKT-01",
  "WT-02",
  "AI-09",
  "HITL-03",
  "HITL-04",
  "HITL-06",
  "REC-02",
];
export function evaluateGate(
  outcomes: CaseOutcome[],
  scope: "none" | "smoke" | "p0" | "full",
  browsers: string[],
) {
  if (scope === "none")
    return {
      status: "NOT_REQUESTED",
      passed: false,
      firstPass: 0,
      total: 0,
      issues: [] as string[],
    };
  const required = matrix.cases.filter(
    (c) =>
      scope === "full" ||
      (scope === "p0" ? c.release === "P0" : smokeIds.includes(c.id)),
  );
  const issues: string[] = [];
  let firstPass = 0;
  for (const browser of browsers)
    for (const entry of required) {
      const result = outcomes.find(
        (r) => r.id === entry.id && r.browser === browser,
      );
      if (result?.state === "PASSED") firstPass++;
      if (!result || ["NOT_RUN", "BLOCKED", "FAILED"].includes(result.state))
        issues.push(`${browser}:${entry.id}:${result?.state ?? "NOT_RUN"}`);
      else if (
        result.state === "FLAKY" &&
        (entry.priority === "Critical" ||
          ["AUTH", "SEC", "HITL", "REC"].includes(entry.id.split("-")[0]!))
      )
        issues.push(`${browser}:${entry.id}:CRITICAL_RETRY`);
    }
  const total = required.length * browsers.length;
  if (!total || firstPass / total < 0.95)
    issues.push("FIRST_PASS_BELOW_95_PERCENT");
  return {
    status: issues.length ? "BLOCKED" : "PASSED",
    passed: issues.length === 0,
    firstPass,
    total,
    issues,
  };
}
