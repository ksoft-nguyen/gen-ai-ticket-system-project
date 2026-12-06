import { expect, test, type Page } from "@playwright/test";
import { workspaceFixture } from "./workspace-fixture";

async function designer(page: Page) {
  await workspaceFixture(page);
  await page.evaluate(() => {
    history.pushState(null, "", "/workflows/designer/template-1");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(
    page.getByRole("heading", { name: "CI/CD Investigation", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Export Workflow", exact: true }),
  ).toBeEnabled();
}

test("@ui-contract workflow designer keeps the reference layout inside the workspace sidebar and header", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 2259, height: 1026 });
  await designer(page);
  const flows = await page
    .getByRole("complementary", { name: "Workflow templates", exact: true })
    .boundingBox();
  const canvas = await page
    .getByRole("region", { name: "Workflow canvas", exact: true })
    .boundingBox();
  const header = await page.locator(".workflow-designer-header").boundingBox();
  const navigation = await page.locator(".sidebar").boundingBox();
  const topbar = await page.locator(".topbar").boundingBox();
  expect(navigation!.width).toBe(246);
  expect(topbar!.height).toBe(70);
  expect(flows!.x).toBe(navigation!.width);
  expect(flows!.y).toBe(topbar!.height);
  expect(flows!.height).toBe(1026 - topbar!.height);
  expect(flows!.width).toBeGreaterThan(425);
  expect(flows!.width).toBeLessThan(435);
  expect(header!.height).toBe(108);
  expect(canvas!.x).toBeCloseTo(flows!.x + flows!.width + 72, 0);
  expect(canvas!.y).toBe(topbar!.height + 108);
  expect(canvas!.y + canvas!.height).toBe(1026);
  await expect(
    page.getByRole("complementary", { name: "BPMN properties", exact: true }),
  ).toBeHidden();
  await expect(page.locator(".topbar")).toContainText("Workflow Designer");
  await expect(
    page.getByLabel("Project workspace", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation", exact: true })
      .getByRole("link", { name: "Workflow Designer", exact: true }),
  ).toHaveClass(/active/);
  await expect(page.locator(".bpmn-canvas .djs-palette")).toBeHidden();
  expect(
    await page
      .locator(".bpmn-canvas .djs-container")
      .evaluate((element) => getComputedStyle(element).backgroundImage),
  ).toContain("linear-gradient");
  expect(
    await page.evaluate(() => ({
      horizontal: document.documentElement.scrollWidth > innerWidth,
      vertical: document.documentElement.scrollHeight > innerHeight,
    })),
  ).toEqual({ horizontal: false, vertical: false });
  await page.screenshot({
    path: "/private/tmp/devflow-workflow-reference-desktop.png",
    fullPage: true,
  });
  await info.attach("reference-designer-desktop", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
});

test("@ui-contract flow search, collapse, editing, history and workflow settings remain reachable", async ({
  page,
}) => {
  await designer(page);
  await page
    .getByRole("searchbox", { name: "Search workflows", exact: true })
    .fill("no matching flow");
  await expect(
    page.getByText("No workflows match your search.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Search workflows", exact: true })
    .fill("");
  await expect(page.locator(".workflow-flow-card.selected")).toContainText(
    "CI/CD Investigation",
  );
  await page
    .getByRole("button", { name: "Collapse workflow list", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", {
      name: "Workflow templates",
      exact: true,
    }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Show workflow list", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", {
      name: "Workflow templates",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Published Versions", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Published versions", exact: true }),
  ).toContainText("immutable");
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page
    .getByRole("button", { name: "Workflow settings", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Clone as draft", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Request publication review",
      exact: true,
    }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByLabel("Select BPMN element", { exact: true })
    .selectOption("triage");
  const name = page
    .locator(".bpmn-standard-properties")
    .getByLabel("Name", { exact: true });
  if (!(await name.isVisible()))
    await page
      .locator(".bio-properties-panel-group-header")
      .filter({ hasText: "General" })
      .click();
  await expect(name).toBeVisible();
});

test("@ui-contract designer fits mobile and offers the workflow list and inspector as drawers", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await designer(page);
  await expect(page.locator(".topbar")).toBeVisible();
  await page
    .getByRole("button", { name: "Open navigation", exact: true })
    .click();
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation", exact: true })
      .getByRole("link", { name: "Workflow Designer", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Close navigation", exact: true })
    .click({ position: { x: 380, y: 300 } });
  await expect(
    page.getByRole("button", { name: "Show workflow list", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Show workflow list", exact: true })
    .click();
  await expect(
    page.getByRole("searchbox", { name: "Search workflows", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Collapse workflow list", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open properties", exact: true })
    .click();
  await page
    .getByLabel("Select BPMN element", { exact: true })
    .selectOption("triage");
  const name = page
    .locator(".bpmn-standard-properties")
    .getByLabel("Name", { exact: true });
  if (!(await name.isVisible()))
    await page
      .locator(".bio-properties-panel-group-header")
      .filter({ hasText: "General" })
      .click();
  await expect(name).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Close properties", exact: true })
    .click();
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await page.screenshot({
    path: "/private/tmp/devflow-workflow-reference-mobile.png",
    fullPage: true,
  });
});

test("@ui-contract tablet designer uses drawers beside the visible system navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 844 });
  await designer(page);
  await expect(page.locator(".sidebar")).toBeVisible();
  const project = await page
    .getByLabel("Project workspace", { exact: true })
    .boundingBox();
  const role = await page
    .getByLabel("Current project role", { exact: true })
    .boundingBox();
  expect(project!.x + project!.width).toBeLessThanOrEqual(820);
  expect(role!.x + role!.width).toBeLessThanOrEqual(820);
  await expect(
    page.getByRole("searchbox", { name: "Search workflows", exact: true }),
  ).toHaveCount(0);
  const canvas = await page
    .getByRole("region", { name: "Workflow canvas", exact: true })
    .boundingBox();
  expect(canvas!.width).toBe(820 - 218 - 48);
  const actions = await page.locator(".workflow-header-actions").boundingBox();
  expect(actions!.x + actions!.width).toBeLessThanOrEqual(820);
  await page
    .getByRole("button", { name: "Show workflow list", exact: true })
    .click();
  await expect(
    page.getByRole("searchbox", { name: "Search workflows", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Collapse workflow list", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open properties", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", { name: "BPMN properties", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("@ui-contract switching projects preserves unsaved BPMN until navigation is confirmed", async ({
  page,
}) => {
  await designer(page);
  await page
    .getByRole("button", { name: "Open properties", exact: true })
    .click();
  await page
    .getByLabel("Select BPMN element", { exact: true })
    .selectOption("triage");
  const name = page
    .locator(".bpmn-standard-properties")
    .getByLabel("Name", { exact: true });
  if (!(await name.isVisible()))
    await page
      .locator(".bio-properties-panel-group-header")
      .filter({ hasText: "General" })
      .click();
  await name.fill("Unsaved workspace change");
  await expect(
    page.getByRole("button", { name: "Save workflow", exact: true }),
  ).toBeEnabled();
  const project = page.getByLabel("Project workspace", { exact: true });
  await project.selectOption("project-city");
  const dialog = page.getByRole("dialog", {
    name: "Unsaved BPMN changes",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: "Stay in designer", exact: true })
    .click();
  await expect(project).toHaveValue("project-pay");
  await expect(name).toHaveValue("Unsaved workspace change");
  await project.selectOption("project-city");
  await dialog
    .getByRole("button", { name: "Discard and leave", exact: true })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await expect(project).toHaveValue("project-city");
  await expect(page.locator(".bpmn-designer")).toHaveCount(0);
});

for (const changed of [false, true]) {
  test(`@ui-contract starting a published workflow ${changed ? "rejects a changed binding" : "uses the selected ticket"}`, async ({
    page,
  }) => {
    await workspaceFixture(page, "ADMIN", {
      template: { status: "PUBLISHED", capabilities: { canEditDraft: false } },
    });
    let bindingChanged = false;
    let starts = 0;
    await page.route("**/projects/project-pay/workflow-bindings*", (route) => {
      return route.fulfill({
        json: {
          items: [
            {
              ticketType: "SOFTWARE_SUPPORT",
              templateVersionId: bindingChanged
                ? "newer-version"
                : "template-1",
            },
          ],
        },
      });
    });
    await page.route("**/tickets/ticket-1/workflow-instances", (route) => {
      starts += 1;
      return route.fulfill({ json: { id: "instance-1" } });
    });
    await page.evaluate(() => {
      history.pushState(null, "", "/workflows/designer/template-1");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await page
      .getByRole("button", { name: "Start Workflow", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Start workflow",
      exact: true,
    });
    await dialog
      .getByRole("combobox", { name: "Ticket to start", exact: true })
      .selectOption("ticket-1");
    bindingChanged = changed;
    await dialog
      .getByRole("button", { name: "Start selected ticket", exact: true })
      .click();
    if (changed) {
      await expect(dialog.getByRole("alert")).toContainText("binding changed");
      expect(starts).toBe(0);
    } else {
      await expect(page).toHaveURL(/workflows\/runtime\/instance-1$/);
      expect(starts).toBe(1);
    }
  });
}
