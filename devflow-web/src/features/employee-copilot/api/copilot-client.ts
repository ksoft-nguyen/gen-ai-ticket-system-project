import { api } from "../../../shared/api/api-client";
import {
  operations,
  type Operation,
} from "../../../shared/api/generated/workspace-operations";
import type {
  Conversation,
  ConversationPage,
  Run,
  Citation,
  TicketDraft,
  TicketFields,
  TicketContext,
} from "./copilot-dtos";

type Params = Record<string, string>;
function path(
  operation: Operation,
  params: Params,
  projectId: string,
  query: Params = {},
) {
  const endpoint = operations[operation].path.replace(
    /:([A-Za-z]+)/g,
    (_, name: string) => encodeURIComponent(params[name] ?? ""),
  );
  const search = new URLSearchParams({ projectId, ...query });
  return endpoint + "?" + search.toString();
}
function call<T>(
  operation: Operation,
  projectId: string,
  params: Params = {},
  options: {
    body?: unknown;
    key?: string;
    version?: number;
    signal?: AbortSignal;
    query?: Params;
  } = {},
) {
  const method = operations[operation].method;
  return api<T>(path(operation, params, projectId, options.query), {
    method,
    signal: options.signal,
    headers: {
      ...(method !== "GET"
        ? { "Idempotency-Key": options.key ?? crypto.randomUUID() }
        : {}),
      ...(options.version ? { "If-Match": String(options.version) } : {}),
    },
    ...(options.body !== undefined
      ? { body: JSON.stringify(options.body) }
      : {}),
  });
}
export const copilot = {
  conversations: (
    projectId: string,
    q: string,
    status: string,
    cursor: string,
    signal: AbortSignal,
  ) =>
    call<ConversationPage>(
      "cpConversations",
      projectId,
      {},
      { query: { q, status, cursor, limit: "30" }, signal },
    ),
  conversation: (projectId: string, id: string, signal: AbortSignal) =>
    call<Conversation>(
      "cpConversation",
      projectId,
      { conversationId: id },
      { signal },
    ),
  create: (projectId: string, key: string, ticketId?: string) =>
    call<Conversation>(
      "cpCreate",
      projectId,
      {},
      {
        body: { projectId, ...(ticketId ? { contextTicketId: ticketId } : {}) },
        key,
      },
    ),
  send: (projectId: string, id: string, text: string, key: string) =>
    call<Run>(
      "cpSend",
      projectId,
      { conversationId: id },
      { body: { text }, key },
    ),
  run: (projectId: string, runId: string, signal: AbortSignal) =>
    call<Run>("cpRun", projectId, { runId }, { signal }),
  retry: (projectId: string, runId: string) =>
    call<Run>("cpRetry", projectId, { runId }, { body: {} }),
  cancel: (projectId: string, runId: string) =>
    call<{ cancelled: boolean }>(
      "cpCancel",
      projectId,
      { runId },
      { body: {} },
    ),
  context: (projectId: string, id: string, ticketId: string | null) =>
    call<Conversation>(
      "cpContext",
      projectId,
      { conversationId: id },
      { body: { ticketId } },
    ),
  archive: (projectId: string, id: string) =>
    call<{ archived: boolean }>(
      "cpArchive",
      projectId,
      { conversationId: id },
      { body: {} },
    ),
  remove: (projectId: string, id: string) =>
    call<{ deleted: boolean }>("cpDelete", projectId, { conversationId: id }),
  feedback: (
    projectId: string,
    answerId: string,
    rating: "helpful" | "needs-improvement",
  ) =>
    call<{ saved: boolean }>(
      "cpFeedback",
      projectId,
      { answerId },
      { body: { rating } },
    ),
  citation: (projectId: string, answerId: string, citationId: string) =>
    call<Citation>("cpCitation", projectId, { answerId, citationId }),
  draft: (projectId: string, draftId: string, signal: AbortSignal) =>
    call<TicketDraft>("cpDraft", projectId, { draftId }, { signal }),
  confirm: (
    projectId: string,
    draft: TicketDraft,
    fields: TicketFields,
    key: string,
  ) =>
    call<{ ticket: TicketContext }>(
      "cpConfirm",
      projectId,
      { draftId: draft.id },
      { body: { version: draft.version, fields }, version: draft.version, key },
    ),
};
