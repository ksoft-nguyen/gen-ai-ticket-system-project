import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { MarkdownDocumentReader } from "../../workflow-runtime";
import { copilot } from "../api/copilot-client";
import type { ChatMessage, Run } from "../api/copilot-dtos";
import { SourceCitationChip } from "./SourceCitationChip";
import { TicketDraftCard } from "./TicketDraftCard";
export function MessageList({
  projectId,
  userId,
  locale,
  messages,
  run,
  archived,
  welcome,
}: {
  projectId: string;
  userId: string;
  locale: string;
  messages: ChatMessage[];
  run?: Run;
  archived: boolean;
  welcome: React.ReactNode;
}) {
  const log = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null),
    pinned = useRef(true),
    latest = messages.at(-1)?.id,
    hasMessages = messages.length > 0;
  useEffect(() => {
    pinned.current = true;
    log.current?.scrollTo({
      top: hasMessages ? log.current.scrollHeight : 0,
      behavior: "instant",
    });
  }, [hasMessages, latest, run?.status]);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (pinned.current && log.current)
        log.current.scrollTo({
          top: hasMessages ? log.current.scrollHeight : 0,
          behavior: "instant",
        });
    });
    if (content.current) observer.observe(content.current);
    if (log.current) observer.observe(log.current);
    return () => observer.disconnect();
  }, [hasMessages]);
  return (
    <div
      className="cp-messages"
      ref={log}
      onScroll={(event) => {
        const el = event.currentTarget;
        pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 100;
      }}
      role="log"
      aria-live="polite"
      aria-label="Conversation messages"
    >
      <div className="cp-message-items" ref={content}>
        {messages.length
          ? messages.map((m) => (
              <div key={m.id} className={`cp-message ${m.role}`}>
                <div className="cp-avatar" aria-hidden="true">
                  {m.role === "user" ? "You" : "✦"}
                </div>
                <div className="cp-msg-content">
                  <div className="cp-msg-name">
                    {m.role === "user" ? "You" : "DevFlow Copilot"}
                    <time dateTime={m.createdAt}>
                      {new Intl.DateTimeFormat(locale, {
                        hour: "2-digit",
                        minute: "2-digit",
                      }).format(new Date(m.createdAt))}
                    </time>
                    {m.role === "assistant" && m.answer && (
                      <span className="pill blue">
                        {m.answer.executionMode === "SIMULATED"
                          ? "Demo guidance"
                          : m.answer.executionMode === "BUSINESS_READ"
                            ? "Verified record"
                            : "AI guidance"}
                      </span>
                    )}
                  </div>
                  {m.role === "user" || m.state === "SOURCE_UNAVAILABLE" ? (
                    <div className="cp-msg-bubble cp-plain-text">{m.text}</div>
                  ) : (
                    <MarkdownDocumentReader
                      className="cp-msg-bubble"
                      content={m.answer?.answerMarkdown || m.text}
                      allowLinks={false}
                    />
                  )}
                  {m.answer?.unverifiedHypotheses?.length ? (
                    <div className="cp-uncertainty">
                      <strong>Unverified hypotheses</strong>
                      <ul>
                        {m.answer.unverifiedHypotheses.map((h) => (
                          <li key={h}>{h}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {m.answer?.suggestedActions?.length ? (
                    <div className="cp-uncertainty">
                      <strong>Suggested next steps</strong>
                      <ol>
                        {m.answer.suggestedActions.map((action) => (
                          <li key={action}>{action}</li>
                        ))}
                      </ol>
                    </div>
                  ) : null}
                  {m.answer?.missingFields?.length ? (
                    <div className="cp-uncertainty">
                      <strong>Needs confirmation</strong>
                      <ul>
                        {m.answer.missingFields.map((field) => (
                          <li key={field}>{field}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {m.answer?.citations?.length ? (
                    <div
                      className="cp-source-list"
                      aria-label="Verified source references"
                    >
                      {m.answer.citations.map((c) => (
                        <SourceCitationChip
                          key={c.id}
                          projectId={projectId}
                          answerId={m.id}
                          citation={c}
                        />
                      ))}
                    </div>
                  ) : null}
                  {m.role === "assistant" &&
                    m.state !== "SOURCE_UNAVAILABLE" && (
                      <FeedbackControls
                        projectId={projectId}
                        message={m}
                        archived={archived}
                      />
                    )}
                  {m.answer?.ticketDraftId && (
                    <TicketDraftCard
                      projectId={projectId}
                      userId={userId}
                      draftId={m.answer.ticketDraftId}
                      archived={archived}
                    />
                  )}
                </div>
              </div>
            ))
          : welcome}
        {run && ["QUEUED", "RUNNING"].includes(run.status) && (
          <div className="cp-message assistant" role="status">
            <div className="cp-avatar" aria-hidden="true">
              ✦
            </div>
            <div className="cp-msg-content">
              <div className="cp-msg-name">DevFlow Copilot</div>
              <div className="cp-msg-bubble">
                <span className="cp-typing" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>{" "}
                <span className="muted">
                  {run.status === "QUEUED"
                    ? "Your question is queued…"
                    : "Reviewing approved project information…"}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
function FeedbackControls({
  projectId,
  message,
  archived,
}: {
  projectId: string;
  message: ChatMessage;
  archived: boolean;
}) {
  const [notice, setNotice] = useState(""),
    feedback = useMutation({
      mutationFn: (rating: "helpful" | "needs-improvement") =>
        copilot.feedback(projectId, message.id, rating),
      onSuccess: () => setNotice("Feedback saved"),
    });
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        message.answer?.answerMarkdown || message.text,
      );
      setNotice("Answer copied");
    } catch {
      setNotice("Select the answer text to copy it.");
    }
  }
  return (
    <div className="cp-message-actions">
      <button className="cp-tool-btn" onClick={() => void copy()}>
        Copy answer
      </button>
      <button
        className="cp-tool-btn"
        onClick={() => feedback.mutate("helpful")}
        disabled={archived || feedback.isPending}
      >
        👍 Helpful
      </button>
      <button
        className="cp-tool-btn"
        onClick={() => feedback.mutate("needs-improvement")}
        disabled={archived || feedback.isPending}
      >
        ↻ Needs improvement
      </button>
      {notice && (
        <span className="small muted" role="status">
          {notice}
        </span>
      )}
      {feedback.error && (
        <span className="small" role="alert">
          Unable to save feedback. Try again.
        </span>
      )}
    </div>
  );
}
