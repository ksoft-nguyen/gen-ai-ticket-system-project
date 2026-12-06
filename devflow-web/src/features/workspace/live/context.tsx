import {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  NavLink,
  Outlet,
  useNavigate,
  useLocation,
} from "react-router-dom";
import { Badge, Icon, Modal } from "../components";
import { useAuth } from "../../../app/providers/AuthProvider";
import {
  read,
  items,
  key,
  row,
  str,
  command,
  type Row,
  type Command,
} from "./client";
import type { Operation } from "../../../shared/api/generated/workspace-operations";

type WorkspaceContext = {
  projectId: string;
  project: Row;
  role: string;
  me: Row;
  refresh: () => Promise<void>;
  locale: string;
};
const Context = createContext<WorkspaceContext | null>(null);
export function useLiveWorkspace() {
  const value = useContext(Context);
  if (!value) throw Error("Workspace required");
  return value;
}
export function useResource(
  operation: Operation,
  params: Row = {},
  query: Row = {},
  enabled = true,
) {
  const { projectId } = useLiveWorkspace();
  return useQuery({
    queryKey: ["workspace", projectId, operation, params, query],
    queryFn: () => read(operation, params, query),
    enabled,
    refetchInterval: 5000,
    retry: false,
  });
}
export function ErrorNotice({ error }: { error: unknown }) {
  return error ? (
    <p className="api-error" role="alert">
      {error instanceof Error ? error.message : str(error)}
    </p>
  ) : null;
}
export function Resource({
  query,
  children,
}: {
  query: { isPending: boolean; error: unknown; data: Row | undefined };
  children: (data: Row) => ReactNode;
}) {
  if (query.isPending) return <p role="status">Loading from DevFlow…</p>;
  if (query.error) return <ErrorNotice error={query.error} />;
  return <>{children(query.data ?? {})}</>;
}
export function useCommand() {
  const { refresh } = useLiveWorkspace();
  const [pending, setPending] = useState(false),
    [error, setError] = useState<unknown>(null),
    [result, setResult] = useState<Row | null>(null);
  const retry = useRef<{ fingerprint: string; key: string } | null>(null);
  async function execute(input: Command) {
    const fingerprint = JSON.stringify(input);
    if (retry.current?.fingerprint !== fingerprint)
      retry.current = { fingerprint, key: crypto.randomUUID() };
    setPending(true);
    setError(null);
    try {
      const value = await command(input, retry.current.key);
      retry.current = null;
      setResult(value);
      await refresh();
      return value;
    } catch (e) {
      setError(e);
      await refresh();
      throw e;
    } finally {
      setPending(false);
    }
  }
  return { execute, pending, error, result };
}
const navigation = [
  { section: "OVERVIEW", links: [["/", "dashboard", "Dashboard"]] },
  {
    section: "SERVICE DESK",
    links: [
      ["/copilot", "copilot", "Employee Copilot"],
      ["/tickets", "tickets", "Tickets & Requests"],
      ["/ticket", "ticket", "Ticket Details"],
      ["/approvals", "approvals", "Approvals"],
    ],
  },
  {
    section: "WORKFLOW",
    links: [
      ["/workflows/templates", "templates", "Workflow Templates"],
      ["/workflows/designer", "designer", "Workflow Designer"],
      ["/workflows/runtime", "runtime", "Workflow Runtime"],
    ],
  },
  {
    section: "AI & KNOWLEDGE",
    links: [
      ["/knowledge", "knowledge", "Knowledge Assistant"],
      ["/knowledge/sources", "sources", "Knowledge Sources"],
    ],
  },
  {
    section: "INTEGRATIONS & AUDIT",
    links: [
      ["/integrations/jira", "jira", "Jira Integration"],
      ["/audit", "audit", "Audit & History"],
      ["/settings", "settings", "Project & Users"],
    ],
  },
];
export function LiveWorkspaceShell() {
  const auth = useAuth(),
    client = useQueryClient(),
    navigate = useNavigate(),
    location = useLocation();
  const [selected, setSelected] = useState("");
  const requestedProject = location.state?.workspaceProjectId;
  // Change project only after navigation passes the designer's unsaved-change guard.
  if (
    location.pathname === "/" &&
    typeof requestedProject === "string" &&
    requestedProject !== selected
  )
    setSelected(requestedProject);
  const [menu, setMenu] = useState(false),
    [search, setSearch] = useState(false),
    [searchText, setSearchText] = useState(""),
    [searchQuery, setSearchQuery] = useState("");
  const [locale, setLocale] = useState("en-US");
  const meQuery = useQuery({
    queryKey: ["workspace", "me"],
    queryFn: () => read("me"),
    retry: false,
    refetchInterval: 15000,
  });
  const projectsQuery = useQuery({
    queryKey: ["workspace", "projects"],
    queryFn: () => read("projects", {}, { limit: 100 }),
    retry: false,
    refetchInterval: 15000,
  });
  const me = meQuery.data ?? {},
    projects = items(projectsQuery.data),
    project = projects.find((p) => key(p) === selected) ?? projects[0] ?? {},
    projectId = key(project),
    role = str(project.role);
  const dashboard = useQuery({
    queryKey: ["workspace", projectId, "dashboard", { projectId }, {}],
    queryFn: () => read("dashboard", { projectId }),
    enabled: !!projectId,
    retry: false,
    refetchInterval: 15000,
  });
  const searchResults = useQuery({
    queryKey: ["workspace", projectId, "search", searchQuery],
    queryFn: () => read("search", { projectId }, { q: searchQuery }),
    enabled: !!projectId && search && !!searchQuery,
    retry: false,
  });
  const refresh = () => client.invalidateQueries({ queryKey: ["workspace"] });
  const designer = location.pathname.startsWith("/workflows/designer");
  const active = location.pathname.startsWith("/tickets/")
    ? "ticket"
    : (navigation
        .flatMap((g) => g.links)
        .filter(([path]) =>
          path === "/"
            ? location.pathname === "/"
            : location.pathname === path ||
              location.pathname.startsWith(path + "/"),
        )
        .sort((a, b) => b[0]!.length - a[0]!.length)[0]?.[1] ?? "dashboard");
  const title =
    navigation
      .flatMap((g) => g.links)
      .find(([, icon]) => icon === active)?.[2] ?? "Workspace";
  const roleName = role
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  const firstTicket = key(
    (Array.isArray(dashboard.data?.recentTickets)
      ? dashboard.data.recentTickets
      : [])[0] ?? {},
  );
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname]);
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearch(true);
      }
      if (event.key === "Escape") setMenu(false);
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setSearchQuery(searchText.trim()),
      200,
    );
    return () => window.clearTimeout(timeout);
  }, [searchText]);
  if (meQuery.isPending || projectsQuery.isPending)
    return (
      <main className="login" role="status">
        Loading your workspace…
      </main>
    );
  if (meQuery.error || projectsQuery.error)
    return (
      <main className="login">
        <h1>Unable to load workspace</h1>
        <ErrorNotice error={meQuery.error ?? projectsQuery.error} />
        <button className="btn" onClick={() => void refresh()}>
          Retry
        </button>
        <button className="btn" onClick={auth.logout}>
          Sign out
        </button>
      </main>
    );
  if (!projectId)
    return (
      <main className="login">
        <h1>No active projects</h1>
        <p>Your account needs an active project membership.</p>
        <button className="btn" onClick={auth.logout}>
          Sign out
        </button>
      </main>
    );
  return (
    <Context.Provider value={{ projectId, project, role, me, refresh, locale }}>
      <a className="skip-to-content" href="#main-content">
        Skip to content
      </a>
      <div
        className={`app api-workspace ${designer ? "designer-workspace" : location.pathname.startsWith("/copilot") ? "copilot-workspace" : ""}`}
      >
        {menu && (
          <button
            className="navigation-scrim"
            aria-label="Close navigation"
            onClick={() => setMenu(false)}
          />
        )}
        <aside className={`sidebar ${menu ? "open" : ""}`} id="navpanel">
          <Link className="brand" to="/">
            <div className="mark">D</div>
            <div>
              <strong>DevFlow AI</strong>
              <span>ENGINEERING OPERATIONS PLATFORM</span>
            </div>
          </Link>
          <nav aria-label="Main navigation">
            {navigation.map((group) => (
              <div key={group.section}>
                <div className="navhead">{group.section}</div>
                {group.links
                  .filter(
                    ([path]) =>
                      path !== "/audit" ||
                      ["ADMIN", "TECH_LEAD"].includes(role),
                  )
                  .filter(
                    ([path]) =>
                      path !== "/integrations/jira" || canManage(role),
                  )
                  .map(([path, icon, label]) => (
                    <NavLink
                      key={path}
                      to={
                        path === "/ticket"
                          ? firstTicket
                            ? `/tickets/${firstTicket}`
                            : "/tickets"
                          : path!
                      }
                      end
                      className={`nav ${active === icon ? "active" : ""}`}
                      onClick={() => setMenu(false)}
                    >
                      <span className="ni">
                        <Icon name={icon!} />
                      </span>
                      {label}
                      {icon === "approvals" && (
                        <span className="badge-count" aria-hidden="true">
                          {Number(dashboard.data?.awaitingReview ?? 0)}
                        </span>
                      )}
                    </NavLink>
                  ))}
              </div>
            ))}
          </nav>
          <div className="sidefoot">
            <strong>{str(me.displayName) || "Your workspace"}</strong>
            <div>
              {str(project.name)} · {roleName}
            </div>
            <button
              className="btn tiny"
              style={{ marginTop: 10 }}
              onClick={auth.logout}
            >
              Sign out
            </button>
          </div>
        </aside>
        <div className="main">
          <header className="topbar">
            <div className="row">
              <button
                className="btn tiny mobi-menu"
                aria-label="Open navigation"
                aria-expanded={menu}
                aria-controls="navpanel"
                onClick={() => setMenu(!menu)}
              >
                ☰
              </button>
              <div className="bread">
                Workspace{" "}
                <span style={{ color: "#bbc5d2", padding: "0 7px" }}>/</span>{" "}
                <b>{title}</b>
                <div className="environment-line">
                  DevFlow AI · {str(project.name)}
                </div>
              </div>
            </div>
            <div className="tools">
              <button
                className="top-search"
                onClick={() => setSearch(true)}
                aria-label="Search tickets or workflows ⌘K"
              >
                <Icon name="knowledge" />
                <span className="search-label">
                  Search tickets or workflows
                </span>
                <span className="kbd" aria-hidden="true">
                  ⌘K
                </span>
              </button>
              <span className="topdivider" />
              <select
                className="select smallctl project-select"
                aria-label="Project workspace"
                value={projectId}
                onChange={(e) => {
                  setSearchText("");
                  setSearchQuery("");
                  void navigate("/", {
                    state: { workspaceProjectId: e.target.value },
                  });
                }}
              >
                {projects.map((p) => (
                  <option key={key(p)} value={key(p)}>
                    {str(p.name)}
                  </option>
                ))}
              </select>
              <select
                className="select smallctl locale-select"
                aria-label="Date locale"
                value={locale}
                onChange={(e) => setLocale(e.target.value)}
              >
                <option value="en-US">EN-US</option>
                <option value="en-GB">EN-GB</option>
              </select>
              <span
                className="workspace-role"
                aria-label="Current project role"
              >
                {roleName}
              </span>
              <div className="avatar" title={roleName}>
                {{
                  ADMIN: "AD",
                  TECH_LEAD: "TL",
                  SUPPORT_ENGINEER: "SE",
                  REQUESTER: "RQ",
                }[role] ?? role.slice(0, 2)}
              </div>
            </div>
          </header>
          <main
            id="main-content"
            className="content"
            tabIndex={-1}
            key={projectId}
          >
            <Outlet />
          </main>
        </div>
        {search && (
          <Modal title="Search workspace" onClose={() => setSearch(false)}>
            <div className="field">
              <label htmlFor="global-search">
                Search tickets and workflow templates
              </label>
              <input
                id="global-search"
                className="input"
                type="search"
                value={searchText}
                placeholder="Ticket ID, title, or workflow name"
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>
            {searchQuery ? (
              <Resource query={searchResults}>
                {(data) => (
                  <>
                    {[
                      ...items({ items: data.tickets }),
                      ...items({ items: data.templates }),
                    ].map((result) => (
                      <button
                        key={key(result)}
                        className="search-result"
                        onClick={() => {
                          setSearch(false);
                          navigate(
                            (result.ticketKey
                              ? "/tickets/"
                              : "/workflows/designer/") +
                              encodeURIComponent(key(result)),
                          );
                        }}
                      >
                        <span>
                          <b>
                            {str(result.ticketKey)}{" "}
                            {str(result.title ?? result.name)}
                          </b>
                          <small>{str(result.status)}</small>
                        </span>
                        <Badge>{str(result.status)}</Badge>
                      </button>
                    ))}
                    {!items({ items: data.tickets }).length &&
                      !items({ items: data.templates }).length && (
                        <p className="muted small">
                          No matching records in this project.
                        </p>
                      )}
                  </>
                )}
              </Resource>
            ) : (
              <p className="muted small">Search within {str(project.name)}.</p>
            )}
          </Modal>
        )}
      </div>
    </Context.Provider>
  );
}
export const canManage = (role: string) =>
  ["ADMIN", "TECH_LEAD", "SUPPORT_ENGINEER"].includes(role);
export const canAdmin = (role: string) => role === "ADMIN";
export function capability(value: Row, name: string) {
  return row(value.capabilities)[name] === true;
}
