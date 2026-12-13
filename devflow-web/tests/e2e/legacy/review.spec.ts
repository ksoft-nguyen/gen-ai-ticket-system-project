import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
test("persisted seed supports real ticket, artifact review, ingestion and simulated Jira flows", async ({
  page,
}) => {
  test.skip(
    !process.env.DEVFLOW_API_E2E,
    "Requires a migrated, seeded API and synthetic workspace worker.",
  );
  test.setTimeout(180000);
  async function login(token: string) {
    await page.goto("/login");
    await page.getByRole("button", { name: "Use session token" }).click();
    await page.getByLabel("Session token", { exact: true }).fill(token);
    await page
      .getByRole("button", { name: "Sign in to workspace", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Engineering Service Desk",
        exact: true,
      }),
    ).toBeVisible();
  }
  async function nav(label: string) {
    await page
      .getByRole("navigation")
      .getByRole("link", { name: label, exact: true })
      .click();
  }
  await login("synthetic-requester-token");
  await page
    .getByLabel("Project workspace")
    .selectOption({ label: "Payments Engineering" });
  await nav("Tickets & Requests");
  await page.getByLabel("Search tickets", { exact: true }).fill("INC-1041");
  await page.getByRole("link", { name: "INC-1041", exact: true }).click();
  await expect(
    page.getByText("6 QA and backend engineers", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Add text evidence", exact: true })
    .click();
  const evidence = page.getByRole("dialog");
  await evidence
    .getByLabel("Evidence title")
    .fill("Browser integration reachability check");
  await evidence
    .getByLabel("Sanitized excerpt")
    .fill("Private endpoint reachability needs owner verification.");
  await evidence.getByRole("button", { name: "Save", exact: true }).click();
  await expect(evidence).not.toBeVisible();
  await nav("Tickets & Requests");
  await page
    .getByRole("button", { name: "Create ticket", exact: true })
    .click();
  const intake = page.getByRole("dialog");
  await intake
    .getByLabel("Title", { exact: true })
    .fill("UAT PostgreSQL deployment investigation " + Date.now());
  await intake
    .getByLabel("Description", { exact: true })
    .fill(
      "Readiness failed after deployment. Investigate the PostgreSQL timeout with verified evidence and a reviewed recovery plan.",
    );
  await intake
    .getByRole("button", { name: "Create ticket", exact: true })
    .click();
  await expect(page).toHaveURL(/\/tickets\//);
  const ticketId = decodeURIComponent(
    new URL(page.url()).pathname.split("/").at(-1)!,
  );
  await page
    .getByRole("button", { name: "Start workflow", exact: true })
    .click();
  await expect(page).toHaveURL(/\/workflows\/runtime\//);
  await page
    .getByRole("link", { name: "Review this attempt", exact: true })
    .click({ timeout: 60000 });
  await expect(page).toHaveURL(/\/approvals\//);
  const attemptReviewPath = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await login("synthetic-admin-token");
  await nav("Approvals");
  await page
    .locator('a[href="' + attemptReviewPath + '"]')
    .first()
    .click();
  for (const doc of ["input.md", "output.md", "review.md"])
    await page.getByRole("button", { name: doc, exact: true }).click();
  for (const label of [
    "The output answers the original request",
    "Evidence and source references are appropriate",
    "Uncertainty, risks and limitations are clear",
    "The recommended action is safe and realistic",
  ])
    await page.getByLabel(label, { exact: true }).check();
  await page
    .getByLabel("Decision feedback")
    .fill("Synthetic training draft reviewed against the attached evidence.");
  await page
    .getByRole("button", { name: "Approve exact package", exact: true })
    .click();
  await expect(page.getByText("APPROVED", { exact: true })).toBeVisible();
  await nav("Knowledge Assistant");
  await page
    .getByLabel("Question or search phrase")
    .fill("PostgreSQL connection timeout");
  await page
    .getByRole("button", { name: "Search knowledge", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open source document", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("article", { name: "Markdown document" }),
  ).toContainText("SYNTHETIC");
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await nav("Jira Integration");
  await page
    .getByRole("button", { name: "Create Jira draft", exact: true })
    .click();
  const draft = page.getByRole("dialog");
  await draft.getByLabel("Source ticket").selectOption(ticketId);
  await expect(draft.getByRole("checkbox").first()).toBeVisible();
  await draft.getByRole("checkbox").first().check();
  await draft.getByRole("button", { name: "Save", exact: true }).click();
  await expect(draft).not.toBeVisible();
  await page
    .getByRole("button", { name: "Request approval", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("link", { name: "Open exact payload review" })
    .click();
  await expect(page).toHaveURL(/\/approvals\//);
  // Draft author is the administrator. An independent tech lead makes the external-action decision.
  const reviewPath = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await login("synthetic-reviewer-token");
  await nav("Approvals");
  await page
    .locator('a[href="' + reviewPath + '"]')
    .first()
    .click();
  for (const label of [
    "The output answers the original request",
    "Evidence and source references are appropriate",
    "Uncertainty, risks and limitations are clear",
    "The recommended action is safe and realistic",
  ])
    await page.getByLabel(label, { exact: true }).check();
  await page
    .getByRole("button", { name: "Approve exact package", exact: true })
    .click();
  await expect(page.getByText("APPROVED", { exact: true })).toBeVisible();
  await nav("Jira Integration");
  await page
    .getByRole("button", { name: "Inspect draft", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Inspect external action", exact: true })
    .click({ timeout: 60000 });
  await expect(
    page.getByText("SUCCEEDED", { exact: true }).first(),
  ).toBeVisible({ timeout: 60000 });
  await expect(
    page.getByText("SIMULATED", { exact: true }).first(),
  ).toBeVisible();
  await nav("Knowledge Sources");
  await page
    .getByRole("button", { name: "Register source", exact: true })
    .click();
  const source = page.getByRole("dialog");
  await source
    .getByLabel("Source name")
    .fill("Browser integration runbooks " + Date.now());
  await source.getByRole("button", { name: "Save", exact: true }).click();
  await expect(source).not.toBeVisible();
  await page
    .getByRole("button", { name: "Add document version", exact: true })
    .click();
  const version = page.getByRole("dialog");
  await version.getByLabel("New version label").fill("1");
  await version.getByLabel("Document key").fill("browser-runbook");
  await version
    .getByLabel("Document title")
    .fill("Browser integration runbook");
  await version
    .getByLabel("Document content (Markdown)")
    .fill(
      "# Browser training runbook\n\nVerify service readiness using approved evidence.",
    );
  await version.getByLabel("I authorize processing this document").check();
  await version
    .getByRole("button", { name: "Create immutable version" })
    .click();
  await expect(version).not.toBeVisible();
  await page.getByRole("button", { name: "Ingest", exact: true }).click();
  await page
    .getByRole("button", { name: "Request publication review", exact: true })
    .click({ timeout: 60000 });
  await expect(
    page.getByRole("dialog").getByRole("link", { name: "Open review package" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await nav("Audit & History");
  await page
    .getByRole("button", { name: "Export audit CSV", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Download", exact: true }),
  ).toBeVisible({ timeout: 60000 });
  const audit = await new AxeBuilder({ page }).analyze();
  expect(audit.violations).toEqual([]);
});
