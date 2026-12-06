import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { workspaceFixture } from "./workspace-fixture";

type Json = Record<string, unknown>;
const initial =
  "## Remediation plan\n\n1. Verify DNS and connectivity.\n2. Compare with the last healthy release.\n3. Define rollback criteria.";
const revised =
  "## Reviewed remediation\n\n1. Capture a read-only DNS check.\n2. Ask the database owner to verify the endpoint.\n3. Record readiness and rollback criteria.";
async function fixture(
  page: Page,
  options: { conflict?: boolean; locked?: boolean } = {},
) {
  const state = {
    attemptId: "attempt-detail",
    version: options.locked ? 1 : 0,
    markdown: initial,
    origin: "AI_PROPOSAL",
    editable: !options.locked,
    reviewId: "detail-review",
    reviewStatus: options.locked ? "APPROVED" : "PENDING",
    revisions: [] as Json[],
  };
  const attempt = {
    id: "attempt-detail",
    number: 1,
    state: options.locked ? "APPROVED" : "WAITING_REVIEW",
    operation: "investigate",
    result: { executionMode: "SIMULATED" },
    artifacts: ["input", "output", "review"].map((kind) => ({
      id: kind,
      kind,
      contentHash: "sha256:original",
    })),
    citations: [],
    review: { id: "detail-review" },
  };
  const step = {
    id: "detail-step",
    state: attempt.state,
    currentAttemptId: attempt.id,
    node: { name: "Investigate deployment", kind: "ai" },
    attempts: [attempt],
  };
  const instance = {
    id: "detail-instance",
    ticketId: "ticket-1",
    ticketKey: "INC-1041",
    ticketTitle: "Payment API pods restart after UAT deployment",
    templateLabel: "Deployment investigation · v1.4",
    currentStepId: step.id,
    status: attempt.state,
    steps: [step],
  };
  await workspaceFixture(page, "ADMIN", {
    ticket: {
      workflow: instance,
      requesterName: "Alex Morgan",
      slaTarget: "2026-12-06T09:00:00Z",
      impact: "UAT payments testing is blocked",
      expected: "Healthy payment readiness",
      actual: "Pods restart with database timeouts",
      activity: [
        {
          id: "recent-event",
          eventType: "Investigation completed",
          createdAt: "2026-12-05T06:00:00Z",
        },
      ],
    },
  });
  const writes: { body: Json; headers: Record<string, string> }[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname.replace("/api/v1", "");
    let value: unknown;
    if (path === "/workflow-instances/detail-instance") value = instance;
    else if (path === "/workflow-steps/detail-step/attempts")
      value = { items: [attempt], page: { hasMore: false } };
    else if (path === "/attempts/attempt-detail") value = attempt;
    else if (path === "/attempts/attempt-detail/plan") {
      if (request.method() === "PATCH") {
        const body = request.postDataJSON() as Json;
        writes.push({ body, headers: request.headers() });
        if (options.conflict)
          return route.fulfill({
            status: 412,
            json: {
              error: {
                code: "PRECONDITION_FAILED",
                message: "The plan changed. Reload before saving.",
              },
            },
          });
        state.version++;
        state.markdown = String(body.markdown);
        state.origin = "HUMAN_REVISION";
        state.reviewId = "revised-review";
        state.revisions.unshift({
          version: state.version,
          markdown: state.markdown,
          changeNote: body.changeNote,
          createdAt: "2026-12-05T08:00:00Z",
        });
      }
      value = state;
    } else if (path.startsWith("/attempts/attempt-detail/artifacts/")) {
      const kind = path.split("/").at(-1);
      return route.fulfill({
        contentType: "text/markdown",
        body:
          kind === "output"
            ? "# Investigation result\n\nAttempt 1 · Template pinned-template · Input hash sha256:" +
              "a".repeat(64) +
              "\n\nOriginal AI output. Root cause remains unverified."
            : `# ${kind}\n\nOriginal evidence package.`,
      });
    } else if (path === "/review-requests/revised-review")
      value = {
        id: "revised-review",
        version: 1,
        status: "PENDING",
        requesterId: "demo-admin",
        attemptId: attempt.id,
        targetHash: "sha256:revised",
        checklistVersionId: "quality-v2",
        checklist: {
          criteria: [
            "answers_request",
            "evidence_verified",
            "uncertainty_clear",
            "action_safe",
          ],
        },
        targetSnapshot: {
          plan_revision: {
            id: "revision-1",
            revision: 1,
            change_note: "Add explicit evidence and rollback checks",
          },
          documents: {
            input: "Original input",
            output: "Original AI output",
            review: "Original review",
            plan: state.markdown,
          },
        },
        capabilities: { canReview: false, canApprove: true },
      };
    else return route.fallback();
    await route.fulfill({ json: value });
  });
  return { writes, state };
}
async function route(page: Page, path: string) {
  await page.evaluate((path) => {
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}
async function runtime(page: Page) {
  await route(page, "/workflows/runtime/detail-instance");
  await expect(page.getByTestId("attempt-attempt-detail")).toBeVisible();
}
test("@ui-contract ticket overview is concise and evidence is available in its own section", async ({
  page,
}) => {
  await fixture(page);
  await route(page, "/tickets/ticket-1");
  await expect(page.getByRole("tabpanel")).toContainText(
    "UAT payments testing is blocked",
  );
  await expect(page.getByRole("tabpanel")).not.toContainText(
    "Sanitized startup log",
  );
  await page.getByRole("tab", { name: "Evidence (1)", exact: true }).click();
  await expect(page.getByRole("tabpanel")).toContainText(
    "Sanitized startup log",
  );
  await page.getByRole("tab", { name: "Overview", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Evidence (1)", exact: true }),
  ).toBeFocused();
});
test("@ui-contract action plan edits persist as a versioned package while original output stays unchanged", async ({
  page,
}) => {
  const { writes } = await fixture(page);
  await runtime(page);
  await expect(page.locator(".runtime-document")).toContainText(
    "Original AI output",
  );
  await expect(page.locator(".runtime-document")).not.toContainText(
    "Input hash",
  );
  await page
    .getByRole("button", { name: "Edit action plan", exact: true })
    .click();
  const editor = page.getByLabel("Action plan (Markdown)", { exact: true });
  await editor.fill(revised);
  await page
    .getByLabel("Change summary", { exact: true })
    .fill("Add explicit evidence and rollback checks");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.locator(".plan-preview")).toContainText(
    "read-only DNS check",
  );
  await page
    .getByRole("button", { name: "Save plan revision", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Plan revision saved");
  expect(writes).toHaveLength(1);
  expect(writes[0]!.body).toMatchObject({
    expectedVersion: 0,
    markdown: revised,
  });
  expect(writes[0]!.headers["if-match"]).toBe("0");
  expect(writes[0]!.headers["idempotency-key"]).toBeTruthy();
  await page.getByRole("button", { name: "Output", exact: true }).click();
  await expect(page.locator(".runtime-document")).toContainText(
    "Original AI output",
  );
  await page.getByRole("button", { name: "Action plan", exact: true }).click();
  await expect(page.locator(".plan-preview")).toContainText(
    "read-only DNS check",
  );
  await page
    .getByRole("link", { name: "Open review package", exact: false })
    .click();
  await page.getByRole("button", { name: "plan.md", exact: true }).click();
  await expect(page.locator(".docviewer")).toContainText("read-only DNS check");
  await expect(
    page.getByRole("button", { name: "Approve exact package", exact: true }),
  ).toBeDisabled();
});
test("@ui-contract stale plan saves retain the user's edits and show a conflict", async ({
  page,
}) => {
  await fixture(page, { conflict: true });
  await runtime(page);
  await page
    .getByRole("button", { name: "Edit action plan", exact: true })
    .click();
  await page
    .getByLabel("Action plan (Markdown)", { exact: true })
    .fill(revised);
  await page
    .getByLabel("Change summary", { exact: true })
    .fill("Add independent verification checks");
  await page
    .getByRole("button", { name: "Save plan revision", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("plan changed");
  await expect(
    page.getByLabel("Action plan (Markdown)", { exact: true }),
  ).toHaveValue(revised);
});
test("@ui-contract approved plan revisions are read only", async ({ page }) => {
  await fixture(page, { locked: true });
  await runtime(page);
  await expect(
    page.getByRole("button", { name: "Edit action plan", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Action plan", exact: true }).click();
  await expect(
    page.getByText("Approved plan · Read only", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Edit plan", exact: true }),
  ).toHaveCount(0);
});
test("@ui-contract simplified runtime and plan editor remain accessible on mobile", async ({
  page,
}, info) => {
  await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await runtime(page);
  await page
    .getByRole("button", { name: "Edit action plan", exact: true })
    .click();
  await expect(
    page.getByLabel("Action plan (Markdown)", { exact: true }),
  ).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const audit = await new AxeBuilder({ page }).analyze();
  expect(
    audit.violations.filter((violation) =>
      ["serious", "critical"].includes(violation.impact ?? ""),
    ),
  ).toEqual([]);
  await info.attach("mobile-plan-editor", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});
