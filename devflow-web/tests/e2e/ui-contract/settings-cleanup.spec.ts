import { expect, test, type Page } from "@playwright/test";
import { workspaceFixture } from "./workspace-fixture";

async function settings(page: Page, role = "ADMIN") {
  await workspaceFixture(page, role);
  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name: "Project & Users", exact: true })
    .click();
}
test("@ui-contract settings sections preserve administration actions without displaying every form", async ({
  page,
}) => {
  await settings(page);
  await expect(
    page.getByRole("textbox", { name: "Project name", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "New team name", exact: true }),
  ).toHaveCount(0);
  const sections = page.getByRole("navigation", {
    name: "Project settings sections",
    exact: true,
  });
  await sections.getByRole("button", { name: "Members", exact: true }).click();
  await page.getByRole("button", { name: "Add member", exact: true }).click();
  const member = page.getByRole("dialog", {
    name: "Add project member",
    exact: true,
  });
  await expect(
    member.getByLabel("Existing user ID", { exact: true }),
  ).toBeVisible();
  await expect(member.getByLabel("Project role", { exact: true })).toHaveValue(
    "REQUESTER",
  );
  await member
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await sections.getByRole("button", { name: "Teams", exact: true }).click();
  await page.getByRole("button", { name: "Create team", exact: true }).click();
  const team = page.getByRole("dialog", { name: "Create team", exact: true });
  await expect(team.getByLabel("New team name", { exact: true })).toBeVisible();
  await team.getByRole("button", { name: "Close dialog", exact: true }).click();
  await sections
    .getByRole("button", { name: "Connectors", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Register connector", exact: true })
    .click();
  const connector = page.getByRole("dialog", {
    name: "Register connector",
    exact: true,
  });
  await expect(connector.getByLabel("Provider", { exact: true })).toHaveValue(
    "JIRA",
  );
  await expect(
    connector.getByLabel("Secret reference", { exact: true }),
  ).toBeVisible();
  await connector
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Role permissions", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Project roles", exact: true }),
  ).toContainText("Requester");
});

for (const role of ["REQUESTER", "TECH_LEAD"]) {
  test(`@ui-contract ${role} retains permitted settings without administrator controls`, async ({
    page,
  }) => {
    await settings(page, role);
    const sections = page.getByRole("navigation", {
      name: "Project settings sections",
      exact: true,
    });
    await expect(
      sections.getByRole("button", { name: "Connectors", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByLabel("Project name", { exact: true })).toHaveCount(
      0,
    );
    if (role === "TECH_LEAD") {
      await sections
        .getByRole("button", { name: "Members", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Add member", exact: true }),
      ).toHaveCount(0);
    } else {
      await expect(
        sections.getByRole("button", { name: "Members", exact: true }),
      ).toHaveCount(0);
    }
    await sections.getByRole("button", { name: "Teams", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Create team", exact: true }),
    ).toHaveCount(0);
  });
}
