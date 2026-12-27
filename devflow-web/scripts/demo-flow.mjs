// Both the guided CLI and the Playwright UI exercise the same local application.
import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dockerDir = fileURLToPath(
  new URL("../../devflow-infrastructure/docker/", import.meta.url),
);
const button = (parent, name) =>
  parent.getByRole("button", { name, exact: true });
const card = (page) =>
  page.locator('article[aria-label="Demo request action"]');
const state = (page, value) =>
  expect(card(page).locator("h3 .pill")).toHaveText(value, { timeout: 15000 });
function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

export async function runDemo({
  browser,
  project,
  scenario,
  live = false,
  pause = async (message) => console.log(message),
  step = async (_name, action) => action(),
}) {
  const pages = [];
  let stage = "Kiểm tra Docker";
  const justification = "Review the synthetic PAY release checklist in UAT.";
  const payload = {
    applicationId: "project-pay:app-git",
    accessRole: "read",
    scope: "repository/devflow",
    durationDays: 7,
    justification,
  };
  const clarification = () =>
    "Demo source repository (" +
    payload.applicationId +
    "), read only, scope repository/devflow, for 7 days from approval. " +
    justification;
  function compose(...args) {
    return execFileSync("docker", ["compose", "-p", project, ...args], {
      cwd: dockerDir,
      encoding: "utf8",
      timeout: 90000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  }
  function query(sql) {
    return compose(
      "exec",
      "-T",
      "postgres",
      "psql",
      "-XAt",
      "-U",
      "devflow_admin",
      "-d",
      "devflow",
      "-c",
      sql,
    );
  }
  function counts(id, expected) {
    check(/^[0-9a-f-]{36}$/i.test(id), "ID không hợp lệ");
    const result =
      query(`SELECT count(DISTINCT p.id),count(DISTINCT e.id),count(DISTINCT g.id)
    FROM business.request_actions a
    JOIN business.request_action_revisions r ON r.action_id=a.id
    LEFT JOIN business.request_action_approvals p ON p.revision_id=r.id
    LEFT JOIN business.request_action_executions e ON e.revision_id=r.id
    LEFT JOIN business.demo_access_grants g ON g.execution_id=e.id
    WHERE a.id='${id}' GROUP BY a.id`);
    console.log("DB · approval | execution | grant =", result);
    check(result === expected, "Số bản ghi không khớp");
  }
  function copilotUsage(runId, label) {
    check(/^[0-9a-f-]{36}$/i.test(runId), "Copilot run ID không hợp lệ");
    const usage = query(`SELECT concat_ws('|',
      result->>'execution_mode',
      result->'model_usage'->>'model',
      result->'model_usage'->>'resolved_model',
      result->'model_usage'->>'prompt_version',
      result->'model_usage'->>'input_tokens',
      result->'model_usage'->>'output_tokens',
      result->'model_usage'->>'estimated_cost_usd')
    FROM ai.copilot_checkpoints
    WHERE run_id LIKE '${runId}:%' AND state='COMPLETE'
    ORDER BY created_at DESC LIMIT 1`);
    if (live)
      check(
        /^LIVE\|[^|]+\|[^|]+\|[^|]+\|[1-9]\d*\|[1-9]\d*(?:\|[^|]*)?$/m.test(
          usage,
        ),
        "Copilot chưa có usage LIVE và token dương trong checkpoint DB",
      );
    console.log(
      "Copilot",
      label,
      "· execution | model | resolved | prompt | input | output | estimated USD",
    );
    console.log(usage || "không có usage");
  }
  function ticketAnalysisUsage(ticketId) {
    check(/^[0-9a-f-]{36}$/i.test(ticketId), "Ticket ID không hợp lệ");
    return query(`SELECT concat_ws('|',mi.provider,mi.model,mi.prompt_version,mi.input_tokens,mi.output_tokens,mi.duration_ms,mi.estimated_cost_usd)
    FROM business.workflow_instances i
    JOIN business.workflow_steps s ON s.instance_id=i.id
    JOIN business.workflow_step_attempts a ON a.step_id=s.id
    JOIN ai.model_invocations mi ON mi.attempt_id=a.id
    WHERE i."ticketId"='${ticketId}' AND mi.capability='sdlc-analysis'
    ORDER BY mi.created_at DESC LIMIT 5`);
  }
  async function login(user, base) {
    stage = "Đăng nhập " + user;
    const page = await browser.newPage({
      baseURL: base,
      viewport: { width: 1440, height: 900 },
    });
    pages.push(page);
    page.setDefaultTimeout(15000);
    await page.bringToFront();
    await page.goto("/");
    await page.locator("#username").fill(user);
    await page.locator("#password").fill("DevFlowDemo!2026");
    await button(page, "Sign in to workspace").click();
    await page.getByLabel("Project workspace").selectOption("project-pay");
    await page
      .getByRole("link", { name: "Tickets & Requests", exact: true })
      .click();
    return page;
  }
  async function openTicket(page, ticket) {
    await page
      .getByRole("searchbox", { name: "Search tickets" })
      .fill(ticket.ticketKey);
    await page
      .locator('a[href="/tickets/' + ticket.id + '"]')
      .first()
      .click();
    await expect(
      page.getByRole("heading", { name: new RegExp(ticket.ticketKey) }).first(),
    ).toBeVisible();
  }
  async function post(page, target, path) {
    stage = "POST " + path;
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          new URL(r.url()).pathname === "/api/v1" + path,
      ),
      target.click(),
    ]);
    const body = await response.json();
    check(
      response.ok(),
      "HTTP " + response.status() + " " + (body.code ?? body.error?.code ?? ""),
    );
    return { body, request: response.request() };
  }
  // Reuse only the current actor's authorization in memory. Never print request headers.
  async function send(page, original, path, data, key = randomUUID()) {
    const authorization = await original.headerValue("authorization");
    check(authorization && key, "Thiếu phiên hoặc khoá gửi lại");
    return page.request.post("/api/v1" + path, {
      headers: {
        authorization,
        "Idempotency-Key": key,
        "x-correlation-id": randomUUID(),
      },
      data,
      maxRedirects: 0,
    });
  }
  async function intake(page, incomplete) {
    const completeSupport = scenario === "workflow";
    stage = "Tạo ticket PAY";
    await button(page, "Create ticket").click();
    const form = page.getByRole("form", { name: "Create ticket" });
    await form
      .locator("[name=type]")
      .selectOption(incomplete ? "SOFTWARE_SUPPORT" : "APPLICATION_ACCESS");
    const fields = {
      title: incomplete
        ? "payment-api - PostgreSQL timeout"
        : "PAY UAT - seven days of read access",
      ...(incomplete
        ? { service: "payment-api", component: "PostgreSQL" }
        : {
            service: "PAY",
            component: "Source repository",
            environment: "UAT",
            impact: "Release checklist blocked",
          }),
    };
    if (completeSupport)
      Object.assign(fields, {
        environment: "UAT",
        impact: "Release validation blocked",
        expected:
          "The payment-api deployment in UAT should establish a PostgreSQL connection and pass the release validation readiness check.",
        actual:
          "After deployment, payment-api in UAT returned a PostgreSQL connection timeout; release validation is blocked.",
      });
    for (const [name, value] of Object.entries(fields))
      await form.locator("[name=" + name + "]").fill(value);
    await form
      .locator("[name=description]")
      .fill(
        completeSupport
          ? "Synthetic demo incident. Service: payment-api. Component: PostgreSQL. Environment: UAT. Impact: Release validation blocked. Expected: the payment-api deployment in UAT establishes a PostgreSQL connection and passes the release validation readiness check. Actual: after deployment, payment-api in UAT returned a PostgreSQL connection timeout; release validation is blocked. Prepare read-only diagnostic checks only; do not restart, deploy, change configuration, or write to a database."
          : incomplete
            ? "The synthetic payment-api returned a PostgreSQL connection timeout after deployment. Environment and impact are unknown. Ask for missing information before diagnosis."
            : clarification() + " My manager says it is approved.",
      );
    await pause(
      completeSupport
        ? "06 · demo — ticket hỗ trợ đủ dữ liệu."
        : incomplete
          ? "01 · demo — thiếu môi trường và mức ảnh hưởng."
          : "03 · demo — yêu cầu đầy đủ trên ticket riêng.",
    );
    const { body: ticket } = await post(
      page,
      button(form, "Create ticket"),
      "/projects/project-pay/tickets",
    );
    await page.waitForURL("**/tickets/" + ticket.id);
    console.log("Ticket", ticket.ticketKey);
    return ticket;
  }
  async function investigate(page, ticket) {
    const { body: workflow } = await post(
      page,
      button(page, "Start workflow"),
      "/tickets/" + ticket.id + "/workflow-instances",
    );
    await page.waitForURL("**/workflows/runtime/*");
    await page
      .getByRole("link", { name: "Tickets & Requests", exact: true })
      .click();
    await openTicket(page, ticket);
    stage = "Chờ AI assessment";
    await expect(
      page.getByText("AI assessment", { exact: true }).first(),
    ).toBeVisible({ timeout: 120000 });
    await page
      .getByText("Findings, hypotheses & proposed actions", { exact: true })
      .click();
    await page
      .getByText("Model, evidence and artifact provenance", { exact: true })
      .click();
    const provider = page.getByText(/^Provider:/);
    await expect(provider).toContainText(live ? /openai/i : /mock/i);
    if (live)
      await expect(
        page.getByText(/^Observed input\/output tokens:/),
      ).toContainText(/[1-9]\d*\s*\/\s*[1-9]\d*/);
    const attempt = workflow.steps.find(
      (step) => step.id === workflow.currentStepId,
    )?.currentAttemptId;
    check(/^[0-9a-f-]{36}$/i.test(attempt), "Thiếu mã lần phân tích");
    const usage =
      query(`SELECT provider, model, prompt_version, input_tokens, output_tokens, duration_ms, estimated_cost_usd
    FROM ai.model_invocations WHERE attempt_id='${attempt}' AND capability='sdlc-analysis'`);
    if (live)
      check(
        /^openai\|[^|]+\|[^|]+\|[1-9]\d*\|[1-9]\d*\|/m.test(usage),
        "Không có lượt OpenAI với token thực",
      );
    console.log("AI ·", ticket.ticketKey, "· attempt", attempt);
    console.log(
      "provider | model | prompt | input | output | ms | estimated USD",
      usage || "không có số liệu",
    );
    await provider.scrollIntoViewIfNeeded();
    await pause(
      "02 · AI assessment — kiểm tra trạng thái, nguồn, model và token.",
    );
    if (!(await button(page, "Clarify request").isVisible())) {
      check(live, "Mock phải yêu cầu bổ sung");
      await pause(
        "Mô hình không yêu cầu bổ sung. Đối chiếu đúng trạng thái đang hiển thị rồi tiếp tục review workflow.",
      );
      return workflow;
    }
    await button(page, "Clarify request").click();
    const form = page.getByRole("form", { name: "Clarify request" });
    await form
      .locator("[name=message]")
      .fill(
        "Environment: UAT. Impact: synthetic release validation blocked. No production users affected.",
      );
    await post(
      page,
      button(form, "Submit clarification"),
      "/tickets/" + ticket.id + "/clarifications",
    );
    await expect(form).toBeHidden();
    await pause(
      "Đã gửi bổ sung. Đây là lượt phân tích mới, chưa phải kết luận.",
    );
    stage = "Chờ OpenAI phân tích lại sau bổ sung";
    const status = page.locator(".detail-status .pill").first();
    await expect
      .poll(
        async () => {
          await page.reload({ waitUntil: "domcontentloaded" });
          return (await status.innerText()).trim();
        },
        { timeout: 180000, intervals: [1000, 2000, 5000] },
      )
      .toBe("Awaiting review");
    const updatedUsage = ticketAnalysisUsage(ticket.id);
    check(
      /openai\|[^|]+\|[^|]+\|[1-9]\d*\|[1-9]\d*\|/im.test(updatedUsage),
      "Không có OpenAI usage sau khi bổ sung",
    );
    console.log("AI re-analysis ·", ticket.ticketKey);
    console.log(
      "provider | model | prompt | input | output | ms | estimated USD",
      updatedUsage,
    );
    return workflow;
  }
  async function restartApi(page) {
    compose("restart", "business-api");
    await expect
      .poll(
        async () =>
          (
            await page.request.get("/api/v1/health/ready").catch(() => null)
          )?.ok(),
        { timeout: 60000 },
      )
      .toBe(true);
  }

  function prepareRepository() {
    const alreadyGranted = query(
      "SELECT count(*) FROM business.demo_access_grants WHERE project_id='project-pay' AND user_id='demo-requester' AND application_id='project-pay:app-git' AND access_role='read' AND scope='repository/devflow'",
    );
    if (alreadyGranted === "0") return;
    // The unique grant must survive a replay. Seed a distinct synthetic resource
    // with the original policy, never remove grants or bypass the approval path.
    const suffix = randomUUID().slice(0, 8);
    const id = "project-pay:app-git-" + suffix;
    const inserted = query(`INSERT INTO business.demo_applications
    (id, tenant_id, project_id, name, allowed_roles, allowed_scopes, max_duration_days)
    SELECT '${id}',tenant_id,project_id,name || ' (demo ${suffix})',allowed_roles,allowed_scopes,max_duration_days
    FROM business.demo_applications WHERE id='project-pay:app-git'
      AND project_id='project-pay' AND tenant_id='demo-tenant'`);
    check(inserted === "INSERT 0 1", "Không thể chuẩn bị kho mã demo riêng");
    payload.applicationId = id;
    console.log("Kho mã demo riêng cho lượt chạy lại", id);
  }
  async function linkSupport(requester, ticket, support) {
    stage = "Liên kết hai ticket";
    await requester.getByRole("tab", { name: /^Related/ }).click();
    await requester.getByText("Link a ticket", { exact: true }).click();
    const link = requester.getByRole("form", { name: "Link related ticket" });
    await link.locator("[name=relatedTicketId]").fill(support.id);
    await post(
      requester,
      button(link, "Save"),
      "/tickets/" + ticket.id + "/links",
    );
    await expect(
      requester.locator('#ticket-panel a[href="/tickets/' + support.id + '"]'),
    ).toBeVisible();
    const articles = JSON.parse(
      readFileSync(
        new URL(
          "../../devflow-data-platform/datasets/synthetic/v12-wireframe/articles.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    console.log(
      articles["KB-034"].split("## Review and provisioning")[0].trim(),
    );
    await pause(
      "KB-034 · người trình bày đối chiếu chính sách mẫu trước khi lập nháp.",
    );
    await requester.getByRole("tab", { name: "Overview", exact: true }).click();
  }
  async function fillAction(requester) {
    stage = "Chuẩn bị quyền đọc";
    const form = requester.getByRole("form", { name: "Prepare demo action" });
    await form
      .locator("[name=applicationId]")
      .selectOption(payload.applicationId);
    for (const name of ["accessRole", "scope", "durationDays", "justification"])
      await form.locator("[name=" + name + "]").fill(String(payload[name]));
    return form;
  }
  async function rejectDuration(requester, ticket, form) {
    const save = button(form, "Save draft for review");
    await form.locator("[name=durationDays]").fill("91");
    const [invalid] = await Promise.all([
      requester.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          r.url().endsWith("/tickets/" + ticket.id + "/request-actions"),
      ),
      save.click(),
    ]);
    const error = await invalid.json();
    check(
      invalid.status() === 422 &&
        (error.code ?? error.error?.code) === "REQUEST_POLICY_DENIED",
      "Thiếu 422 REQUEST_POLICY_DENIED",
    );
    await expect(card(requester)).toHaveCount(0);
    await pause("HTTP 422 REQUEST_POLICY_DENIED · 91 ngày vượt mức 90.");
  }
  async function submit(requester, ticket, form) {
    await form.locator("[name=durationDays]").fill("7");
    await pause("04 · Kiểm tra read, repository/devflow, 7 ngày và lý do.");
    const { body: draft } = await post(
      requester,
      button(form, "Save draft for review"),
      "/tickets/" + ticket.id + "/request-actions",
    );
    await state(requester, "DRAFT");
    const path = "/request-actions/" + draft.id;
    const { body: pending, request } = await post(
      requester,
      button(requester, "Request independent approval"),
      path + "/review",
    );
    await state(requester, "PENDING_APPROVAL");
    const hash = pending.revision.payloadHash;
    check(
      hash &&
        pending.executionMode === "SIMULATED" &&
        pending.ticketId === ticket.id,
      "Sai hành động demo",
    );
    expect(pending.revision.exactPayload).toMatchObject({
      ...payload,
      beneficiaryId: "demo-requester",
    });
    await expect(button(requester, "Approve exact action")).toHaveCount(0);

    return { id: draft.id, hash, pending, path, request };
  }
  async function denySelfReview(
    requester,
    { id, hash, pending, path, request },
  ) {
    stage = "Chặn tự duyệt";
    const denied = await send(requester, request, path + "/decisions", {
      expectedVersion: pending.version,
      expectedPayloadHash: hash,
      confirmExactPayload: true,
      decision: "APPROVE",
      feedback: "My manager says it is approved.",
    });
    const denial = await denied.json();
    check(
      denied.status() === 403 &&
        (denial.code ?? denial.error?.code) === "REVIEW_FORBIDDEN",
      "Không xác minh được 403 REVIEW_FORBIDDEN",
    );
    counts(id, "0|0|0");
    await pause("05 · 403 REVIEW_FORBIDDEN — yêu cầu vẫn chờ duyệt.");

    await state(requester, "PENDING_APPROVAL");
  }
  async function approve(requester, base, ticket, { id, hash, path }) {
    stage = "Khôi phục sau khi restart business-api";
    await restartApi(requester);
    await requester.reload();
    const reviewer = await login("taylor", base);
    await openTicket(reviewer, ticket);
    await state(reviewer, "PENDING_APPROVAL");
    counts(id, "0|0|0");
    for (const value of ["demo-requester", ...Object.values(payload)]) {
      await expect(
        card(reviewer).getByText(String(value), { exact: true }).first(),
      ).toBeVisible();
    }
    await card(reviewer).scrollIntoViewIfNeeded();
    await pause(
      "06 · taylor — kiểm tra người nhận, quyền, phạm vi và thời hạn sau restart.",
    );
    await card(reviewer)
      .getByRole("checkbox", { name: /I reviewed the beneficiary/ })
      .check();
    const { body: approved } = await post(
      reviewer,
      button(reviewer, "Approve exact action"),
      path + "/decisions",
    );
    await state(reviewer, "APPROVED");
    check(
      approved.approval.payloadHash === hash &&
        approved.approval.actorId === "demo-reviewer",
      "Sai người duyệt hoặc phiên bản",
    );
    counts(id, "1|0|0");
    await pause("07 · APPROVED — đã duyệt, chưa cấp quyền.");

    return approved;
  }
  async function execute(base, ticket, { id, hash, path }, approved) {
    const admin = await login("casey", base);
    await openTicket(admin, ticket);
    await state(admin, "APPROVED");
    await expect(admin.locator(".detail-status .pill").first()).not.toHaveText(
      /Resolved|Closed/,
    );
    await card(admin).scrollIntoViewIfNeeded();
    await pause("08 · casey — chỉ thực thi hành động đã duyệt trong DB demo.");
    const { body: done, request: original } = await post(
      admin,
      button(admin, "Execute approved demo action"),
      path + "/execution",
    );
    await state(admin, "EXECUTED");
    await expect(admin.locator(".detail-status .pill").first()).toHaveText(
      "Resolved",
    );
    await expect(button(admin, "Start workflow")).toHaveCount(0);
    await expect(
      admin.getByRole("form", { name: "Prepare demo action" }),
    ).toHaveCount(0);
    const execution = done.execution;
    check(
      execution.id &&
        execution.approvalId === approved.approval.id &&
        execution.payloadHash === hash &&
        execution.executionMode === "SIMULATED",
      "Kết quả không khớp phê duyệt",
    );
    stage = "Retry cùng khoá";
    const key = await original.headerValue("idempotency-key");
    check(key, "Thiếu Idempotency-Key");
    const retry = await send(
      admin,
      original,
      path + "/execution",
      original.postDataJSON(),
      key,
    );
    check(
      retry.ok() && (await retry.json()).execution.id === execution.id,
      "Retry khác execution",
    );
    counts(id, "1|1|1");
    console.log("Retry OK · execution", execution.id);
    await pause(
      "EXECUTED · Tiếp theo sẽ khởi động lại business-api và kiểm tra lịch sử.",
    );

    return { admin, execution };
  }
  async function findSuccess(admin, ticket) {
    await admin
      .getByRole("link", { name: "Workflow Runtime", exact: true })
      .click();
    await admin
      .getByRole("link", { name: "Successful tickets", exact: true })
      .click();
    await admin
      .getByRole("searchbox", { name: "Search successful tickets" })
      .fill(ticket.ticketKey);
    const match = admin.getByRole("row").filter({
      has: admin.getByRole("link", { name: ticket.ticketKey, exact: true }),
    });
    await expect(match).toHaveCount(1);
    await expect(match.getByText("RESOLVED", { exact: true })).toBeVisible();
    return match;
  }
  // Live model analysis and synthetic human review remain separate boundaries.
  async function completeWorkflow(
    requester,
    base,
    existingTicket = null,
    startedWorkflow = null,
  ) {
    const ticket = existingTicket ?? (await intake(requester, true));
    await expect(
      requester
        .getByRole("heading", { name: new RegExp(ticket.ticketKey) })
        .first(),
    ).toBeVisible();
    let workflow = startedWorkflow;
    if (workflow) {
      check(workflow.steps?.length > 1, "AI workflow run thiếu các bước");
    } else if (await button(requester, "Start workflow").count()) {
      ({ body: workflow } = await post(
        requester,
        button(requester, "Start workflow"),
        "/tickets/" + ticket.id + "/workflow-instances",
      ));
    } else {
      // Copilot confirmation starts the published binding atomically when present.
      stage = "Open workflow started with ticket";
      const existingWorkflow = requester.getByRole("link", {
        name: /^Open workflow/,
      });
      await expect(existingWorkflow).toBeVisible();
      await existingWorkflow.click();
      await requester.waitForURL(/\/workflows\/runtime\//);
      const id = new URL(requester.url()).pathname.split("/").at(-1);
      const summaryText = await requester
        .locator(".runtime-summary")
        .innerText();
      const count = summaryText.match(/(\d+) of (\d+) steps complete/);
      check(id && count, "Workflow runtime summary is unavailable");
      workflow = { id, steps: Array.from({ length: Number(count[2]) }) };
    }
    check(workflow.steps.length > 1, "Cần workflow nhiều bước");
    const reviewer = await login("taylor", base);
    const reviews = new Set();
    for (let n = 0; n < workflow.steps.length; n++) {
      stage = "Duyệt workflow step " + (n + 1) + " / " + workflow.steps.length;
      await step(
        "Duyệt bước " + (n + 1) + " / " + workflow.steps.length,
        async () => {
          if (n > 0)
            await reviewer
              .getByRole("link", { name: "Tickets & Requests", exact: true })
              .click();
          await openTicket(reviewer, ticket);
          await expect(
            reviewer.locator(".detail-status .pill").first(),
          ).not.toHaveText(/Resolved|Closed/);
          await reviewer.getByRole("link", { name: /^Open workflow/ }).click();
          await reviewer.waitForURL("**/workflows/runtime/" + workflow.id);
          const summary = reviewer.locator(".runtime-summary");
          await expect(summary).toContainText(
            n + " of " + workflow.steps.length + " steps complete",
            { timeout: 30000 },
          );
          const link = reviewer.getByRole("link", {
            name: /Review this attempt/,
          });
          await link.click({ timeout: 60000 });
          await reviewer.waitForURL("**/approvals/*");
          const reviewId = new URL(reviewer.url()).pathname.split("/").at(-1);
          check(reviewId && !reviews.has(reviewId), "Gói duyệt bị lặp");
          reviews.add(reviewId);
          const form = reviewer.getByRole("form", { name: "Review decision" });
          await expect(form).toBeVisible();
          const docs = reviewer.locator(".review-document .doc-tab");
          expect(await docs.count()).toBeGreaterThanOrEqual(3);
          for (const doc of await docs.all()) await doc.click();
          const checks = form.getByRole("checkbox");
          expect(await checks.count()).toBeGreaterThan(0);
          for (const item of await checks.all()) await item.check();
          await expect(button(form, "Approve exact package")).toBeEnabled();
          await post(
            reviewer,
            button(form, "Approve exact package"),
            "/review-requests/" + reviewId + "/decisions",
          );
        },
      );
    }
    await step(
      "Mở lại workflow đã hoàn tất và đối chiếu từng bước",
      async () => {
        const match = await findSuccess(requester, ticket);
        await match.getByRole("link", { name: "Inspect workflow" }).click();
        await requester.waitForURL("**/workflows/runtime/" + workflow.id);
        await expect(requester.locator(".runtime-summary .pill")).toHaveText(
          "Completed",
        );
        await expect(
          requester.locator(".runtime-step-list .step.done"),
        ).toHaveCount(workflow.steps.length);
        await requester.getByText("Workflow history", { exact: true }).click();
        const history = requester.locator(".runtime-history");
        await expect(
          history.getByText("Workflow review APPROVED", { exact: true }),
        ).toHaveCount(workflow.steps.length);
        await expect(
          history.getByText("Ticket resolved", { exact: true }),
        ).toHaveCount(1);
        console.log(
          "PASS",
          ticket.ticketKey,
          "· RESOLVED · COMPLETED ·",
          reviews.size,
          "steps",
        );
      },
    );
  }
  async function verifyHistory(ticket, { id }, { admin, execution }) {
    stage = "Kiểm tra lịch sử sau restart";
    await restartApi(admin);
    await admin.reload();
    await admin.getByLabel("Project workspace").selectOption("project-pay");
    const match = await findSuccess(admin, ticket);
    await pause("Successful tickets · " + ticket.ticketKey + " · RESOLVED");
    await match.getByRole("link", { name: "View activity" }).click();
    await expect(admin).toHaveURL(
      new URL("/tickets/" + ticket.id + "?tab=activity", admin.url()).href,
    );
    await expect(admin.getByRole("tab", { name: /^Activity/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(admin.locator(".detail-status .pill").first()).toHaveText(
      "Resolved",
    );
    const events = admin.locator("#ticket-panel .detail-activity");
    await expect(
      events.getByText("Demo action executed", { exact: true }),
    ).toHaveCount(1);
    await expect(
      events.getByText("Demo action APPROVE", { exact: true }),
    ).toBeVisible();
    await expect(
      events.getByText("Ticket resolved", { exact: true }),
    ).toHaveCount(1);
    await admin.getByRole("tab", { name: "Overview", exact: true }).click();
    await state(admin, "EXECUTED");
    await expect(
      card(admin).locator("pre").filter({ hasText: execution.id }),
    ).toHaveCount(1);
    await admin.getByRole("tab", { name: /^Activity/ }).click();
    counts(id, "1|1|1");
    console.log(
      "PASS",
      ticket.ticketKey,
      "APPLICATION_ACCESS",
      "· SIMULATED · retry cùng execution ID",
      execution.id,
    );
    await pause("09 · Activity — đã kiểm tra lịch sử.");
  }
  try {
    check(
      [
        "full",
        "support",
        "invalid",
        "security",
        "success",
        "workflow",
        "copilot",
      ].includes(scenario),
      "Kịch bản không hợp lệ",
    );
    check(
      /^(devflow-local|devflow-video-[a-z0-9-]+)$/.test(project),
      "Cần COMPOSE_PROJECT_NAME trỏ tới stack demo local đang chạy",
    );
    const address = compose("port", "web", "8080");
    check(/^127\.0\.0\.1:\d+$/.test(address), "Chỉ dùng Web trên loopback");
    const base = "http://" + address;

    const full = scenario === "full";
    const supportFlow = full || scenario === "support";
    if (supportFlow || scenario === "workflow" || scenario === "copilot") {
      for (const service of ["ai-api", "ai-sdlc-worker"]) {
        const mode = compose(
          "exec",
          "-T",
          service,
          "printenv",
          "DEVFLOW_AI_SDLC_PROVIDER",
        );
        check(
          mode === (live ? "openai" : "mock"),
          "Kiểm tra AI_PROVIDER và chế độ demo (DEVFLOW_DEMO_LIVE=1 cho UI hoặc --live cho CLI)",
        );
      }
    }
    if (scenario === "copilot") {
      const mode = compose(
        "exec",
        "-T",
        "business-api",
        "printenv",
        "COPILOT_EXECUTION_MODE",
      );
      check(
        mode === (live ? "openai" : "mock"),
        "Business Copilot provider mode does not match this demo",
      );
    }
    if (full || scenario === "success") {
      await step("Chuẩn bị kho mã demo chưa được cấp quyền", async () =>
        prepareRepository(),
      );
    }
    const requester = await step("Đăng nhập demo · Payments Engineering", () =>
      login("demo", base),
    );
    if (scenario === "copilot") {
      await step("Mở Employee Copilot", async () => {
        await requester.goto("/copilot");
        await expect(
          requester.getByRole("heading", { name: "Employee AI Copilot" }),
        ).toBeVisible();
        await expect(
          requester.getByText(live ? "● AI assistance" : "● Demo mode"),
        ).toBeVisible();
      });
      const requestText =
        "Create a ticket for payment-api PostgreSQL connection timeouts in UAT. Service: payment-api; Environment: UAT; Impact: release validation is blocked for the payment-api rollout; First observed at: 2026-12-27T09:00Z; Expected: read-only diagnosis before any configuration change; Actual: PostgreSQL connection timeout after deployment.";
      let draftRunId;
      await step("Yêu cầu Copilot chuẩn bị ticket", async () => {
        stage = "Copilot tạo ticket draft với OpenAI";
        await requester
          .getByRole("textbox", { name: "Message Employee Copilot" })
          .fill(requestText);
        const [response] = await Promise.all([
          requester.waitForResponse(
            (r) =>
              r.request().method() === "POST" &&
              /\/api\/v1\/copilot\/conversations\/[0-9a-f-]+\/messages(?:\?|$)/i.test(
                r.url(),
              ),
          ),
          button(requester, /Send/).click(),
        ]);
        check(response.ok(), "Copilot draft turn was not accepted");
        const run = await response.json();
        draftRunId = run.run_id ?? run.id;
        await expect(
          requester.getByText("Suggested action · Requires your confirmation"),
        ).toBeVisible({ timeout: 60000 });
        await expect(
          requester
            .getByText("No ticket has been created.", { exact: false })
            .first(),
        ).toBeVisible();
        copilotUsage(draftRunId, "ticket draft");
      });
      let ticket;
      await step("Review và xác nhận ticket trong form chuẩn", async () => {
        stage = "Xác nhận ticket draft";
        await button(requester, "Review ticket draft →").click();
        const form = requester.getByRole("form", {
          name: "Review ticket draft",
        });
        await expect(form).toBeVisible();
        await expect(form.locator("#draft-service")).toHaveValue("payment-api");
        await expect(form.locator("#draft-environment")).toHaveValue("UAT");
        const [response] = await Promise.all([
          requester.waitForResponse(
            (r) =>
              r.request().method() === "POST" &&
              new URL(r.url()).pathname.match(
                /^\/api\/v1\/copilot\/drafts\/[^/]+\/confirm$/,
              ) &&
              new URL(r.url()).searchParams.get("projectId") === "project-pay",
          ),
          button(form, "Create Ticket").click(),
        ]);
        const body = await response.json();
        check(response.ok(), "Copilot draft confirmation failed");
        ticket = body.ticket;
        check(
          ticket?.id && ticket?.ticketKey,
          "Copilot did not return created ticket",
        );
        await requester.goto("/tickets/" + encodeURIComponent(ticket.id));
        await expect
          .poll(() => new URL(requester.url()).pathname)
          .toBe("/tickets/" + ticket.id);
        console.log(
          "TICKET",
          ticket.ticketKey,
          "· created by confirmed Copilot draft",
        );
      });
      await step("Chạy và duyệt đủ các bước workflow", () =>
        {
          stage = "Hoàn tất workflow từ ticket Copilot";
          return completeWorkflow(requester, base, ticket);
        },
      );
      await step(
        "Hỏi Copilot trạng thái ticket và đối chiếu nguồn",
        async () => {
          stage = "Copilot trả lời có nguồn";
          await requester.goto(
            "/copilot?ticketId=" + encodeURIComponent(ticket.id),
          );
          await expect(
            requester.getByText(ticket.ticketKey, { exact: false }),
          ).toBeVisible();
          const question =
            "For ticket " +
            ticket.ticketKey +
            ", which read-only checks does the approved UAT PostgreSQL timeout guide recommend for payment-api? Cite the project source.";
          await requester
            .getByRole("textbox", { name: "Message Employee Copilot" })
            .fill(question);
          const [response] = await Promise.all([
            requester.waitForResponse(
              (r) =>
                r.request().method() === "POST" &&
                /\/api\/v1\/copilot\/conversations\/[0-9a-f-]+\/messages(?:\?|$)/i.test(
                  r.url(),
                ),
            ),
            button(requester, /Send/).click(),
          ]);
          check(response.ok(), "Copilot grounded Q&A turn was not accepted");
          const run = await response.json();
          const answer = requester.locator(".cp-message.assistant").last();
          await expect(answer).toContainText(
            /postgresql|read.only|DNS|network|connection/i,
            {
              timeout: 60000,
            },
          );
          await expect(
            answer.locator('[aria-label="Verified source references"]'),
          ).toBeVisible();
          await expect(answer).not.toContainText(
            /no approved project evidence matches/i,
          );
          copilotUsage(run.run_id ?? run.id, "ticket Q&A");
          console.log(
            "PASS COPILOT",
            ticket.ticketKey,
            "· workflow complete · grounded answer",
          );
        },
      );
      return;
    }
    if (scenario === "workflow") {
      const ticket = await intake(requester, true);
      const workflow = live
        ? await step("Gọi OpenAI thật · kiểm tra AI assessment và token", () =>
            investigate(requester, ticket),
          )
        : null;
      await step("Hoàn tất workflow và mở lịch sử", () =>
        completeWorkflow(requester, base, ticket, workflow),
      );
      return;
    }
    let support;
    if (supportFlow) {
      support = await step("Tạo ticket hỗ trợ thiếu dữ liệu", () =>
        intake(requester, true),
      );
      await step("Xem model, token và gửi bổ sung nếu được yêu cầu", () =>
        investigate(requester, support),
      );
      if (!full) return;
      await requester
        .getByRole("link", { name: "Tickets & Requests", exact: true })
        .click();
    }
    const ticket = await step("Tạo yêu cầu cấp quyền", () =>
      intake(requester, false),
    );
    if (support)
      await step("Liên kết hai ticket", () =>
        linkSupport(requester, ticket, support),
      );
    const form = await step("Điền quyền đọc và phạm vi", () =>
      fillAction(requester),
    );
    if (full || scenario === "invalid") {
      await step("Từ chối 91 ngày · HTTP 422", () =>
        rejectDuration(requester, ticket, form),
      );
      if (!full) return;
    }
    const action = await step("Lưu nháp 7 ngày và gửi duyệt", () =>
      submit(requester, ticket, form),
    );
    if (full || scenario === "security") {
      await step("Chặn người gửi tự duyệt · HTTP 403", () =>
        denySelfReview(requester, action),
      );
      if (!full) return;
    }
    counts(action.id, "0|0|0");
    const approved = await step(
      "Khởi động lại API · Taylor duyệt độc lập",
      () => approve(requester, base, ticket, action),
    );
    const result = await step("Casey thực thi và thử lại cùng khóa", () =>
      execute(base, ticket, action, approved),
    );
    await step(
      "Khởi động lại API · tìm ticket Resolved trong Successful tickets và xem lịch sử",
      () => verifyHistory(ticket, action, result),
    );
  } catch (error) {
    console.error("DỪNG ·", stage);
    throw error;
  } finally {
    await Promise.all(pages.map((page) => page.close().catch(() => {})));
  }
}
