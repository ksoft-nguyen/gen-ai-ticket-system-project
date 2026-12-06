import { useRef, useState } from "react";
export function ChatComposer({
  disabled,
  busy,
  onSend,
  onNew,
}: {
  disabled: boolean;
  busy: boolean;
  onSend: (text: string) => Promise<boolean>;
  onNew: () => void;
}) {
  const [draft, setDraft] = useState(""),
    input = useRef<HTMLTextAreaElement>(null);
  async function send() {
    const text = draft.trim();
    if (disabled || busy || !text) return;
    try {
      if (await onSend(text)) {
        setDraft("");
        input.current?.focus();
      }
    } catch {
      /* The turn hook displays a retryable error and retains this input. */
    }
  }
  return (
    <form
      className="cp-composer"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="cp-composer-inner">
        <textarea
          ref={input}
          className="cp-input"
          aria-label="Message Employee Copilot"
          placeholder="Ask about incidents, runbooks, ticket status or service requests…"
          value={draft}
          maxLength={2500}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="cp-composer-tools">
          <span className="cp-hint">
            ↵ Send · Shift+↵ New line
            <span className="cp-character-count">{draft.length}/2,500</span>
          </span>
          <button
            className="cp-send"
            disabled={disabled || busy || !draft.trim()}
          >
            {busy ? "Waiting…" : "Send"} <span aria-hidden="true">➤</span>
          </button>
        </div>
      </div>
      <div className="cp-bottom-actions">
        <span className="cp-hint">Review sources before acting.</span>
        <button type="button" onClick={onNew}>
          Clear with new chat
        </button>
      </div>
    </form>
  );
}
