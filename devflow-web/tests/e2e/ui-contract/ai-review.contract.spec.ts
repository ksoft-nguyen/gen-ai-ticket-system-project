import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { workspaceFixture } from "./workspace-fixture";

async function review(page: import("@playwright/test").Page) {
  const menu = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (await menu.isVisible()) await menu.click();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Approvals", exact: true })
    .click();
  await page.getByRole("link", { name: "Open review", exact: true }).click();
}
const checks = [
  "The output answers the original request",
  "Evidence and source references are appropriate",
  "Uncertainty, risks and limitations are clear",
  "The recommended action is safe and realistic",
];
test("@ui-contract rework requires feedback and sends reason plus required changes", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  await review(page);
  await page
    .getByLabel("Decision", { exact: true })
    .selectOption("REQUEST_REWORK");
  await page
    .getByRole("button", { name: "Request rework", exact: true })
    .click();
  expect(
    await page
      .getByLabel("Decision feedback")
      .evaluate((e) => (e as HTMLTextAreaElement).validity.valueMissing),
  ).toBe(true);
  expect(calls.filter((c) => c.path.endsWith("/decisions"))).toHaveLength(0);
  await page
    .getByLabel("Decision feedback")
    .fill(
      "Add explicit read-only DNS verification before drawing a conclusion.",
    );
  await page.getByLabel("Rework reason").selectOption("INSUFFICIENT_EVIDENCE");
  await page
    .getByLabel("Required changes (one per line)")
    .fill("Verify DNS\nRecord remaining uncertainty");
  await page
    .getByRole("button", { name: "Request rework", exact: true })
    .click();
  await expect
    .poll(() => calls.find((c) => c.path.endsWith("/decisions"))?.body)
    .toMatchObject({
      decision: "REQUEST_REWORK",
      reasonCodes: ["INSUFFICIENT_EVIDENCE"],
      requiredChanges: ["Verify DNS", "Record remaining uncertainty"],
      expectedRequestVersion: 4,
    });
});
test("@ui-contract withdrawn evidence keeps approval disabled and exposes a refresh/rework path", async ({
  page,
}) => {
  await workspaceFixture(page, "ADMIN", {
    review: {
      targetSnapshot: {
        evidenceUnavailable: true,
        notice:
          "Evidence access changed. Request a fresh attempt; approval is blocked.",
      },
      capabilities: { canReview: true, canApprove: false },
    },
  });
  await review(page);
  for (const label of checks)
    await page.getByLabel(label, { exact: true }).check();
  await expect(
    page.getByRole("button", { name: "Approve exact package", exact: true }),
  ).toBeDisabled();
  await expect(page.getByText(/Evidence access changed/)).toBeVisible();
  await page
    .getByLabel("Decision", { exact: true })
    .selectOption("REQUEST_REWORK");
  await expect(page.getByLabel("Rework reason")).toBeVisible();
});
test("@ui-contract untrusted Markdown cannot execute script or create executable links", async ({
  page,
}) => {
  await workspaceFixture(page, "ADMIN", {
    review: {
      targetSnapshot: {
        documents: {
          output:
            '# Untrusted output\n\n<script>window.__xss=1</script>\n\n[unsafe](javascript:alert%281%29)\n\n<iframe src="https://xss-canary.invalid"></iframe>\n\n## Evidence\nObserved timeout.\n\n## Questions\nNeeds review.',
        },
      },
    },
  });
  await review(page);
  await page.getByRole("button", { name: "output.md", exact: true }).click();
  const reader = page.getByRole("article", { name: "Markdown document" });
  await expect(
    reader.getByRole("heading", { name: "Untrusted output", exact: true }),
  ).toBeVisible();
  await expect(
    reader.locator('script,iframe,a[href^="javascript:"]'),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__xss,
    ),
  ).toBeUndefined();
  await expect(
    reader.getByText("Document contents", { exact: true }),
  ).toBeVisible();
});
test("@ui-contract published graph has a keyboard node inspector and immutable capability controls", async ({
  page,
}) => {
  await workspaceFixture(page, "ADMIN", {
    template: { status: "PUBLISHED", capabilities: { canEditDraft: false } },
  });
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Workflow Templates", exact: true })
    .click();
  await page.getByRole("link", { name: "Open designer", exact: true }).click();
  await page
    .getByRole("button", { name: "Open properties", exact: true })
    .click();
  await page.getByLabel("Select BPMN element").selectOption("triage");
  await expect(page.locator(".bpmn-readonly-properties")).toContainText(
    "Investigate incident",
  );
  await expect(
    page.getByRole("checkbox", { name: "Summarize the request", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Save workflow", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".bpmn-canvas .djs-palette")).toHaveCount(0);
});
test("@ui-contract draft capabilities preserve mandatory features and send the current revision", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Workflow Templates", exact: true })
    .click();
  await page.getByRole("link", { name: "Open designer", exact: true }).click();
  await page
    .getByRole("button", { name: "Open properties", exact: true })
    .click();
  await page.getByLabel("Select BPMN element").selectOption("triage");
  await expect(
    page.getByRole("checkbox", { name: "Summarize the request", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", {
      name: "Retrieve approved knowledge",
      exact: true,
    })
    .uncheck();
  await page
    .getByRole("button", { name: "Save workflow", exact: true })
    .click();
  await expect
    .poll(() =>
      calls.find((c) => c.method === "PUT" && c.path.endsWith("/bpmn")),
    )
    .toBeTruthy();
  const saved = calls.find(
    (c) => c.method === "PUT" && c.path.endsWith("/bpmn"),
  )!;
  expect(saved.headers["if-match"]).toBe("1");
  const { BpmnModdle } = await import("bpmn-moddle");
  const descriptor: Record<string, unknown> = JSON.parse(
    readFileSync(
      new URL(
        "../../../src/shared/api/generated/bpmn-moddle.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const parsed = await new BpmnModdle({ devflow: descriptor }).fromXML(
    String(saved.body.xml),
  );
  const model = parsed as unknown as {
    elementsById: Record<string, { get(name: string): string }>;
  };
  const caps = JSON.parse(
    model.elementsById.triage!.get("devflow:config"),
  ).aiCapabilities;
  expect(caps).not.toContain("retrieve");
  expect(caps).toEqual(
    expect.arrayContaining([
      "summarize",
      "classify",
      "render_markdown",
      "rework",
    ]),
  );
});
test("@ui-contract review remains readable at a mobile viewport with keyboard-accessible checks", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspaceFixture(page);
  await review(page);
  for (const kind of ["input", "output", "review"])
    await page.getByRole("button", { name: kind + ".md", exact: true }).click();
  const first = page.getByLabel(checks[0]!, { exact: true });
  await first.focus();
  await page.keyboard.press("Space");
  await expect(first).toBeChecked();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(
    audit.violations.filter((v) =>
      ["critical", "serious"].includes(v.impact ?? ""),
    ),
  ).toEqual([]);
});
test("@ui-contract runtime downloads the selected attempt document through its authorized API", async ({
  page,
}) => {
  await workspaceFixture(page);
  const markdown =
    "# Attempt output\n\nAttempt attempt-2 · Template tpl-cicd@1.4\n\nSynthetic approved-scope investigation; root cause remains unverified.";
  const attempt = {
    id: "attempt-2",
    number: 2,
    state: "WAITING_REVIEW",
    operation: "investigate",
    artifacts: [
      { id: "artifact-output", kind: "output", contentHash: "sha256:fixture" },
    ],
    citations: [],
    result: null,
  };
  const step = {
    id: "step-1",
    sequenceIndex: 0,
    state: "WAITING_REVIEW",
    currentAttemptId: "attempt-2",
    node: { name: "Investigate timeout", kind: "ai" },
    attempts: [attempt],
  };
  const instance = {
    id: "instance-1",
    ticketId: "ticket-1",
    currentStepId: "step-1",
    templateVersionId: "tpl-cicd@1.4",
    status: "WAITING_REVIEW",
    steps: [step],
  };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let value: unknown;
    if (path === "/api/v1/projects/project-pay/workflow-instances")
      value = { items: [instance], page: { hasMore: false } };
    else if (path === "/api/v1/workflow-instances/instance-1") value = instance;
    else if (path === "/api/v1/workflow-steps/step-1/attempts")
      value = { items: [attempt], page: { hasMore: false } };
    else if (path === "/api/v1/attempts/attempt-2") value = attempt;
    else if (path === "/api/v1/attempts/attempt-2/artifacts/output")
      return route.fulfill({ contentType: "text/markdown", body: markdown });
    else return route.fallback();
    await route.fulfill({ json: value });
  });
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Workflow Runtime", exact: true })
    .click();
  await page
    .getByRole("link", { name: "Inspect workflow", exact: true })
    .click();
  await expect(page.getByTestId("runtime-step-step-1")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("runtime-step-step-1")).toContainText(
    "Awaiting review",
  );
  await expect(
    page.getByRole("article", { name: "Markdown document" }),
  ).toContainText("Attempt attempt-2");
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download Output.md", exact: true })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("output-attempt-2.md");
  const stream = await download.createReadStream(),
    buffers: Buffer[] = [];
  for await (const part of stream!) buffers.push(Buffer.from(part));
  expect(Buffer.concat(buffers).toString("utf8")).toBe(markdown);
});
test("@ui-contract invalid server graph validation disables publication at the current revision", async ({
  page,
}) => {
  const calls = await workspaceFixture(page);
  await page.route(
    "**/api/v1/template-versions/template-1/validation",
    (route) =>
      route.fulfill({
        json: { valid: false, errors: ["Exactly one start and end required"] },
      }),
  );
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Workflow Templates", exact: true })
    .click();
  await page.getByRole("link", { name: "Open designer", exact: true }).click();
  await page
    .getByRole("button", { name: "Workflow settings", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Validate saved version", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "Exactly one start and end required",
  );
  await expect(
    page.getByRole("button", {
      name: "Request publication review",
      exact: true,
    }),
  ).toBeDisabled();
  expect(
    calls.filter(
      (c) => c.method === "POST" && c.path.endsWith("/review-requests"),
    ),
  ).toHaveLength(0);
});
