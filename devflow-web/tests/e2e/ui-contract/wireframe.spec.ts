import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { workspaceFixture } from "./workspace-fixture";
test("@ui-contract authenticated workspace loads every wireframe area from project APIs", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const calls = await workspaceFixture(page);
  for (const [label, title] of [
    ["Tickets & Requests", "Tickets & Service Requests"],
    ["Approvals", "Human Approval & Rework Inbox"],
    ["Workflow Templates", "Workflow Template Registry"],
    ["Workflow Runtime", "Workflow Runtime"],
    ["Knowledge Assistant", "AI Knowledge Assistant"],
    ["Knowledge Sources", "Knowledge Sources & Connectors"],
    ["Jira Integration", "Jira MCP Integration"],
    ["Audit & History", "Audit & Workflow History"],
    ["Project & Users", "Project & User Management"],
  ]) {
    await page
      .getByRole("navigation")
      .getByRole("link", { name: label, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
  }
  expect(calls.some((c) => c.path === "/projects/project-pay/dashboard")).toBe(
    true,
  );
  expect(
    calls.some((c) => c.path === "/projects/project-pay/audit-events"),
  ).toBe(true);
  expect(errors).toEqual([]);
  const audit = await new AxeBuilder({ page }).analyze();
  expect(audit.violations).toEqual([]);
});
test("@ui-contract ticket intake persists through API and project switch clears the visible scope", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Tickets & Requests", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Create ticket", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Title", { exact: true })
    .fill("Investigate deployment readiness failure");
  await dialog
    .getByLabel("Description", { exact: true })
    .fill(
      "UAT readiness failed after a deployment and the cause needs investigation.",
    );
  await dialog
    .getByRole("button", { name: "Create ticket", exact: true })
    .click();
  await expect(page).toHaveURL(/\/tickets\/created-ticket$/);
  const created = calls.find(
    (c) => c.method === "POST" && c.path === "/projects/project-pay/tickets",
  );
  expect(created?.body.title).toBe("Investigate deployment readiness failure");
  expect(created?.headers["idempotency-key"]).toBeTruthy();
  await page.getByLabel("Project workspace").selectOption("project-city");
  await expect(
    page.getByRole("heading", {
      name: "Engineering Service Desk",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Tickets & Requests", exact: true })
    .click();
  await expect(
    page.getByText("No records found.", { exact: true }),
  ).toBeVisible();
  expect(calls.some((c) => c.path === "/projects/project-city/tickets")).toBe(
    true,
  );
});
test("@ui-contract review requires all documents and quality checks and sends exact concurrency values", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Approvals", exact: true })
    .click();
  await page.getByRole("link", { name: "Open review", exact: true }).click();
  const approve = page.getByRole("button", {
    name: "Approve exact package",
    exact: true,
  });
  await expect(approve).toBeDisabled();
  for (const doc of ["input.md", "output.md", "review.md"])
    await page.getByRole("button", { name: doc, exact: true }).click();
  await expect(approve).toBeDisabled();
  for (const text of [
    "The output answers the original request",
    "Evidence and source references are appropriate",
    "Uncertainty, risks and limitations are clear",
    "The recommended action is safe and realistic",
  ])
    await page.getByLabel(text, { exact: true }).check();
  await approve.click();
  await expect(
    page.getByText("Saved successfully.", { exact: true }),
  ).toBeVisible();
  expect(calls.find((c) => c.path.endsWith("/decisions"))?.body).toMatchObject({
    decision: "APPROVE",
    expectedRequestVersion: 4,
    expectedTargetHash: "sha256:exact-target",
    checklistVersionId: "quality-v2",
    checklistResults: {
      answers_request: true,
      evidence_verified: true,
      uncertainty_clear: true,
      action_safe: true,
    },
  });
});
test("@ui-contract knowledge reads the exact document version and reports provider unavailability", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Knowledge Assistant", exact: true })
    .click();
  await page.getByLabel("Question or search phrase").fill("PostgreSQL timeout");
  await page
    .getByRole("button", { name: "Search knowledge", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open source document", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Connectivity runbook", exact: true }),
  ).toBeVisible();
  expect(
    calls.some(
      (c) => c.path === "/knowledge/documents/doc-1/versions/doc-version-1",
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page
    .getByRole("button", { name: "Generate grounded answer", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "provider is not configured",
  );
});
test("@ui-contract mobile workspace and ticket remain readable and accessible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspaceFixture(page);
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Tickets & Requests", exact: true })
    .click();
  await page.getByRole("link", { name: "INC-1041", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /INC-1041 · Payment API/ }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const audit = await new AxeBuilder({ page }).analyze();
  expect(audit.violations).toEqual([]);
});
test("@ui-contract unauthenticated deep link goes to login without loading sample workspace data", async ({
  page,
}) => {
  await page.goto("/tickets/ticket-1");
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByLabel("Username or email", { exact: true }),
  ).toBeVisible();
});
