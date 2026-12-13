import { useEffect, useRef, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../../../shared/api/api-client";
import { useLiveWorkspace, Modal, PageTitle } from "../../workspace";
import { copilot } from "../api/copilot-client";
import type { TicketContext } from "../api/copilot-dtos";
import {
  useCopilotConversations,
  useCopilotConversation,
} from "../hooks/useCopilotConversations";
import { useCopilotTurn } from "../hooks/useCopilotTurn";
import { ConversationSidebar } from "../components/ConversationSidebar";
import { CopilotWelcome } from "../components/CopilotWelcome";
import { ChatComposer } from "../components/ChatComposer";
import { MessageList } from "../components/MessageList";
import { TicketContextRail } from "../components/TicketContextRail";
import "../copilot.css";

export function EmployeeCopilotPage() {
  const { projectId } = useLiveWorkspace(),
    { id } = useParams();
  return <CopilotWorkspace key={`${projectId}:${id || "new"}`} id={id} />;
}
function CopilotWorkspace({ id }: { id?: string }) {
  const { projectId, project, me, locale } = useLiveWorkspace(),
    userId = String(me.userId),
    navigate = useNavigate(),
    client = useQueryClient(),
    [params] = useSearchParams(),
    ticketId = params.get("ticketId") || undefined;
  const [search, setSearch] = useState(""),
    [archived, setArchived] = useState(false),
    [manage, setManage] = useState(false),
    [deleting, setDeleting] = useState(false);
  const mounted = useRef(true),
    newKey = useRef(crypto.randomUUID());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const threads = useCopilotConversations(
      projectId,
      userId,
      search,
      archived ? "ARCHIVED" : "ACTIVE",
    ),
    thread = useCopilotConversation(projectId, userId, id);
  const availability = threads.data?.pages[0]?.availability;
  const active = thread.data,
    runs = active?.runs ?? [],
    run =
      runs.find((r) => ["QUEUED", "RUNNING"].includes(r.status)) ||
      runs.filter((r) => ["FAILED", "CANCELLED"].includes(r.status)).at(-1);
  const messages = active?.messages ?? [],
    lastMessage = messages.at(-1),
    failedRun =
      run?.status === "FAILED" && run.messageId === lastMessage?.id
        ? run
        : undefined;
  const linkedTicket = useQuery({
    queryKey: ["copilot", projectId, userId, "context", ticketId],
    queryFn: ({ signal }) =>
      api<TicketContext>(
        `/projects/${encodeURIComponent(projectId)}/tickets/${encodeURIComponent(ticketId!)}`,
        { signal },
      ),
    enabled: !id && !!ticketId,
    retry: false,
  });
  const newChat = useMutation({
    mutationFn: () => copilot.create(projectId, newKey.current, ticketId),
    onSuccess: async (c) => {
      if (mounted.current) {
        await client.invalidateQueries({ queryKey: ["copilot", projectId] });
        navigate(`/copilot/${encodeURIComponent(c.id)}`);
      }
    },
  });
  const turn = useCopilotTurn(projectId, id, ticketId, (created) => {
    if (!id)
      navigate(`/copilot/${encodeURIComponent(created)}`, { replace: true });
  });
  const action = useMutation({
    mutationFn: async (
      kind: "archive" | "delete" | "detach" | "retry" | "cancel",
    ) => {
      if (kind === "archive") return copilot.archive(projectId, id!);
      if (kind === "delete") return copilot.remove(projectId, id!);
      if (kind === "detach") return copilot.context(projectId, id!, null);
      if (kind === "retry") return copilot.retry(projectId, failedRun!.id);
      return copilot.cancel(projectId, run!.id);
    },
    onSuccess: async (_, kind) => {
      if (!mounted.current) return;
      await client.invalidateQueries({ queryKey: ["copilot", projectId] });
      if (kind === "archive" || kind === "delete") navigate("/copilot");
    },
  });
  const processing = !!run && ["QUEUED", "RUNNING"].includes(run.status),
    isArchived = active?.status === "ARCHIVED",
    unavailable = !!id && (thread.isPending || !!thread.error),
    disabled = unavailable || isArchived || availability?.enabled === false;
  const latestAnswer = messages
    .slice()
    .reverse()
    .find((message) => message.role === "assistant");
  const references = (latestAnswer?.answer?.citations ?? [])
    .map((citation) => ({
      answerId: latestAnswer!.id,
      citation,
    }))
    .filter(
      (ref, index, all) =>
        all.findIndex((r) => r.citation.id === ref.citation.id) === index,
    );
  function startNew() {
    newChat.mutate();
  }
  const error = turn.error || newChat.error || action.error;
  return (
    <>
      <PageTitle title="Employee AI Copilot">
        <Link className="btn" to="/knowledge">
          Browse Knowledge Base
        </Link>
      </PageTitle>
      <section
        className="copilot-shell"
        aria-label="Employee Copilot workspace"
      >
        <ConversationSidebar
          threads={threads.data?.pages.flatMap((p) => p.items) ?? []}
          activeId={id}
          search={search}
          onSearch={setSearch}
          onNew={startNew}
          pending={newChat.isPending}
          archived={archived}
          onArchived={() => setArchived(!archived)}
          hasMore={threads.hasNextPage}
          onMore={() => void threads.fetchNextPage()}
          loading={threads.isPending}
          error={threads.error?.message}
          locale={locale}
        />
        <section className="cp-chat" aria-label="Employee chat">
          <div className="cp-chat-top">
            <div className="row">
              <span className="cp-agent-icon" aria-hidden="true">
                ✦
              </span>
              <div>
                <strong style={{ fontSize: 13 }}>
                  DevFlow Employee Copilot
                </strong>
                <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                  {String(project.name)} · Knowledge & ticket assistance
                </div>
              </div>
            </div>
            <div className="actions">
              <span
                className={`pill ${availability?.providerConfigured ? "green" : "amber"}`}
                title={
                  availability?.executionMode === "SIMULATED"
                    ? "Demo responses quote published project sources. Open-ended model reasoning requires a live provider."
                    : undefined
                }
              >
                {!availability
                  ? "Checking availability…"
                  : !availability.providerConfigured
                    ? "AI unavailable"
                    : availability.executionMode === "SIMULATED"
                      ? "● Demo mode"
                      : availability.executionMode === "LIVE"
                        ? "● AI assistance"
                        : "AI unavailable"}
              </span>
              <button
                className="btn tiny"
                onClick={startNew}
                disabled={newChat.isPending}
              >
                + New chat
              </button>
              {id && active && (
                <button
                  className="cp-tool-btn"
                  aria-label="Conversation actions"
                  onClick={() => setManage(true)}
                >
                  •••
                </button>
              )}
            </div>
          </div>
          {thread.error ? (
            <div className="cp-error-panel" role="alert">
              Conversation unavailable in this project. Start a new conversation
              or select one from the history.
              <button className="btn tiny" onClick={() => navigate("/copilot")}>
                New conversation
              </button>
            </div>
          ) : id && thread.isPending ? (
            <div className="cp-error-panel" role="status">
              Loading conversation…
            </div>
          ) : (
            <MessageList
              projectId={projectId}
              userId={userId}
              locale={locale}
              messages={messages}
              run={run}
              archived={isArchived}
              welcome={
                <CopilotWelcome
                  projectKey={String(project.key)}
                  onPrompt={(text) => {
                    void turn.submit(text).catch(() => {});
                  }}
                  disabled={disabled || processing || turn.isPending}
                />
              }
            />
          )}
          {isArchived && (
            <p className="cp-status-note" role="status">
              This conversation is archived. Start a new chat to continue.
            </p>
          )}
          {failedRun && (
            <div className="cp-status-note cp-error-panel" role="alert">
              <strong>
                {failedRun.errorCode === "RATE_LIMITED"
                  ? "Too many requests. Please wait before retrying."
                  : failedRun.errorCode === "SOURCE_UNAVAILABLE"
                    ? "Evidence access changed. Ask a new question for fresh sources."
                    : "The Copilot couldn’t finish this answer. Your question has been saved."}
              </strong>
              {failedRun.retryable && (
                <button
                  className="btn tiny"
                  disabled={action.isPending}
                  onClick={() => action.mutate("retry")}
                >
                  Retry answer
                </button>
              )}
            </div>
          )}
          {processing && (
            <div className="cp-status-note">
              <span className="small muted">
                Your question is being processed.
              </span>
              <button
                className="cp-tool-btn"
                disabled={action.isPending}
                onClick={() => action.mutate("cancel")}
              >
                Stop
              </button>
            </div>
          )}
          {run?.status === "CANCELLED" && run.messageId === lastMessage?.id && (
            <p className="cp-status-note" role="status">
              Stopped. No ticket or privileged action was executed.
            </p>
          )}
          {availability?.enabled === false && (
            <p className="cp-status-note" role="status">
              Employee Copilot is disabled for this project.
            </p>
          )}
          {linkedTicket.error && (
            <p className="cp-status-note" role="alert">
              Ticket not found or not authorized in this project.
            </p>
          )}
          {error && (
            <p className="cp-status-note cp-error-panel" role="alert">
              {error instanceof ApiError && error.code === "RATE_LIMITED"
                ? "Too many messages. Try again in one minute."
                : error.message}
            </p>
          )}
          <ChatComposer
            disabled={disabled}
            busy={processing || turn.isPending}
            onSend={turn.submit}
            onNew={startNew}
          />
        </section>
        <TicketContextRail
          projectId={projectId}
          projectKey={String(project.key)}
          projectName={String(project.name)}
          ticket={active?.ticketContext ?? linkedTicket.data}
          citations={references}
          onDetach={() => {
            if (id) action.mutate("detach");
            else navigate("/copilot", { replace: true });
          }}
          busy={processing || action.isPending}
        />
      </section>
      {manage && active && (
        <Modal
          title="Conversation actions"
          onClose={() => {
            setManage(false);
            setDeleting(false);
          }}
        >
          <p>{active.title}</p>
          {!isArchived && (
            <button
              className="btn"
              disabled={action.isPending}
              onClick={() => action.mutate("archive")}
            >
              Archive conversation
            </button>
          )}
          <div className="divider" />
          {deleting ? (
            <>
              <p>
                Delete this conversation and its messages? This cannot be
                undone.
              </p>
              <button
                className="btn danger"
                disabled={action.isPending}
                onClick={() => action.mutate("delete")}
              >
                Confirm delete conversation
              </button>
            </>
          ) : (
            <button className="btn danger" onClick={() => setDeleting(true)}>
              Delete conversation
            </button>
          )}
          {action.error && (
            <p className="api-error" role="alert">
              {action.error.message}
            </p>
          )}
        </Modal>
      )}
    </>
  );
}
