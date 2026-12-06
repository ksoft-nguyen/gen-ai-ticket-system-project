// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeOrigin, loadEnvironment } from "./fixtures/environment";
import { evaluateGate, type CaseOutcome } from "./utils/release-gate";
import matrix from "./e2e/matrix.generated.json" with { type: "json" };
let folder = "";
afterEach(() => {
  vi.unstubAllEnvs();
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = "";
});
const outcomes = (): CaseOutcome[] =>
  matrix.cases.map((c) => ({
    id: c.id,
    browser: "chromium",
    state: "PASSED",
    durationMs: 1,
    retries: 0,
    reasons: [],
  }));
it("refuses incomplete, skipped or first-pass failing critical evidence", () => {
  expect(evaluateGate([], "p0", ["chromium"]).passed).toBe(false);
  for (const state of ["FAILED", "BLOCKED", "NOT_RUN", "FLAKY"] as const) {
    const rows = outcomes();
    rows.find((r) => r.id === "HITL-04")!.state = state;
    expect(evaluateGate(rows, "p0", ["chromium"]).passed).toBe(false);
  }
});
it("does not let P1 omissions or UI checks satisfy a mandatory P0 browser gate", () => {
  const rows = outcomes().filter(
    (r) => matrix.cases.find((c) => c.id === r.id)!.release === "P0",
  );
  expect(evaluateGate(rows, "p0", ["chromium"]).passed).toBe(true);
  expect(evaluateGate(rows, "full", ["chromium"]).passed).toBe(false);
  expect(evaluateGate(rows, "p0", ["ui-chromium"]).passed).toBe(false);
  expect(evaluateGate(rows, "smoke", ["chromium", "firefox"]).passed).toBe(
    false,
  );
});
it("never reports a release gate passed when no gate was requested", () => {
  expect(evaluateGate(outcomes(), "none", ["chromium"])).toMatchObject({
    status: "NOT_REQUESTED",
    passed: false,
  });
});
it("constrains test origins and denies credential-bearing URLs", () => {
  expect(safeOrigin("http://127.0.0.1:4173")).toBe("http://127.0.0.1:4173");
  for (const url of [
    "http://production.example",
    "https://user:secret@example.test",
    "https://test.example/private",
    "https://test.example?token=secret",
    "file:///tmp/local",
  ])
    expect(() => safeOrigin(url)).toThrow();
  expect(() => safeOrigin("http://127.0.0.1:4173", true)).toThrow();
});
it("rejects a production or nonisolated manifest before accessing credentials", () => {
  folder = mkdtempSync(join(tmpdir(), "devflow-e2e-harness-"));
  const file = join(folder, "manifest.json");
  writeFileSync(
    file,
    JSON.stringify({
      environment: "production",
      classification: "SYNTHETIC",
      isolated: true,
    }),
  );
  vi.stubEnv("E2E_ENV_MANIFEST", file);
  vi.stubEnv("E2E_ENVIRONMENT", "production");
  expect(() => loadEnvironment(0)).toThrow(/isolated/);
});
it("registers exactly the canonical 100 IDs with separate P0 and P1 scope", () => {
  expect(matrix.cases).toHaveLength(100);
  expect(new Set(matrix.cases.map((c) => c.id)).size).toBe(100);
  expect(matrix.cases.filter((c) => c.release === "P0")).toHaveLength(93);
  expect(matrix.cases.filter((c) => c.release === "P1")).toHaveLength(7);
});
it("redacts configured actor credentials and secret-bearing errors before report serialization", async () => {
  const { redact } = await import("./utils/redaction");
  const secret = "synthetic-private-credential-value";
  const result = redact(
    `Fill "${secret}"; Bearer eyJsynthetic.token.signature; postgresql://user:password@db/test`,
    [secret],
  );
  expect(result).not.toContain(secret);
  expect(result).not.toContain("password");
  expect(result).not.toContain("eyJsynthetic");
  expect(result).toContain("[REDACTED]");
});
it("loads a pinned synthetic actor pool and rejects reuse across parallel workers", () => {
  folder = mkdtempSync(join(tmpdir(), "devflow-e2e-harness-"));
  const manifest = JSON.parse(
    readFileSync(
      new URL("../docs/e2e/environment.example.json", import.meta.url),
      "utf8",
    ),
  );
  const actors = JSON.parse(
    readFileSync(
      new URL("../docs/e2e/actors.example.json", import.meta.url),
      "utf8",
    ),
  );
  manifest.dataset.sha256 = "a".repeat(64);
  for (const account of Object.values(actors.workers[0]) as {
    tokenEnv: string;
  }[])
    vi.stubEnv(account.tokenEnv, "synthetic-credential-" + account.tokenEnv);
  const publicFile = join(folder, "environment.json"),
    actorFile = join(folder, "actors.json");
  writeFileSync(publicFile, JSON.stringify(manifest));
  writeFileSync(actorFile, JSON.stringify(actors));
  vi.stubEnv("E2E_ENV_MANIFEST", publicFile);
  vi.stubEnv("E2E_ACTORS_FILE", actorFile);
  vi.stubEnv("E2E_ENVIRONMENT", "integration");
  vi.stubEnv("E2E_BASE_URL", manifest.webOrigin);
  vi.stubEnv("E2E_API_URL", manifest.apiOrigin);
  vi.stubEnv("E2E_AI_MODE", "deterministic-stub");
  vi.stubEnv("CI", "");
  expect(loadEnvironment(0).actorPool.requester?.projectIds).toEqual([
    "project-pay",
  ]);
  actors.workers.push(actors.workers[0]);
  writeFileSync(actorFile, JSON.stringify(actors));
  expect(() => loadEnvironment(0)).toThrow(/Parallel worker identities/);
});
it("rejects zero-hash placeholder data pins before any credentials are used", () => {
  folder = mkdtempSync(join(tmpdir(), "devflow-e2e-harness-"));
  const manifest = {
    environment: "integration",
    classification: "SYNTHETIC",
    isolated: true,
    webOrigin: "http://127.0.0.1:8080",
    apiOrigin: "http://127.0.0.1:4000",
    testRunId: "test-isolated-001",
    dataset: { id: "e2e-core-v1", sha256: "0".repeat(64) },
  };
  const file = join(folder, "environment.json");
  writeFileSync(file, JSON.stringify(manifest));
  vi.stubEnv("E2E_ENV_MANIFEST", file);
  vi.stubEnv("E2E_ENVIRONMENT", "integration");
  vi.stubEnv("E2E_BASE_URL", manifest.webOrigin);
  vi.stubEnv("E2E_API_URL", manifest.apiOrigin);
  expect(() => loadEnvironment(0)).toThrow(/dataset SHA-256/);
});
