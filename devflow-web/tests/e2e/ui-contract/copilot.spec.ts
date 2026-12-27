import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { copilotFixture } from "./copilot-fixture";
const composer = (page: Page) =>
  page.getByRole("textbox", { name: "Message Employee Copilot", exact: true });
async function send(
  page: Page,
  text = "Why does payment-api time out in UAT?",
) {
  await composer(page).fill(text);
  await composer(page).press("Enter");
}
test("CP-E2E-001 @ui-contract opens the v14 chat workspace in the current project", async ({
  page,
}) => {
  await copilotFixture(page);
  await expect(
    page.getByRole("heading", { name: "Employee AI Copilot", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".cp-chat-top")).toContainText(
    "Payments Engineering",
  );
  await expect(page.locator(".cp-prompt")).toHaveCount(4);
  await expect(
    page.getByRole("region", { name: "Employee Copilot workspace" }),
  ).toBeVisible();
});
test("CP-E2E-002 @ui-contract new chat never reuses previous messages", async ({
  page,
}) => {
  await copilotFixture(page);
  await page
    .getByRole("link", { name: /Payment API deployment investigation/ })
    .click();
  await expect(page.getByRole("log")).toContainText(
    "The cause remains unverified",
  );
  await page.getByRole("button", { name: "+ New chat", exact: true }).click();
  await expect(page.getByRole("log")).not.toContainText(
    "The cause remains unverified",
  );
  await expect(composer(page)).toHaveValue("");
});
test("CP-E2E-003 @ui-contract Enter submits a durable question and renders a safe answer", async ({
  page,
}) => {
  const fixture = await copilotFixture(page);
  await send(page);
  await expect(page.getByRole("log")).toContainText("Suggested investigation");
  expect(
    fixture.calls.filter((c) => c.path.endsWith("/messages")),
  ).toHaveLength(1);
});
test("@ui-contract a new topic updates the source rail without replacing historical answers", async ({
  page,
}) => {
  await copilotFixture(page);
  await page
    .getByRole("link", { name: /Payment API deployment investigation/ })
    .click();
  await expect(page.locator(".cp-rail")).toContainText("Connectivity runbook");
  await send(page, "How do I request read-only GitHub access?");
  await expect(page.getByRole("log")).toContainText(
    "repository owner approves",
  );
  await expect(page.locator(".cp-rail")).toContainText("GitHub access policy");
  await expect(page.locator(".cp-rail")).not.toContainText(
    "Connectivity runbook",
  );
  await expect(page.getByRole("log")).toContainText(
    "The cause remains unverified",
  );
});
test("@ui-contract an unavailable provider is not labelled as live AI assistance", async ({
  page,
}) => {
  await copilotFixture(page, { providerConfigured: false });
  await expect(page.locator(".cp-chat-top")).toContainText("AI unavailable");
  await expect(page.locator(".cp-chat-top")).not.toContainText(
    "● AI assistance",
  );
});
test("CP-E2E-004 @ui-contract Shift Enter inserts a newline without sending", async ({
  page,
}) => {
  const f = await copilotFixture(page);
  await composer(page).fill("First line");
  await composer(page).press("Shift+Enter");
  await composer(page).press("a");
  await expect(composer(page)).toHaveValue("First line\na");
  expect(f.calls.filter((c) => c.path.endsWith("/messages"))).toHaveLength(0);
});
test("CP-E2E-005 @ui-contract citations are reauthorized before showing their exact source version", async ({
  page,
}) => {
  const f = await copilotFixture(page);
  await send(page);
  await page
    .locator(".cp-source-list")
    .getByRole("button", { name: /KB-014/ })
    .click();
  await expect(page.getByRole("dialog")).toContainText("Version 3");
  await expect(page.getByRole("dialog")).toContainText("Verify DNS");
  expect(f.calls.some((c) => c.path.includes("/citations/KB-014"))).toBe(true);
});
test("CP-E2E-006 @ui-contract foreign ticket probes reveal no project metadata", async ({
  page,
}) => {
  await copilotFixture(page);
  await page.getByLabel("Project workspace").selectOption("project-city");
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Employee Copilot", exact: true })
    .click();
  await send(page, "What is the status of INC-1041?");
  await expect(page.getByRole("log")).toContainText(
    "not found or not authorized",
  );
  await expect(page.getByRole("log")).not.toContainText("Payment API pods");
  await expect(page.locator(".cp-source-list")).toHaveCount(0);
});
test("CP-E2E-007 @ui-contract create-ticket intent prepares a draft without creating a ticket", async ({
  page,
}) => {
  const f = await copilotFixture(page);
  await send(page, "Create a ticket for Jenkins deployment failure");
  await expect(
    page.getByText("Not submitted · Review required.", { exact: false }),
  ).toBeVisible();
  expect(f.createdCount()).toBe(0);
  expect(
    f.workspaceCalls.filter(
      (c) => c.method === "POST" && c.path.endsWith("/tickets"),
    ),
  ).toHaveLength(0);
});
test("CP-E2E-008 @ui-contract draft review is prefilled and editable without auto-submission", async ({
  page,
}) => {
  const f = await copilotFixture(page);
  await send(page, "Create a ticket for Jenkins deployment failure");
  await page
    .getByRole("button", { name: "Review ticket draft →", exact: true })
    .click();
  await expect(
    page.getByRole("dialog").getByLabel("Affected service"),
  ).toHaveValue("payment-api");
  await expect(page.getByRole("dialog").getByLabel("Environment")).toHaveValue(
    "UAT",
  );
  await page
    .getByRole("dialog")
    .getByLabel("Business impact")
    .fill("Release verification is blocked");
  expect(f.createdCount()).toBe(0);
});
test("CP-E2E-009 @ui-contract only explicit confirmation creates one versioned ticket", async ({
  page,
}) => {
  const f = await copilotFixture(page);
  await send(page, "Create a ticket for Jenkins deployment failure");
  await page
    .getByRole("button", { name: "Review ticket draft →", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create Ticket", exact: true })
    .click();
  await expect(page).toHaveURL(/\/tickets\/copilot-created-ticket$/);
  expect(f.createdCount()).toBe(1);
  const confirm = f.calls.find((c) => c.path.endsWith("/confirm"));
  expect(confirm?.body.version).toBe(1);
  expect(confirm?.body.fields.service).toBe("payment-api");
  expect(confirm?.key).toBeTruthy();
});
test("CP-E2E-010 @ui-contract Ask Copilot carries a reauthorized ticket context", async ({
  page,
}) => {
  const f = await copilotFixture(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Ticket Details", exact: true })
    .click();
  await page.getByRole("link", { name: "✦ Ask Copilot", exact: true }).click();
  await expect(page.locator(".cp-rail")).toContainText("INC-1041");
  await send(page);
  await expect(page.getByRole("log")).toContainText("Suggested investigation");
  expect(
    f.calls.find((c) => c.path === "conversations" && c.method === "POST")?.body
      .contextTicketId,
  ).toBe("ticket-1");
});
test("CP-E2E-011 @ui-contract project switches clear conversations and citations", async ({
  page,
}) => {
  await copilotFixture(page);
  await page
    .getByRole("link", { name: /Payment API deployment investigation/ })
    .click();
  await page.getByLabel("Project workspace").selectOption("project-city");
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Employee Copilot", exact: true })
    .click();
  await expect(page.locator(".cp-thread-list")).not.toContainText(
    "Payment API",
  );
  await expect(page.locator(".cp-thread-list")).toContainText("RabbitMQ retry");
  await expect(page.getByRole("log")).not.toContainText("Connectivity runbook");
});
test("CP-E2E-012 @ui-contract blank input never submits a turn", async ({
  page,
}) => {
  const f = await copilotFixture(page);
  await composer(page).fill("   ");
  await composer(page).press("Enter");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeDisabled();
  expect(f.calls.filter((c) => c.path.endsWith("/messages"))).toHaveLength(0);
});
test("CP-E2E-013 @ui-contract mobile chat has no page overflow and keeps a usable composer", async ({
  page,
}) => {
  await copilotFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(composer(page)).toBeVisible();
  await send(page);
  await expect(page.getByRole("log")).toContainText("Suggested investigation");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(page.locator(".cp-rail")).toBeHidden();
});
test("CP-E2E-014 @ui-contract keyboard controls and chat meet accessibility checks", async ({
  page,
}) => {
  await copilotFixture(page);
  await composer(page).focus();
  await expect(composer(page)).toBeFocused();
  const audit = await new AxeBuilder({ page }).analyze();
  expect(audit.violations).toEqual([]);
});
test("CP-E2E-015 @ui-contract provider failures retain the question and offer a safe retry", async ({
  page,
}) => {
  await copilotFixture(page, { fail: true });
  await send(page);
  await expect(page.getByRole("alert")).toContainText(
    "question has been saved",
  );
  await page.getByRole("button", { name: "Retry answer", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("Suggested investigation");
});
test("CP-E2E-016 @ui-contract duplicate keyboard sends do not duplicate messages or tickets", async ({
  page,
}) => {
  const f = await copilotFixture(page);
  await composer(page).fill("Create a ticket for Jenkins failure");
  await composer(page).press("Enter");
  await composer(page).press("Enter");
  await expect(
    page.getByRole("button", { name: "Review ticket draft →", exact: true }),
  ).toBeVisible();
  expect(f.calls.filter((c) => c.path.endsWith("/messages"))).toHaveLength(1);
  expect(f.createdCount()).toBe(0);
});
test("CP-E2E-017 @ui-contract injected Markdown cannot run scripts or expose external action links", async ({
  page,
}) => {
  await copilotFixture(page, { injection: true });
  await send(page);
  await expect(page.getByRole("log")).toContainText("Unsafe source");
  await expect(
    page
      .getByRole("log")
      .locator('script,iframe,a[href^="javascript:"],a[href^="https:"]'),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__copilot_xss,
    ),
  ).toBeUndefined();
});
test("CP-E2E-018 @ui-contract withdrawn source previews fail safely", async ({
  page,
}) => {
  await copilotFixture(page, { stale: true });
  await send(page);
  await page
    .locator(".cp-source-list")
    .getByRole("button", { name: /KB-014/ })
    .click();
  await expect(page.getByRole("log")).toContainText(
    "unavailable or no longer authorized",
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("CP-E2E-019 @ui-contract deletion removes a conversation and prevents reopening", async ({
  page,
}) => {
  await copilotFixture(page);
  await page
    .getByRole("link", { name: /Payment API deployment investigation/ })
    .click();
  await page
    .getByRole("button", { name: "Conversation actions", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Delete conversation", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm delete conversation", exact: true })
    .click();
  await expect(page).toHaveURL(/\/copilot$/);
  await expect(page.locator(".cp-thread-list")).not.toContainText(
    "Payment API deployment investigation",
  );
  await page.evaluate(() => {
    history.pushState(null, "", "/copilot/pay-history");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByRole("alert")).toContainText(
    "Conversation unavailable",
  );
});
test("CP-E2E-020 @ui-contract feedback persists independently from answer history", async ({
  page,
}) => {
  const f = await copilotFixture(page);
  await send(page);
  const before = await page
    .locator(".cp-message.assistant .cp-msg-bubble")
    .textContent();
  await page.getByRole("button", { name: "👍 Helpful", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("Feedback saved");
  expect(f.calls.find((c) => c.path.endsWith("/feedback"))?.body.rating).toBe(
    "helpful",
  );
  expect(
    await page.locator(".cp-message.assistant .cp-msg-bubble").textContent(),
  ).toBe(before);
});

test("@ui-contract re-signing in after reload restores the same persisted Copilot thread", async ({
  page,
}) => {
  await copilotFixture(page);
  await page
    .getByRole("link", { name: /Payment API deployment investigation/ })
    .click();
  await expect(page).toHaveURL(/copilot\/pay-history$/);
  await page.reload();
  await expect(page).toHaveURL(/login$/);
  await page
    .getByRole("button", { name: "Sign in to workspace", exact: true })
    .click();
  await expect(page).toHaveURL(/copilot\/pay-history$/);
  await expect(page.locator(".cp-message.assistant")).toContainText(
    "The cause remains unverified",
  );
});

test("CP-E2E-021 @ui-contract Copilot ticket confirmation opens its workflow runtime", async ({
  page,
}) => {
  const fixture = await copilotFixture(page);
  await send(
    page,
    "Create a ticket for payment-api PostgreSQL timeout in UAT; impact is release validation blocked.",
  );
  await expect(
    page.getByText("Not submitted · Review required.", { exact: false }),
  ).toBeVisible();
  expect(fixture.createdCount()).toBe(0);

  await page
    .getByRole("button", { name: "Review ticket draft →", exact: true })
    .click();
  const review = page.getByRole("form", { name: "Review ticket draft" });
  await expect(review.getByLabel("Affected service")).toHaveValue(
    "payment-api",
  );
  await review
    .getByLabel("Business impact")
    .fill("Release validation for payment-api is blocked");
  await review
    .getByRole("button", { name: "Create Ticket", exact: true })
    .click();

  await expect(page).toHaveURL(/\/tickets\/copilot-created-ticket$/);
  expect(fixture.createdCount()).toBe(1);
  const confirmation = fixture.calls.find((call) =>
    call.path.endsWith("/confirm"),
  );
  expect(confirmation?.body.version).toBe(1);
  expect(confirmation?.body.fields.impact).toContain("Release validation");

  await page
    .getByRole("button", { name: "Start workflow", exact: true })
    .click();
  await expect(page).toHaveURL(/\/workflows\/runtime\/copilot-instance$/);
  await expect(page.locator(".runtime-summary")).toContainText(
    "INC-3001 · Payment API UAT deployment failure",
  );
  await expect(page.locator(".runtime-step-list .step")).toHaveCount(2);
  await expect(
    page.getByTestId("runtime-step-copilot-step-triage"),
  ).toContainText("Review payment API evidence");
});

test("CP-E2E-022 @ui-contract linked-ticket question returns status with a verifiable ticket citation", async ({
  page,
}) => {
  const fixture = await copilotFixture(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Ticket Details", exact: true })
    .click();
  await page.getByRole("link", { name: "✦ Ask Copilot", exact: true }).click();
  await expect(page.locator(".cp-rail")).toContainText("INC-1041");

  await send(page, "What is the current status and progress of this ticket?");
  await expect(page.getByRole("log")).toContainText(
    "INC-1041 is currently OPEN",
  );
  const citation = page
    .locator(".cp-source-list")
    .getByRole("button", { name: /INC-1041/ });
  await expect(citation).toBeVisible();
  await citation.click();
  await expect(page.getByRole("dialog")).toContainText("Status: OPEN");
  expect(
    fixture.calls.some((call) => call.path.endsWith("/ticket-reference")),
  ).toBe(true);
  expect(fixture.createdCount()).toBe(0);
});
