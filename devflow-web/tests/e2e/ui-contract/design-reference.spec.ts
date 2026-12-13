import { test, expect, type Page } from "@playwright/test";
import { workspaceFixture } from "./workspace-fixture";
import { copilotFixture } from "./copilot-fixture";

// Measurements are taken from the supplied v12 workspace and v13 login HTML.
// These checks catch layout drift without tying screenshots to changing API data.
for (const viewport of [
  { width: 1600, height: 1000 },
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`@ui-contract simplified login dimensions at ${viewport.width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport);
    await page.route("**/api/v1/auth/demo-accounts", (route) =>
      route.fulfill({
        json: {
          accounts: [
            {
              id: "demo-requester",
              username: "demo",
              email: "demo@devflow.test",
              displayName: "Alex Morgan",
              role: "USER",
            },
          ],
          demoCredentials: {
            identifier: "demo@devflow.test",
            password: "DevFlowDemo!2026",
          },
        },
      }),
    );
    await page.goto("/login");
    const left = await page.locator(".auth-page .left").boundingBox();
    expect(left?.x).toBe(0);
    expect(left?.width).toBeCloseTo(
      viewport.width > 970 ? viewport.width * 0.44 : viewport.width,
      0,
    );
    const shell = await page.locator(".login-shell").boundingBox();
    expect(shell?.width).toBeCloseTo(
      viewport.width > 480 ? 440 : viewport.width - 38,
      0,
    );
    for (const selector of [
      "#username",
      "#password",
      ".login-shell form > .primary",
    ])
      expect((await page.locator(selector).boundingBox())?.height).toBe(52);
    await expect(page.locator(".auth-page .right")).toBeVisible({
      visible: viewport.width > 970,
    });
    const headingSize = await page
      .locator(".auth-page h1")
      .evaluate((el) => getComputedStyle(el).fontSize);
    expect(parseFloat(headingSize)).toBeCloseTo(
      viewport.width <= 480 ? 38 : Math.min(46, viewport.width * 0.0305),
      1,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await info.attach(`login-${viewport.width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });
}

async function route(page: Page, path: string) {
  await page.evaluate((next) => {
    window.history.pushState(null, "", next);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

test("@ui-contract v12 workspace foundations and page compositions", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await workspaceFixture(page);
  expect((await page.locator(".sidebar").boundingBox())?.width).toBe(246);
  expect((await page.locator(".topbar").boundingBox())?.height).toBe(70);
  expect((await page.locator(".content").boundingBox())?.x).toBe(246);
  const sidebarColor = await page
    .locator(".sidebar")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(sidebarColor).toBe("rgb(17, 27, 46)");
  const columns = await page
    .locator(".dashboard-columns")
    .evaluate((el) =>
      getComputedStyle(el).gridTemplateColumns.split(" ").map(parseFloat),
    );
  expect(columns[0]! / columns[1]!).toBeCloseTo(1.65, 2);
  expect(await page.locator("nav .navhead").count()).toBe(5);
  for (const [path, selector] of [
    ["/tickets/ticket-1", ".ticket-detail-layout"],
    ["/workflows/templates", ".template-grid"],
    ["/knowledge", ".knowledge-columns"],
    ["/knowledge/sources", ".source-metrics"],
    ["/settings", ".settings-grid"],
    ["/approvals/review-1", ".review-with-decision"],
  ]) {
    await route(page, path!);
    await expect(page.locator(selector!)).toBeVisible();
    const tracks = await page
      .locator(selector!)
      .evaluate(
        (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
      );
    expect(tracks).toBe(
      path === "/knowledge/sources" ? 3 : path === "/settings" ? 1 : 2,
    );
  }
  await route(page, "/workflows/designer/template-1");
  await expect(page.locator(".bpmn-editor-layout")).toBeVisible();
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page.locator(".topbar")).toContainText("Workflow Designer");
  await expect(
    page.getByRole("complementary", {
      name: "Workflow templates",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Open properties", exact: true })
    .click();
  const panes = await page
    .locator(".bpmn-editor-layout")
    .evaluate(
      (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
    );
  expect(panes).toBe(2);
  await info.attach("designer-desktop", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
});

test("@ui-contract username and password are prefilled, editable and validated by the server", async ({
  page,
}) => {
  await page.route("**/api/v1/auth/demo-accounts", (route) =>
    route.fulfill({
      json: {
        demoCredentials: {
          identifier: "demo@devflow.test",
          password: "DevFlowDemo!2026",
        },
      },
    }),
  );
  let submitted: unknown;
  let sessionChecked = false;
  await page.route("**/api/v1/auth/login", (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({
      status: 401,
      json: { message: "Invalid username/email or password" },
    });
  });
  await page.route("**/api/v1/me", (route) => {
    sessionChecked = true;
    return route.fulfill({ json: {} });
  });
  await page.goto("/login");
  await expect(
    page.getByLabel("Username or email", { exact: true }),
  ).toHaveValue("demo@devflow.test");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue(
    "DevFlowDemo!2026",
  );
  await expect(
    page.getByLabel("Available account", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Use session token", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Show password", exact: true })
    .click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "type",
    "text",
  );
  await page
    .getByRole("button", { name: "Hide password", exact: true })
    .click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "type",
    "password",
  );
  await page
    .getByLabel("Username or email", { exact: true })
    .fill("taylor@devflow.test");
  await page.getByLabel("Password", { exact: true }).fill("wrong-password");
  await page
    .getByRole("button", { name: "Sign in to workspace", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Invalid username/email or password",
  );
  expect(submitted).toEqual({
    identifier: "taylor@devflow.test",
    password: "wrong-password",
  });
  expect(sessionChecked).toBe(false);
  await expect(page).toHaveURL(/login$/);
  await page
    .getByRole("button", { name: "Reset demo account", exact: true })
    .click();
  await expect(
    page.getByLabel("Username or email", { exact: true }),
  ).toHaveValue("demo@devflow.test");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue(
    "DevFlowDemo!2026",
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("@ui-contract prefilled credentials sign in without an account picker", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  const login = calls.find(
    (call) => call.path === "/auth/login" && call.method === "POST",
  );
  expect(login?.body).toEqual({
    identifier: "casey@devflow.test",
    password: "DevFlowDemo!2026",
  });
  await expect(
    page.getByLabel("Current project role", { exact: true }),
  ).toHaveText("User");
});

test("@ui-contract token login remains available when demo accounts are disabled", async ({
  page,
}) => {
  await page.route("**/api/v1/auth/demo-accounts", (route) =>
    route.fulfill({ status: 404, json: {} }),
  );
  await page.route("**/api/v1/me", (route) =>
    route.fulfill({
      status: 401,
      json: { error: { message: "Invalid workspace token" } },
    }),
  );
  await page.goto("/login");
  await page.getByLabel("Session token", { exact: true }).fill("invalid-token");
  await page
    .getByRole("button", { name: "Sign in to workspace", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Invalid workspace token",
  );
  await expect(page).toHaveURL(/login$/);
});

// Track sizes and collapse points match the supplied v14 Copilot CSS.
for (const viewport of [
  { width: 1600, height: 1000 },
  { width: 1280, height: 900 },
  { width: 1100, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`@ui-contract v14 Copilot composition at ${viewport.width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport);
    await copilotFixture(page);
    await route(page, "/copilot");
    const shell = page.locator(".copilot-shell");
    await expect(shell).toBeVisible();
    const style = await shell.evaluate((el) => {
      const css = getComputedStyle(el);
      return {
        display: css.display,
        columns: css.gridTemplateColumns.split(" ").map(parseFloat),
        radius: css.borderRadius,
      };
    });
    expect(style.radius).toBe("12px");
    if (viewport.width > 760) {
      expect(style.display).toBe("grid");
      expect(style.columns[0]).toBe(
        viewport.width > 1450 ? 238 : viewport.width > 1230 ? 220 : 210,
      );
      expect(style.columns).toHaveLength(viewport.width > 1230 ? 3 : 2);
      if (viewport.width > 1230)
        expect(style.columns[2]).toBe(viewport.width > 1450 ? 272 : 240);
    } else {
      expect(style.display).toBe("flex");
      expect(
        await page
          .locator(".cp-thread-list")
          .evaluate((el) => getComputedStyle(el).display),
      ).toBe("flex");
    }
    await expect(page.locator(".cp-rail")).toBeVisible({
      visible: viewport.width > 1230,
    });
    await expect(page.locator(".cp-prompt")).toHaveCount(4);
    await expect
      .poll(() => page.locator(".cp-messages").evaluate((el) => el.scrollTop))
      .toBe(0);
    await expect(page.locator(".cp-composer textarea")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await info.attach(`copilot-${viewport.width}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });
}

for (const viewport of [
  { width: 1600, height: 1000 },
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`@ui-contract v14 long chat keeps its composer within the shell at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await copilotFixture(page);
    await page
      .getByRole("link", { name: /Payment API deployment investigation/ })
      .click();
    const input = page.getByRole("textbox", {
      name: "Message Employee Copilot",
    });
    await expect(page.locator(".cp-message.assistant")).toHaveCount(1);
    await expect(input).toBeEnabled();
    await input.fill("Explain the UAT timeout\n".repeat(70));
    await input.press("Enter");
    await expect(page.locator(".cp-message.assistant")).toHaveCount(2);
    const shell = await page.locator(".copilot-shell").boundingBox();
    const composer = await page.locator(".cp-composer").boundingBox();
    expect(composer!.y + composer!.height).toBeLessThanOrEqual(
      shell!.y + shell!.height,
    );
    expect(
      await page
        .locator(".cp-messages")
        .evaluate((el) => el.scrollHeight > el.clientHeight),
    ).toBe(true);
    await expect
      .poll(() =>
        page
          .locator(".cp-messages")
          .evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
      )
      .toBeLessThanOrEqual(2);
    await input.scrollIntoViewIfNeeded();
    await expect(input).toBeInViewport();
    const send = await page.locator(".cp-send").boundingBox();
    expect(send!.x + send!.width).toBeLessThanOrEqual(viewport.width);
  });
}
