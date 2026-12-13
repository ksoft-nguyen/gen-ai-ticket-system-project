import { expect, type Page } from "@playwright/test";
import { id } from "../clients/workspace-api";
import { text, type Actor, type Json } from "../fixtures/environment";
import {
  documentKinds,
  qualityChecks,
  navigation,
} from "../selectors/contracts";

export class WorkspacePage {
  constructor(
    readonly page: Page,
    readonly actor: Actor,
    readonly projectId: string,
  ) {}
  async login() {
    await this.page.goto("/login");
    await expect(this.page.locator(".login-shell form")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const tokenField = this.page.getByLabel("Session token", { exact: true });
    if (await tokenField.isVisible()) await tokenField.fill(this.actor.token);
    else {
      await this.page
        .getByLabel("Username or email", { exact: true })
        .fill(this.actor.userId);
      await this.page
        .getByLabel("Password", { exact: true })
        .fill("DevFlowDemo!2026");
    }
    await this.page
      .getByRole("button", { name: "Sign in to workspace", exact: true })
      .click();
    await expect(
      this.page.getByRole("heading", {
        name: "Engineering Service Desk",
        exact: true,
      }),
    ).toBeVisible();
    await this.page
      .getByLabel("Project workspace")
      .selectOption(this.projectId);
  }
  async navigate(area: keyof typeof navigation) {
    await this.page
      .getByRole("navigation")
      .getByRole("link", { name: navigation[area], exact: true })
      .click();
  }
  async route(path: string) {
    // The product currently keeps its token in memory. Navigate through the SPA so a
    // genuine backend-authenticated session is retained; reload tests reauthenticate.
    await this.page.evaluate((next) => {
      window.history.pushState(null, "", next);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  }
  async openTicket(ticketId: string) {
    await this.route("/tickets/" + id(ticketId));
    await expect(
      this.page.getByRole("heading", { name: / · / }).first(),
    ).toBeVisible();
  }
  async openRuntime(instanceId: string) {
    await this.route("/workflows/runtime/" + id(instanceId));
    await expect(
      this.page.getByText("Template ", { exact: false }).first(),
    ).toBeVisible();
  }
  async openReview(reviewId: string) {
    await this.route("/approvals/" + id(reviewId));
    await expect(
      this.page.getByRole("heading", { name: "Quality decision", exact: true }),
    ).toBeVisible();
  }
  async openTemplate(versionId: string) {
    await this.route("/workflows/designer/" + id(versionId));
    await expect(
      this.page.getByRole("region", { name: "Workflow canvas" }),
    ).toBeVisible();
  }
  async reload() {
    const path = new URL(this.page.url()).pathname;
    await this.page.reload();
    await this.login();
    await this.route(path);
  }
}
export class TicketsPage {
  constructor(readonly app: WorkspacePage) {}
  async create(input: Json) {
    const { page } = this.app;
    await this.app.navigate("tickets");
    await page
      .getByRole("button", { name: "Create ticket", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Request type", { exact: true })
      .selectOption(text(input.type));
    await dialog.getByLabel("Title", { exact: true }).fill(text(input.title));
    await dialog
      .getByLabel("Description", { exact: true })
      .fill(text(input.description));
    const completed = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname.endsWith("/tickets"),
    );
    await dialog
      .getByRole("button", { name: "Create ticket", exact: true })
      .click();
    const response = await completed;
    expect(response.ok()).toBe(true);
    await expect(page).toHaveURL(/\/tickets\/[^/]+$/);
    return decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)!);
  }
}
export class MarkdownReviewPage {
  constructor(readonly app: WorkspacePage) {}
  async readAll() {
    for (const kind of documentKinds) {
      await this.app.page
        .getByRole("button", { name: kind + ".md", exact: true })
        .click();
      await expect(
        this.app.page.getByRole("article", { name: "Markdown document" }),
      ).toBeVisible();
    }
  }
  async checkAll() {
    for (const label of qualityChecks)
      await this.app.page.getByLabel(label, { exact: true }).check();
  }
  async approve(documents = true) {
    if (documents) await this.readAll();
    await this.checkAll();
    await this.app.page
      .getByRole("button", { name: "Approve exact package", exact: true })
      .click();
    await expect(
      this.app.page.getByText("APPROVED", { exact: true }),
    ).toBeVisible();
  }
  async rework(feedback: string) {
    await this.app.page
      .getByLabel("Decision", { exact: true })
      .selectOption("REQUEST_REWORK");
    await this.app.page.getByLabel("Decision feedback").fill(feedback);
    await this.app.page
      .getByLabel("Rework reason")
      .selectOption("INSUFFICIENT_EVIDENCE");
    await this.app.page
      .getByLabel("Required changes (one per line)")
      .fill("Add a read-only DNS verification step");
    await this.app.page
      .getByRole("button", { name: "Request rework", exact: true })
      .click();
    await expect(
      this.app.page.getByText("REWORK_REQUESTED", { exact: true }),
    ).toBeVisible();
  }
}
