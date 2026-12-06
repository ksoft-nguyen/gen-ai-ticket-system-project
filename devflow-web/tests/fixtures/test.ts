import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type TestInfo,
  type TestDetails,
} from "@playwright/test";
import matrix from "../e2e/matrix.generated.json" with { type: "json" };
import {
  loadEnvironment,
  object,
  rows,
  text,
  type Environment,
  type Role,
  type Json,
} from "./environment";
import { WorkspaceApi } from "../clients/workspace-api";
import { ControlApi } from "../clients/control-api";
import { WorkspacePage } from "../pages/workspace";

export interface Run {
  ticket: Json;
  instance: Json;
  step: Json;
  attempt: Json;
  review: Json;
}
export class TestSystem {
  readonly namespace: string;
  readonly control: ControlApi;
  readonly resources: { kind: string; id: string }[] = [];
  private apis = new Map<Role, WorkspaceApi>();
  private apps = new Map<Role, WorkspacePage>();
  private contexts: BrowserContext[] = [];
  constructor(
    readonly env: Environment,
    readonly browser: Browser,
    readonly info: TestInfo,
  ) {
    this.namespace =
      env.runId +
      "." +
      info.project.name +
      ".w" +
      info.parallelIndex +
      "." +
      (info.title.match(/\[([^\]]+)\]/)?.[1] ?? "case") +
      "." +
      randomUUID().slice(0, 8);
    this.control = new ControlApi(
      env,
      info.title.match(/\[([^\]]+)\]/)?.[1] ?? info.title,
      this.namespace,
    );
  }
  async api(role: Role = "requester") {
    if (!this.apis.has(role)) {
      const actor = this.env.actorPool[role];
      if (!actor) throw Error("Missing independent actor for role " + role);
      this.apis.set(
        role,
        await WorkspaceApi.create(this.env, actor, this.namespace),
      );
    }
    return this.apis.get(role)!;
  }
  async app(role: Role = "requester") {
    if (!this.apps.has(role)) {
      const api = await this.api(role);
      const context = await this.browser.newContext({
        baseURL: this.env.baseURL,
        serviceWorkers: "block",
        acceptDownloads: true,
        locale: process.env.E2E_LOCALE ?? "en-US",
      });
      this.contexts.push(context);
      const project = role.startsWith("city")
        ? this.env.fixture.cityProject
        : this.env.fixture.payProject;
      const app = new WorkspacePage(
        await context.newPage(),
        api.actor,
        project,
      );
      await app.login();
      this.apps.set(role, app);
    }
    return this.apps.get(role)!;
  }
  async create(
    type = "SOFTWARE_SUPPORT",
    override: Json = {},
    role: Role = "requester",
  ) {
    const api = await this.api(role);
    const ticket = await api.get("createTicket", {
      params: { projectId: this.env.fixture.payProject },
      body: {
        type,
        title: this.namespace + " UAT investigation",
        description:
          "Synthetic UAT payment API reports a PostgreSQL connection timeout after deployment. Inspect authorized evidence before proposing a change.",
        service: "payment-api",
        component: "payment-api",
        environment: "UAT",
        impact: "Synthetic QA release verification blocked",
        expected: "Readiness succeeds",
        actual: "PostgreSQL connection timeout",
        ...override,
      },
    });
    this.track("ticket", ticket.id);
    return ticket;
  }
  track(kind: string, value: unknown) {
    this.resources.push({ kind, id: text(value) });
  }
  async start(ticket: Json, ui = false): Promise<Json> {
    const ticketId = text(ticket.id);
    let instance: Json;
    if (ui) {
      const app = await this.app();
      await app.openTicket(ticketId);
      await app.page
        .getByRole("button", { name: "Start workflow", exact: true })
        .click();
      await expect(app.page).toHaveURL(/\/workflows\/runtime\//);
      const instanceId = decodeURIComponent(
        new URL(app.page.url()).pathname.split("/").at(-1)!,
      );
      instance = await (
        await this.api()
      ).get("instance", { params: { instanceId } });
    } else
      instance = await (
        await this.api()
      ).get("start", { params: { ticketId } });
    this.track("instance", instance.id);
    return instance;
  }
  async ready(ticket?: Json, previousId = "", stepId = ""): Promise<Run> {
    ticket ??= await this.create();
    const detail = await (
      await this.api()
    ).get("ticketDetail", {
      params: {
        projectId: this.env.fixture.payProject,
        ticketId: text(ticket.id),
      },
    });
    const initial = detail.workflow
      ? object(detail.workflow)
      : await this.start(ticket);
    const api = await this.api();
    let instance = initial,
      step: Json = {},
      attempt: Json = {};
    await expect
      .poll(
        async () => {
          instance = await api.get("instance", {
            params: { instanceId: text(initial.id) },
          });
          step =
            rows(instance.steps).find(
              (s) => s.id === (stepId || instance.currentStepId),
            ) ?? {};
          const attempts = rows(step.attempts ?? []);
          attempt =
            attempts
              .sort((a, b) => Number(a.number) - Number(b.number))
              .at(-1) ?? {};
          if (
            ["FAILED", "CANCELLED", "ESCALATED_TO_HUMAN"].includes(
              String(attempt.state),
            )
          )
            return "TERMINAL_" + String(attempt.state);
          return attempt.id !== previousId ? attempt.state : "SAME_ATTEMPT";
        },
        {
          message: "Await a persisted AI attempt and genuine human review gate",
          timeout: 120000,
          intervals: [300, 700, 1500, 2500],
        },
      )
      .toBe("WAITING_REVIEW");
    attempt = await api.get("attempt", {
      params: { attemptId: text(attempt.id) },
    });
    expect(
      object(attempt.result).executionMode,
      "Worker execution mode must match the pinned test lane",
    ).toBe(this.env.aiMode === "deterministic-stub" ? "SIMULATED" : "LIVE");
    const review = await (
      await this.api("reviewer")
    ).get("review", { params: { reviewId: text(object(attempt.review).id) } });
    return { ticket, instance, step, attempt, review };
  }
  decision(review: Json, decision = "APPROVE", feedback = ""): Json {
    return {
      decision,
      feedback,
      expectedRequestVersion: review.version,
      expectedTargetHash: review.targetHash,
      checklistVersionId: review.checklistVersionId,
      checklistResults: Object.fromEntries(
        (object(review.checklist).criteria as string[]).map((c) => [c, true]),
      ),
      ...(decision === "REQUEST_REWORK"
        ? {
            reasonCodes: ["INSUFFICIENT_EVIDENCE"],
            requiredChanges: ["Add a read-only DNS verification step"],
          }
        : {}),
    };
  }
  async audit(subjectId: string) {
    return (await this.api("admin")).list("audit", {
      params: { projectId: this.env.fixture.payProject },
      query: { subjectId, limit: 100 },
    });
  }
  async close() {
    // Only IDs/provenance are written. Native resources are retained for owner-controlled,
    // namespace-scoped cleanup because the product has no ticket DELETE/reset API.
    mkdirSync(this.info.outputDir, { recursive: true, mode: 0o700 });
    writeFileSync(
      this.info.outputPath("created-resources.json"),
      JSON.stringify(
        {
          namespace: this.namespace,
          tenantId: this.env.tenantId,
          dataset: this.env.dataset,
          resources: this.resources,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    try {
      await this.control.dispose();
    } finally {
      await Promise.all(this.contexts.map((c) => c.close()));
      await Promise.all([...this.apis.values()].map((a) => a.dispose()));
    }
  }
}
export const test = base.extend<{ system: TestSystem }>({
  system: async ({ browser }, provide, info) => {
    const system = new TestSystem(
      loadEnvironment(info.parallelIndex),
      browser,
      info,
    );
    try {
      await provide(system);
    } finally {
      await system.close();
    }
  },
});
export interface CaseOptions {
  requires?: string[];
  smoke?: boolean;
}
export function caseTest(
  id: string,
  options: CaseOptions,
  body: (fixtures: { system: TestSystem }) => Promise<void>,
): [string, TestDetails, (fixtures: { system: TestSystem }) => Promise<void>] {
  const entry = matrix.cases.find((c) => c.id === id);
  if (!entry) throw Error("Unknown canonical E2E test ID: " + id);
  const tag = [
    "@" + entry.release.toLowerCase(),
    process.env.E2E_AI_MODE === "real-model" ? "@real-model" : "@ai-stub",
    entry.release === "P1" ? "@staging" : "@integration",
    ...(id.startsWith("SEC-") || id.startsWith("AUTH-") ? ["@security"] : []),
    ...(id.startsWith("REC-") ? ["@recovery"] : []),
    ...(options.smoke ? ["@smoke"] : []),
  ];
  return [
    `[${id}] ${entry.title}`,
    {
      tag,
      annotation: [
        { type: "matrix", description: entry.expected },
        ...(options.requires ?? []).map((c) => ({
          type: "requires",
          description: c,
        })),
      ],
    },
    async ({ system }: { system: TestSystem }) => {
      const missing = (options.requires ?? []).filter(
        (c) => !system.env.capabilities.includes(c),
      );
      test.skip(
        missing.length > 0,
        "BLOCKED prerequisite: " + missing.join(", "),
      );
      if (entry.release === "P1")
        test.skip(
          process.env.E2E_ENABLE_JIRA_SANDBOX !== "true" ||
            system.env.mode !== "staging",
          "P1 requires explicit isolated Jira sandbox opt-in and staging",
        );
      if (id.startsWith("REC-"))
        test.skip(
          system.env.mode !== "fault-injection",
          "Recovery scenarios require an explicitly isolated fault-injection lane",
        );
      await test.step(entry.actions, () => body({ system }));
    },
  ];
}
export { expect } from "@playwright/test";
