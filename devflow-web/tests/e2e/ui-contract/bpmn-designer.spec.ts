import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { workspaceFixture } from "./workspace-fixture";

const xml = readFileSync(
  new URL("./reviewed-workflow.bpmn", import.meta.url),
  "utf8",
);
async function open(page: Page) {
  const calls = await workspaceFixture(page);
  const navigation = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (await navigation.isVisible()) await navigation.click();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Workflow Templates", exact: true })
    .click();
  await page.getByRole("link", { name: "Open designer", exact: true }).click();
  await page
    .getByRole("button", { name: "Open properties", exact: true })
    .click();
  await expect(page.locator(".bpmn-canvas .djs-palette")).toBeVisible();
  await page.getByLabel("Modeling tools", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "XML source", exact: true }),
  ).toBeEnabled();
  await page.getByLabel("Modeling tools", { exact: true }).click();
  return calls;
}
async function selectTask(page: Page) {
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
  return name;
}

async function bpmnAction(page: Page, name: string) {
  if (!(await page.locator(".bpmn-tools-menu").getAttribute("open"))) {
    const menu = page.locator(".bpmn-tools-menu");
    if (
      !(await menu.evaluate((element) => (element as HTMLDetailsElement).open))
    )
      await page.getByLabel("Modeling tools", { exact: true }).click();
  }
  await page.getByRole("button", { name, exact: true }).click();
}

test("@ui-contract BPMN native properties, undo, redo, exports and persisted remount work together", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const calls = await open(page),
    name = await selectTask(page);
  await name.fill("Updated investigation");
  await page.getByLabel("Modeling tools", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeEnabled();
  await bpmnAction(page, "Undo");
  await expect(name).toHaveValue("Investigate incident");
  await bpmnAction(page, "Redo");
  await expect(name).toHaveValue("Updated investigation");
  await bpmnAction(page, "Save BPMN draft");
  await expect(
    page.getByText("BPMN draft saved.", { exact: true }),
  ).toBeVisible();
  const saved = calls.find(
    (call) => call.method === "PUT" && call.path.endsWith("/bpmn"),
  )!;
  expect(saved.headers["if-match"]).toBe("1");
  expect(saved.headers["idempotency-key"]).toBeTruthy();
  expect(String(saved.body.xml)).toContain('name="Updated investigation"');
  const exported = page.waitForEvent("download");
  await bpmnAction(page, "Export BPMN");
  const file = await exported;
  expect(readFileSync((await file.path())!, "utf8")).toContain(
    "Updated investigation",
  );
  const vector = page.waitForEvent("download");
  await bpmnAction(page, "Export SVG");
  expect(readFileSync((await (await vector).path())!, "utf8")).toContain(
    "<svg",
  );
  await page.getByRole("link", { name: /Template registry/ }).click();
  await page.getByRole("link", { name: "Open designer", exact: true }).click();
  await expect(await selectTask(page)).toHaveValue("Updated investigation");
  expect(errors).toEqual([]);
});

test("@ui-contract BPMN context tools create real shapes and support history", async ({
  page,
}) => {
  await open(page);
  await selectTask(page);
  const shapes = page.locator(
    ".bpmn-canvas .djs-shape:not([data-element-id$='_label'])",
  );
  await expect(shapes).toHaveCount(3);
  await page
    .locator('.djs-context-pad .entry[data-action="append.append-task"]')
    .click();
  await expect(shapes).toHaveCount(4);
  await bpmnAction(page, "Undo");
  await expect(shapes).toHaveCount(3);
  await bpmnAction(page, "Redo");
  await expect(shapes).toHaveCount(4);
});

test("@ui-contract BPMN XML source validates before replacing the current model", async ({
  page,
}) => {
  await open(page);
  await bpmnAction(page, "XML source");
  const dialog = page.getByRole("dialog", {
    name: "BPMN XML source",
    exact: true,
  });
  const source = dialog.getByRole("textbox", {
    name: "BPMN XML source",
    exact: true,
  });
  await source.fill("<bpmn:definitions>");
  await dialog
    .getByRole("button", { name: "Apply XML source", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await source.fill(
    xml.replace('name="Investigate incident"', 'name="Imported source update"'),
  );
  await dialog
    .getByRole("button", { name: "Apply XML source", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(await selectTask(page)).toHaveValue("Imported source update");
  await expect(
    page.getByRole("button", { name: "Save workflow", exact: true }),
  ).toBeEnabled();
});

test("@ui-contract BPMN gateway import preserves drafts and locates execution issues", async ({
  page,
}) => {
  const calls = await open(page);
  const gateway = xml.replaceAll("bpmn:serviceTask", "bpmn:exclusiveGateway");
  await page.getByLabel("Import BPMN file", { exact: true }).setInputFiles({
    name: "gateway.bpmn",
    mimeType: "application/xml",
    buffer: Buffer.from(gateway),
  });
  await expect(
    page.getByText("BPMN imported. Save the draft to persist it.", {
      exact: true,
    }),
  ).toBeVisible();
  await bpmnAction(page, "Save BPMN draft");
  await expect(
    page.getByText("BPMN draft saved.", { exact: true }),
  ).toBeVisible();
  expect(
    String(
      calls.find((call) => call.method === "PUT" && call.path.endsWith("/bpmn"))
        ?.body.xml,
    ),
  ).toContain("exclusiveGateway");
  await page.route("**/template-versions/template-1/bpmn/validation", (route) =>
    route.fulfill({
      json: {
        valid: false,
        profile: "devflow-reviewed-v1",
        nodeCount: 3,
        edgeCount: 2,
        errors: ["Exclusive gateways require another execution engine."],
        issues: [
          {
            elementId: "triage",
            code: "UNSUPPORTED_ELEMENT",
            message: "Exclusive gateways require another execution engine.",
          },
        ],
      },
    }),
  );
  await bpmnAction(page, "Validate BPMN");
  await expect(
    page.getByRole("region", { name: "BPMN execution validation" }),
  ).toContainText("Exclusive gateways require another execution engine.");
  await page.locator(".bpmn-issue").click();
  await expect(
    page.getByLabel("Select BPMN element", { exact: true }),
  ).toHaveValue("triage");
  await expect(
    page.locator('.djs-element[data-element-id="triage"]'),
  ).toHaveClass(/bpmn-invalid/);
});

test("@ui-contract BPMN conflicts preserve local edits and reload explicitly", async ({
  page,
}) => {
  await open(page);
  let changed = false;
  await page.route("**/template-versions/template-1/bpmn", (route) => {
    if (route.request().method() === "PUT") {
      changed = true;
      return route.fulfill({
        status: 412,
        json: {
          error: {
            code: "PRECONDITION_FAILED",
            message: "Another editor saved a newer revision.",
          },
        },
      });
    }
    return route.fulfill({
      json: {
        xml: changed
          ? xml.replace("Investigate incident", "Server version")
          : xml,
        revision: changed ? 2 : 1,
        status: "DRAFT",
        capabilities: { canEditDraft: true },
      },
    });
  });
  const name = await selectTask(page);
  await name.fill("Retained local edit");
  await bpmnAction(page, "Save BPMN draft");
  await expect(
    page.getByText("This version changed on the server.", { exact: true }),
  ).toBeVisible();
  await expect(name).toHaveValue("Retained local edit");
  await page
    .getByRole("button", { name: "Workflow settings", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Request publication review",
      exact: true,
    }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Reload server version", exact: true })
    .click();
  await expect(
    page.getByText("Reloaded the server version.", { exact: true }),
  ).toBeVisible();
  await expect(await selectTask(page)).toHaveValue("Server version");
});

test("@ui-contract BPMN navigation protects unsaved changes", async ({
  page,
}) => {
  await open(page);
  const name = await selectTask(page);
  await name.fill("Unsaved diagram change");
  await expect(
    page.getByRole("button", { name: "Save workflow", exact: true }),
  ).toBeEnabled();
  await page.getByRole("link", { name: /Template registry/ }).click();
  const dialog = page.getByRole("dialog", {
    name: "Unsaved BPMN changes",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: "Stay in designer", exact: true })
    .click();
  await expect(name).toHaveValue("Unsaved diagram change");
  await page.getByRole("link", { name: /Template registry/ }).click();
  await dialog
    .getByRole("button", { name: "Discard and leave", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Workflow Template Registry",
      exact: true,
    }),
  ).toBeVisible();
});

test("@ui-contract BPMN designer remains usable at a mobile viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(page.locator(".bpmn-properties")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Close properties", exact: true })
    .click();
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Zoom in", exact: true }),
  ).toBeEnabled();
});
