import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
export async function workspaceFixture(
  page: Page,
  role = "USER",
  overrides: {
    ticket?: Record<string, unknown>;
    template?: Record<string, unknown>;
    review?: Record<string, unknown>;
  } = {},
) {
  const calls: {
    path: string;
    method: string;
    body: Record<string, unknown>;
    headers: Record<string, string>;
  }[] = [];
  const projects = [
    {
      id: "project-pay",
      name: "Payments Engineering",
      key: "PAY",
      role,
      version: 1,
      settings: {},
    },
    {
      id: "project-city",
      name: "CityOS SDLC",
      key: "CITY",
      role: "USER",
      version: 1,
      settings: {},
    },
  ];
  const ticket = {
    id: "ticket-1",
    ticketKey: "INC-1041",
    title: "Payment API pods restart after UAT deployment",
    description:
      "Application startup logs show a PostgreSQL connection timeout.",
    type: "SOFTWARE_SUPPORT",
    status: "OPEN",
    version: 1,
    requesterId: "demo-requester",
    projectId: "project-pay",
    component: "payment-api",
    environment: "UAT",
    reproduction: ["Check readiness"],
    acceptance: ["Confirm diagnosis"],
    evidence: [
      {
        id: "evidence-1",
        title: "Sanitized startup log",
        scanState: "VERIFIED",
        excerpt: "Connection timeout",
      },
    ],
    capabilities: { canStartWorkflow: true, canEditDraft: true },
    workflow: null,
  };
  const definition = {
    nodes: [
      { id: "start", name: "Start", kind: "start", config: {} },
      {
        id: "triage",
        name: "Investigate incident",
        kind: "ai",
        config: { operation: "investigate" },
      },
      { id: "end", name: "End", kind: "end", config: {} },
    ],
    edges: [
      { from: "start", to: "triage" },
      { from: "triage", to: "end" },
    ],
  };
  const template: Record<string, unknown> = {
    id: "template-1",
    templateId: "workflow-1",
    projectId: "project-pay",
    name: "CI/CD Investigation",
    version: "1.0",
    revision: 1,
    status: "DRAFT",
    definition,
    capabilities: { canEditDraft: true },
  };
  const review = {
    id: "review-1",
    version: 4,
    status: "PENDING",
    requesterId: "demo-requester",
    attemptId: "attempt-1",
    targetHash: "sha256:exact-target",
    checklistVersionId: "quality-v2",
    checklist: {
      criteria: [
        "answers_request",
        "evidence_verified",
        "uncertainty_clear",
        "action_safe",
      ],
    },
    targetSnapshot: {
      executionMode: "SIMULATED",
      documents: {
        input: "# Input evidence\n\nObserved timeout.",
        output: "# Investigation draft\n\nThe cause remains unverified.",
        review: "# Review package\n\nCheck the missing connectivity test.",
      },
    },
    capabilities: { canReview: true },
  };
  Object.assign(ticket, overrides.ticket);
  Object.assign(template, overrides.template);
  Object.assign(review, overrides.review);
  let bpmnXml = readFileSync(
    new URL("./reviewed-workflow.bpmn", import.meta.url),
    "utf8",
  );
  const envelope = (items: unknown[]) => ({
    items,
    page: { hasMore: false, nextCursor: null },
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = decodeURIComponent(
        new URL(request.url()).pathname.replace("/api/v1", ""),
      ),
      method = request.method(),
      body = request.postDataJSON() as Record<string, unknown> | null;
    calls.push({ path, method, body: body ?? {}, headers: request.headers() });
    let value: unknown = envelope([]),
      status = 200;
    if (path === "/auth/demo-accounts")
      value = {
        accounts: [
          {
            id: "demo-admin",
            username: "casey",
            email: "casey@devflow.test",
            displayName: "Alex Morgan",
            role: "USER",
          },
        ],
        demoCredentials: {
          identifier: "casey@devflow.test",
          password: "DevFlowDemo!2026",
        },
      };
    else if (path === "/auth/login")
      value = { accessToken: "synthetic-admin-token" };
    else if (path === "/me")
      value = {
        userId: "demo-admin",
        tenantId: "demo-tenant",
        displayName: "Alex Morgan",
        projects,
      };
    else if (path === "/projects") value = envelope(projects);
    else if (path.endsWith("/dashboard"))
      value = {
        totalTickets: 25,
        activeTickets: 25,
        awaitingReview: 1,
        publishedSources: 8,
        recentTickets: [ticket],
        reviewQueue: [review],
      };
    else if (path === "/projects/project-pay/tickets" && method === "POST") {
      value = {
        ...ticket,
        ...body,
        id: "created-ticket",
        ticketKey: "PAY-3001",
      };
    } else if (
      /^\/tickets\/[^/]+\/workflow-instances$/.test(path) &&
      method === "POST"
    )
      value = { id: "copilot-instance" };
    else if (path === "/workflow-instances/copilot-instance")
      value = {
        id: "copilot-instance",
        ticketId: "copilot-created-ticket",
        ticketKey: "INC-3001",
        ticketTitle: "Payment API UAT deployment failure",
        templateLabel: "Payment API incident workflow · v1",
        currentStepId: "copilot-step-triage",
        status: "RUNNING",
        steps: [
          {
            id: "copilot-step-triage",
            state: "READY",
            node: { name: "Review payment API evidence", kind: "ai" },
            attempts: [],
          },
          {
            id: "copilot-step-approval",
            state: "PENDING",
            node: { name: "Reviewer decision", kind: "review" },
            attempts: [],
          },
        ],
      };
    else if (path.endsWith("/tickets") && method === "GET")
      value = envelope(path.includes("project-city") ? [] : [ticket]);
    else if (path.includes("/projects/") && path.includes("/tickets/")) {
      const id = path.split("/").at(-1);
      value = {
        ...ticket,
        id,
        ...(id === "copilot-created-ticket"
          ? {
              ticketKey: "INC-3001",
              title: "Payment API UAT deployment failure",
              status: "OPEN",
              workflow: null,
            }
          : {}),
      };
    } else if (path.endsWith("/teams"))
      value = envelope([
        {
          id: "team-1",
          name: "Platform Engineering",
          members: [{ userId: "demo-support" }],
        },
      ]);
    else if (path === "/workflow-templates") value = envelope([template]);
    else if (path === "/template-versions/template-1") value = template;
    else if (path === "/template-versions/template-1/bpmn" && method === "GET")
      value = {
        xml: bpmnXml,
        revision: template.revision,
        status: template.status,
        profile: "devflow-reviewed-v1",
        capabilities: template.capabilities,
      };
    else if (
      path === "/template-versions/template-1/bpmn" &&
      method === "PUT"
    ) {
      if (template.status !== "DRAFT") {
        status = 409;
        value = {
          error: {
            code: "IMMUTABLE_DEFINITION",
            message: "Clone before editing",
          },
        };
      } else if (request.headers()["if-match"] !== String(template.revision)) {
        status = 412;
        value = {
          error: {
            code: "PRECONDITION_FAILED",
            message: "Resource has changed",
          },
        };
      } else {
        bpmnXml = String(body?.xml ?? "");
        template.revision = Number(template.revision) + 1;
        template.definition = { ...definition, bpmnXml };
        value = template;
      }
    } else if (path === "/template-versions/template-1/bpmn/validation")
      value = {
        valid: true,
        errors: [],
        issues: [],
        nodeCount: 3,
        edgeCount: 2,
        profile: "devflow-reviewed-v1",
      };
    else if (path === "/template-versions/template-1/validation")
      value = { valid: true, errors: [] };
    else if (path === "/template-versions/template-1/definition") {
      value = { ...template, revision: 2, definition: body };
    } else if (path === "/workflow-templates/workflow-1/versions")
      value = envelope([template]);
    else if (path.endsWith("/review-requests") && method === "GET")
      value = envelope([review]);
    else if (path === "/review-requests/review-1") value = review;
    else if (path === "/review-requests/review-1/decisions") {
      review.status = "APPROVED";
      review.capabilities.canReview = false;
      value = { id: "decision-1" };
    } else if (path.endsWith("/knowledge/search"))
      value = {
        mode: "Keyword",
        items: [
          {
            id: "chunk-1",
            documentId: "doc-1",
            documentVersionId: "doc-version-1",
            sourceId: "source-1",
            classification: "INTERNAL",
            score: 3,
          },
        ],
      };
    else if (path === "/sources/source-1")
      value = {
        id: "source-1",
        name: "Payments Runbooks",
        versions: [
          { id: "source-version-1", status: "PUBLISHED", sourceVersion: "2" },
        ],
      };
    else if (path === "/knowledge/documents/doc-1/versions/doc-version-1")
      value = {
        document: { title: "Diagnose application connectivity" },
        version: { id: "doc-version-1", contentHash: "sha256:pinned-document" },
        chunks: [
          {
            id: "chunk-1",
            chunkText:
              "# Connectivity runbook\n\nVerify DNS and private networking without exposing credentials.",
          },
        ],
      };
    else if (
      path.endsWith("/knowledge/answers") ||
      path.endsWith("/knowledge/graph-context")
    ) {
      status = 503;
      value = {
        error: {
          code: "CAPABILITY_UNAVAILABLE",
          message: "The requested provider is not configured",
        },
      };
    } else if (path.endsWith("/sources"))
      value = envelope([
        {
          id: "source-1",
          name: "Payments Runbooks",
          type: "Documentation",
          status: "APPROVED",
          classification: "INTERNAL",
        },
      ]);
    else if (path.endsWith("/memberships"))
      value = envelope([
        {
          id: "demo-support",
          userId: "demo-support",
          role: "USER",
          status: "ACTIVE",
          version: 7,
        },
      ]);
    else if (path.endsWith("/connectors"))
      value = envelope([
        {
          id: "connector-1",
          provider: "JIRA",
          mode: "SIMULATED",
          status: "SIMULATED",
        },
      ]);
    else if (path.includes("/memberships/") && method === "PUT") value = body;
    else if (path.includes("/tickets/") && method === "PATCH")
      value = { ...ticket, ...body, version: 2 };
    else if (path.endsWith("/activity"))
      value = envelope([
        {
          id: "activity-1",
          eventType: "Synthetic intake imported",
          actorId: "demo-support",
        },
      ]);
    else if (path === "/tickets/ticket-1/evidence/evidence-1")
      value = ticket.evidence[0];
    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(value),
    });
  });
  await page.goto("/login");
  await page
    .getByRole("button", { name: "Sign in to workspace", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Engineering Service Desk",
      exact: true,
    }),
  ).toBeVisible();
  return calls;
}
