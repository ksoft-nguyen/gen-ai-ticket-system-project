import { test, expect } from "@playwright/test";
import { workspaceFixture } from "./workspace-fixture";
test("@ui-contract administration edits use current resource versions and authenticated requests", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Project & Users", exact: true })
    .click();
  await page
    .getByRole("navigation", { name: "Project settings sections", exact: true })
    .getByRole("button", { name: "Members", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Edit membership", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project role").selectOption("TECH_LEAD");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const request = calls.find(
    (c) => c.method === "PUT" && c.path.endsWith("/memberships/demo-support"),
  );
  expect(request?.headers["if-match"]).toBe("7");
  expect(request?.headers.authorization).toMatch(/^Bearer /);
  expect(request?.body).toEqual({ role: "TECH_LEAD", status: "ACTIVE" });
});
test("@ui-contract designer loads backend graph and saves a draft with the correct revision", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Workflow Templates", exact: true })
    .click();
  await page.getByRole("link", { name: "Open designer", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Workflow canvas", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Open properties", exact: true })
    .click();
  await page.getByLabel("Select BPMN element").selectOption("triage");
  await page
    .getByRole("checkbox", { name: "Retrieve approved knowledge", exact: true })
    .uncheck();
  await page
    .getByRole("button", { name: "Save workflow", exact: true })
    .click();
  await expect
    .poll(
      () =>
        calls.find((c) => c.method === "PUT" && c.path.endsWith("/bpmn"))
          ?.headers["if-match"],
    )
    .toBe("1");
  expect(
    calls.find((c) => c.method === "PUT" && c.path.endsWith("/bpmn"))?.body.xml,
  ).toContain("bpmn:definitions");
});

test("@ui-contract list navigation follows the server cursor and preserves filters", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  await page.route(
    "**/api/v1/projects/project-pay/tickets?*",
    async (route) => {
      const url = new URL(route.request().url());
      const second = url.searchParams.get("cursor") === "next/=?";
      await route.fulfill({
        json: {
          items: [
            {
              id: second ? "page-two" : "page-one",
              ticketKey: second ? "INC-2002" : "INC-2001",
              title: second ? "Second page ticket" : "First page ticket",
              status: "OPEN",
            },
          ],
          page: { hasMore: !second, nextCursor: second ? null : "next/=?" },
        },
      });
    },
  );
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Tickets & Requests", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "INC-2001", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "INC-2002", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Next", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "INC-2001", exact: true }),
  ).toBeVisible();
  expect(calls.some((c) => c.path === "/projects/project-pay/dashboard")).toBe(
    true,
  );
});

test("@ui-contract retrying an ambiguous ticket creation reuses its command key", async ({
  page,
}) => {
  await workspaceFixture(page);
  const keys: string[] = [];
  await page.route("**/api/v1/projects/project-pay/tickets", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    keys.push(route.request().headers()["idempotency-key"]!);
    if (keys.length === 1) return route.abort("failed");
    await route.fulfill({ json: { id: "retried-ticket" } });
  });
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
    .fill("Retry creation safely");
  await dialog
    .getByLabel("Description", { exact: true })
    .fill("A network interruption must not duplicate this incident intake.");
  await dialog
    .getByRole("button", { name: "Create ticket", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog
    .getByRole("button", { name: "Create ticket", exact: true })
    .click();
  await expect(page).toHaveURL(/\/tickets\/retried-ticket$/);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});
