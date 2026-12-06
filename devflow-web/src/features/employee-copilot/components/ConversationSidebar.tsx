import { Link } from "react-router-dom";
import type { Conversation } from "../api/copilot-dtos";
export function ConversationSidebar({
  threads,
  activeId,
  search,
  onSearch,
  onNew,
  pending,
  archived,
  onArchived,
  hasMore,
  onMore,
  loading,
  error,
  locale,
}: {
  threads: Conversation[];
  activeId?: string;
  search: string;
  onSearch: (value: string) => void;
  onNew: () => void;
  pending: boolean;
  archived: boolean;
  onArchived: () => void;
  hasMore: boolean;
  onMore: () => void;
  loading: boolean;
  error?: string;
  locale: string;
}) {
  return (
    <aside className="cp-side" aria-label="Conversation history">
      <div className="cp-side-heading">
        <strong style={{ fontSize: 12.5 }}>Conversations</strong>
        <button className="btn tiny primary" onClick={onNew} disabled={pending}>
          + New
        </button>
      </div>
      <input
        className="cp-thread-search"
        aria-label="Search conversations"
        placeholder="Search conversations"
        value={search}
        maxLength={200}
        onChange={(e) => onSearch(e.target.value)}
      />
      <button className="cp-history-toggle" onClick={onArchived}>
        {archived ? "← Active conversations" : "View archived conversations"}
      </button>
      <div className="cp-thread-list">
        {loading && (
          <p className="muted small" role="status">
            Loading conversations…
          </p>
        )}
        {error && (
          <p className="api-error" role="alert">
            {error}
          </p>
        )}
        {threads.map((t) => (
          <Link
            key={t.id}
            className={`cp-thread ${activeId === t.id ? "active" : ""}`}
            to={`/copilot/${encodeURIComponent(t.id)}`}
            aria-current={activeId === t.id ? "page" : undefined}
          >
            <span className="cp-thread-title">{t.title}</span>
            <span className="cp-thread-sub">
              {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
                new Date(t.updatedAt),
              )}{" "}
              · {t.status === "ARCHIVED" ? "Archived" : "Project conversation"}
            </span>
          </Link>
        ))}
        {!loading && !threads.length && !error && (
          <p className="muted small" style={{ padding: 12 }}>
            No matching conversations
          </p>
        )}
        {hasMore && (
          <button className="cp-tool-btn" onClick={onMore}>
            Load more conversations
          </button>
        )}
      </div>
      <div className="cp-side-bottom">
        <strong style={{ color: "#314765", fontSize: 11 }}>
          Personal conversations
        </strong>
        <div>Visible only to you.</div>
      </div>
    </aside>
  );
}
