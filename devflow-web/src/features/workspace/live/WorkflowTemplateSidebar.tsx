import { Link } from "react-router-dom";
import { DesignerIcon } from "./DesignerIcon";
import { key, str, type Row } from "./client";

export function WorkflowTemplateSidebar({
  versions,
  selectedId,
  search,
  onSearch,
  onCreate,
  onRefresh,
  onCollapse,
  canCreate,
  activeIds,
  error,
}: {
  versions: Row[];
  selectedId: string;
  search: string;
  onSearch: (text: string) => void;
  onCreate: () => void;
  onRefresh: () => void;
  onCollapse: () => void;
  canCreate: boolean;
  activeIds: Set<string>;
  error?: unknown;
}) {
  const visible = versions.filter((version) =>
    `${str(version.name)} ${key(version)} ${str(version.version)}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  return (
    <aside className="workflow-flows" aria-label="Workflow templates">
      <div className="workflow-flows-header">
        <div className="workflow-flows-heading">
          <Link
            to="/workflows/templates"
            aria-label="Template registry"
            title="Back to template registry"
          >
            Flows
          </Link>
          <button
            className="designer-icon-button"
            aria-label="Refresh workflows"
            title="Refresh workflows"
            onClick={onRefresh}
          >
            <DesignerIcon name="refresh" />
          </button>
          {canCreate && (
            <button className="designer-new" onClick={onCreate}>
              <DesignerIcon name="plus" />
              New
            </button>
          )}
          <button
            className="designer-icon-button"
            aria-label="Collapse workflow list"
            title="Collapse workflow list"
            onClick={onCollapse}
          >
            <DesignerIcon name="left" />
          </button>
        </div>
        <input
          type="search"
          className="workflow-flow-search"
          aria-label="Search workflows"
          placeholder="Search workflows..."
          value={search}
          onChange={(event) => onSearch(event.target.value)}
        />
      </div>
      <div className="workflow-flow-list">
        {Boolean(error) && (
          <p className="api-error" role="alert">
            {error instanceof Error
              ? error.message
              : "Unable to refresh workflows."}
          </p>
        )}
        {visible.map((version) => {
          const id = key(version),
            selected = id === selectedId,
            active = activeIds.has(id),
            status = active
              ? "Active"
              : str(version.status) === "PUBLISHED"
                ? "Published"
                : str(version.status) === "REVIEW_REQUESTED"
                  ? "In review"
                  : "Draft",
            updated = version.updatedAt ?? version.createdAt,
            date = updated ? new Date(str(updated)) : null,
            href = "/workflows/designer/" + encodeURIComponent(id);
          return (
            <article
              key={id}
              className={`workflow-flow-card ${selected ? "selected" : ""}`}
              aria-current={selected ? "true" : undefined}
            >
              <Link to={href} className="workflow-flow-main">
                <div className="workflow-flow-title">
                  <h2>{str(version.name)}</h2>
                  <span
                    className={`workflow-flow-status ${status === "Draft" ? "draft" : status === "In review" ? "review" : ""}`}
                  >
                    {status}
                  </span>
                </div>
                <p className="workflow-flow-id" title={id}>
                  {id}
                </p>
                <p className="workflow-flow-meta">
                  {version.ownerId
                    ? `Created by ${str(version.ownerId)}`
                    : `Version ${str(version.version)}`}
                  {date && Number.isFinite(date.getTime())
                    ? `, last modified on ${date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                    : ` · ${str(version.category ?? "Engineering workflow").replaceAll("_", " ")}`}
                </p>
              </Link>
              <div className="workflow-flow-actions">
                <Link
                  to={`${href}?panel=${str(version.status) === "DRAFT" ? "properties" : "clone"}`}
                  className="workflow-card-edit"
                >
                  <DesignerIcon name="edit" />
                  Edit
                </Link>
                <Link
                  to={`${href}?panel=settings`}
                  className="designer-icon-button"
                  aria-label={`Settings for ${str(version.name)}`}
                  title="Workflow settings"
                >
                  <DesignerIcon name="settings" />
                </Link>
                <button
                  className="designer-icon-button workflow-delete"
                  aria-label={`Delete ${str(version.name)} (unavailable)`}
                  title="Workflow template deletion is unavailable"
                  disabled
                >
                  <DesignerIcon name="trash" />
                </button>
                <span className="workflow-card-spacer" />
                <Link
                  to={`${href}?panel=start`}
                  className={`workflow-card-start ${active ? "" : "unavailable"}`}
                  aria-label={`Start ${str(version.name)}`}
                  title="Start workflow"
                >
                  <DesignerIcon name="play" />
                </Link>
                <Link
                  to={`${href}?panel=settings`}
                  className="workflow-card-status"
                  aria-label={`View status of ${str(version.name)}`}
                  title="Workflow status and settings"
                >
                  <DesignerIcon name="power" />
                </Link>
              </div>
            </article>
          );
        })}
        {!visible.length && (
          <p className="workflow-flow-empty">
            {search
              ? "No workflows match your search."
              : "No workflow templates yet."}
          </p>
        )}
      </div>
      <footer className="workflow-flow-count">
        {visible.length} of {versions.length} workflows
      </footer>
    </aside>
  );
}
