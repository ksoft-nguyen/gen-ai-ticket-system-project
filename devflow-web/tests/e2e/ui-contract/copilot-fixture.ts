import type { Page } from "@playwright/test";
import type {
  Conversation,
  ChatMessage,
  Run,
  TicketDraft,
  TicketFields,
  Answer,
} from "../../../src/features/employee-copilot/api/copilot-dtos";
type MockConversation = Conversation & {
  messages: ChatMessage[];
  runs: Run[];
  _question?: string;
};
type RequestBody = {
  text: string;
  contextTicketId?: string;
  fields: TicketFields;
  version?: number;
  rating?: string;
};
import { workspaceFixture } from "./workspace-fixture";
export async function copilotFixture(
  page: Page,
  options: {
    pending?: boolean;
    fail?: boolean;
    stale?: boolean;
    injection?: boolean;
    providerConfigured?: boolean;
  } = {},
) {
  const workspaceCalls = await workspaceFixture(page),
    time = "2026-12-05T06:00:00Z";
  const conversations: Record<string, MockConversation> = {
    "pay-history": {
      id: "pay-history",
      projectId: "project-pay",
      title: "Payment API deployment investigation",
      status: "ACTIVE",
      createdAt: time,
      updatedAt: time,
      messages: [
        {
          id: "old-user",
          role: "user",
          text: "Explain the UAT timeout",
          state: "COMPLETE",
          createdAt: time,
        },
        {
          id: "old-answer",
          role: "assistant",
          text: "The cause remains unverified.",
          state: "COMPLETE",
          createdAt: time,
          answer: {
            answerMarkdown:
              "## Suggested investigation\nThe cause remains unverified. Verify the approved runbook.",
            answerKind: "evidence_guidance",
            citations: [
              {
                id: "KB-014",
                kind: "knowledge",
                sourceId: "KB-014",
                documentId: "doc-1",
                documentVersionId: "doc-version-1",
                title: "Connectivity runbook",
                sourceVersion: "3",
              },
            ],
            executionMode: "SIMULATED",
          },
        },
      ],
      runs: [],
    },
    "city-history": {
      id: "city-history",
      projectId: "project-city",
      title: "RabbitMQ retry investigation",
      status: "ACTIVE",
      createdAt: time,
      updatedAt: time,
      messages: [],
      runs: [],
    },
  };
  const drafts: Record<string, TicketDraft> = {},
    keys = new Map<string, unknown>(),
    calls: {
      path: string;
      method: string;
      body: RequestBody;
      key: string | undefined;
    }[] = [];
  let created = 0,
    sequence = 0;
  await page.route("**/api/v1/copilot/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = decodeURIComponent(url.pathname.replace("/api/v1/copilot/", "")),
      method = request.method(),
      body = (request.postDataJSON() ?? {}) as RequestBody,
      command = request.headers()["idempotency-key"],
      projectId = url.searchParams.get("projectId") || "project-pay";
    calls.push({ path, method, body, key: command });
    let value: unknown = {},
      status = 200;
    const match = path.match(/^conversations\/([^/]+)/),
      thread = match ? conversations[match[1]!] : undefined;
    const notFound = () => {
      status = 404;
      value = {
        error: {
          code: "NOT_FOUND",
          message: "Conversation or resource unavailable",
        },
      };
    };
    if (path === "conversations" && method === "GET") {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      value = {
        items: Object.values(conversations).filter(
          (c) =>
            c.projectId === projectId &&
            c.status === (url.searchParams.get("status") || "ACTIVE") &&
            c.title.toLowerCase().includes(q),
        ),
        page: { hasMore: false, nextCursor: null },
        availability: {
          enabled: true,
          providerConfigured: options.providerConfigured ?? true,
          executionMode: "SIMULATED",
        },
      };
    } else if (path === "conversations" && method === "POST") {
      if (keys.has(command!)) value = keys.get(command!);
      else {
        const id = "conversation-" + ++sequence;
        value = conversations[id] = {
          id,
          projectId,
          title: "New conversation",
          status: "ACTIVE",
          createdAt: time,
          updatedAt: time,
          messages: [],
          runs: [],
          contextTicketId: body.contextTicketId,
          ticketContext: body.contextTicketId
            ? {
                id: body.contextTicketId,
                ticketKey:
                  body.contextTicketId === "copilot-created-ticket"
                    ? "INC-3001"
                    : "INC-1041",
                title: "Payment API pods restart after UAT deployment",
                status: "OPEN",
              }
            : null,
        };
        keys.set(command!, value);
      }
    } else if (
      match &&
      (!thread || thread.status === "DELETED" || thread.projectId !== projectId)
    )
      notFound();
    else if (match && path.endsWith("/messages")) {
      if (keys.has(command!)) value = keys.get(command!);
      else {
        const messageId = "user-" + ++sequence,
          runId = "run-" + sequence;
        thread!.messages.push({
          id: messageId,
          role: "user",
          text: body.text,
          state: "COMPLETE",
          createdAt: time,
        });
        thread!.title = body.text.slice(0, 62);
        const newRun: Run = {
          id: runId,
          runId,
          conversationId: thread!.id,
          messageId,
          status: "QUEUED",
          retryable: false,
          traceId: "trace",
        };
        value = newRun;
        thread!.runs.push(newRun);
        thread!._question = body.text;
        keys.set(command!, value);
        status = 202;
      }
    } else if (match && path.endsWith("/archive")) {
      thread!.status = "ARCHIVED";
      value = { archived: true };
    } else if (match && path.endsWith("/context")) {
      thread!.ticketContext = null;
      value = thread;
    } else if (match && method === "DELETE") {
      thread!.status = "DELETED";
      thread!.messages = [];
      value = { deleted: true };
    } else if (match) {
      const run = thread!.runs.find(
        (r) => r.status === "QUEUED" || r.status === "RUNNING",
      );
      if (run && !options.pending) {
        if (options.fail) {
          run.status = "FAILED";
          run.errorCode = "MODEL_UNAVAILABLE";
          run.retryable = true;
        } else {
          run.status = "COMPLETE";
          const text = thread!._question || "",
            draftIntent = /create|prepare|draft/i.test(text),
            policyIntent = /github/i.test(text),
            ticketStatusIntent =
              Boolean(thread!.ticketContext) &&
              /status|state|progress/i.test(text),
            restricted =
              projectId === "project-city" && text.includes("INC-1041"),
            answerId = "answer-" + run.id;
          const answer: Answer = {
            answerMarkdown: restricted
              ? "Ticket not found or not authorized in this project."
              : draftIntent
                ? "## Ticket draft prepared\nNo ticket has been created. Review the fields before submission."
                : ticketStatusIntent
                  ? `## Ticket status\n${thread!.ticketContext!.ticketKey} is currently ${thread!.ticketContext!.status}. The ticket remains linked to this conversation.`
                  : options.injection
                    ? '# Unsafe source\n\n<script>window.__copilot_xss=1</script>\n\n[bad](javascript:alert%281%29)\n\n[external](https://invalid.example/)\n\n<iframe src="https://invalid.example/"></iframe>'
                    : policyIntent
                      ? "## Access policy\nThe repository owner approves read access and expiry."
                      : "## Suggested investigation\nThe cause remains unverified. Review the authorized evidence before changing configuration.",
            answerKind: restricted
              ? "not_authorized"
              : draftIntent
                ? "draft"
                : ticketStatusIntent
                  ? "ticket_status"
                  : policyIntent
                    ? "policy"
                    : "evidence_guidance",
            citations: restricted
              ? []
              : ticketStatusIntent
                ? [
                    {
                      id: "ticket-reference",
                      kind: "ticket",
                      ticketId: thread!.ticketContext!.id,
                      ticketKey: thread!.ticketContext!.ticketKey,
                      status: thread!.ticketContext!.status,
                      title: thread!.ticketContext!.title,
                    },
                  ]
                : [
                    {
                      id: policyIntent ? "KB-034" : "KB-014",
                      kind: "knowledge",
                      sourceId: policyIntent ? "KB-034" : "KB-014",
                      title: policyIntent
                        ? "GitHub access policy"
                        : "Connectivity runbook",
                      sourceVersion: "3",
                    },
                  ],
            executionMode: "SIMULATED",
          };
          if (draftIntent) {
            const draftId = "draft-" + run.id;
            answer.ticketDraftId = draftId;
            answer.requiresHumanConfirmation = true;
            drafts[draftId] = {
              id: draftId,
              projectId,
              version: 1,
              state: "PENDING_USER_CONFIRMATION",
              payload: {
                type: "SOFTWARE_SUPPORT",
                title: "Payment API UAT deployment failure",
                description:
                  "Jenkins deployment failed on payment-api in UAT. Please investigate the observed failure.",
                service: "payment-api",
                environment: "UAT",
                impact: "QA regression is blocked",
              },
              expiresAt: "2099-12-06T12:00:00Z",
            };
          }
          thread!.messages.push({
            id: answerId,
            role: "assistant",
            text: answer.answerMarkdown,
            state: "COMPLETE",
            createdAt: time,
            answer,
          });
          run.answerMessageId = answerId;
        }
      }
      value = thread;
    } else if (path.startsWith("runs/")) {
      const run = Object.values(conversations)
        .flatMap((c) => c.runs)
        .find((r) => r.id === path.split("/")[1]);
      if (!run) notFound();
      else if (path.endsWith("/cancel")) {
        run.status = "CANCELLED";
        value = { cancelled: true };
      } else if (path.endsWith("/retry")) {
        options.fail = false;
        run.status = "QUEUED";
        value = run;
      } else value = run;
    } else if (path.endsWith("/feedback")) {
      value = { saved: true };
    } else if (path.includes("/citations/")) {
      const answerId = path.split("/")[1],
        citationThread = Object.values(conversations).find((conversation) =>
          conversation.messages?.some((message) => message.id === answerId),
        );
      if (path.endsWith("/ticket-reference") && citationThread?.ticketContext)
        value = {
          id: "ticket-reference",
          kind: "ticket",
          ticketId: citationThread.ticketContext.id,
          ticketKey: citationThread.ticketContext.ticketKey,
          title: citationThread.ticketContext.title,
          status: citationThread.ticketContext.status,
        };
      else if (options.stale) {
        status = 404;
        value = {
          error: { code: "SOURCE_UNAVAILABLE", message: "Source unavailable" },
        };
      } else
        value = {
          id: "KB-014",
          kind: "knowledge",
          sourceId: "KB-014",
          title: "Connectivity runbook",
          sourceVersion: "3",
          excerpt:
            "# Connectivity runbook\nVerify DNS and private networking without exposing credentials.",
        };
    } else if (path.startsWith("drafts/")) {
      const draft = drafts[path.split("/")[1]!];
      if (!draft || draft.projectId !== projectId) notFound();
      else if (path.endsWith("/confirm")) {
        if (draft.state !== "CONFIRMED") {
          created++;
          draft.state = "CONFIRMED";
          draft.confirmedTicketId = "copilot-created-ticket";
        }
        value = {
          ticket: {
            id: draft.confirmedTicketId,
            ticketKey: "INC-3001",
            title: body.fields.title,
            status: "OPEN",
          },
        };
      } else value = draft;
    } else notFound();
    await route.fulfill({ status, json: value });
  });
  const navigationToggle = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (await navigationToggle.isVisible()) await navigationToggle.click();
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Employee Copilot", exact: true })
    .click();
  return {
    calls,
    workspaceCalls,
    conversations,
    drafts,
    createdCount: () => created,
    options,
  };
}
