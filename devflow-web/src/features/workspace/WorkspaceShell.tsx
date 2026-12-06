import { useEffect, useState } from "react";
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { Badge, Icon, Modal } from "./components";
import { useWorkspace } from "./WorkspaceProvider";

export const navigation = [
  { section: "OVERVIEW", links: [["/", "dashboard", "Dashboard"]] },
  {
    section: "SERVICE DESK",
    links: [
      ["/tickets", "tickets", "Tickets & Requests"],
      ["/ticket", "ticket", "Ticket Details"],
      ["/approvals", "approvals", "Approval Inbox"],
    ],
  },
  {
    section: "WORKFLOW",
    links: [
      ["/workflows/templates", "templates", "Template Registry"],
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
export function WorkspaceShell() {
  const { db, update, reset, notify } = useWorkspace();
  const location = useLocation(),
    navigate = useNavigate();
  const [menu, setMenu] = useState(false),
    [search, setSearch] = useState(false),
    [query, setQuery] = useState("");
  const designer = location.pathname.startsWith("/workflows/designer");
  const ticket = db.tickets.find((t) => t.project === db.project);
  const active = location.pathname.startsWith("/tickets/")
    ? "ticket"
    : (navigation
        .flatMap((s) => s.links)
        .filter(([path]) =>
          path === "/"
            ? location.pathname === "/"
            : location.pathname === path ||
              location.pathname.startsWith(path + "/"),
        )
        .sort((a, b) => b[0]!.length - a[0]!.length)[0]?.[1] ?? "dashboard");
  const title =
    active === "ticket"
      ? "Ticket Details"
      : active === "runtime"
        ? "Workflow Runtime"
        : active.charAt(0).toUpperCase() + active.slice(1);
  const waiting = db.runs.filter(
    (r) =>
      r.status === "Waiting Review" &&
      db.tickets.find((t) => t.id === r.ticketId)?.project === db.project,
  ).length;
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
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  }, []);
  function changeProject(project: string) {
    update((d) => {
      d.project = project;
    });
    if (active === "ticket")
      navigate(
        `/tickets/${db.tickets.find((t) => t.project === project)?.id ?? ""}`,
      );
    if (active === "runtime") navigate("/workflows/runtime");
  }
  const results = db.tickets
    .filter(
      (t) =>
        t.project === db.project &&
        `${t.id} ${t.title} ${t.description}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .slice(0, 7);
  const templates = db.templates
    .filter((t) =>
      `${t.name} ${t.summary}`.toLowerCase().includes(query.toLowerCase()),
    )
    .slice(0, 5);
  return (
    <>
      <a href="#main-content" className="skip-to-content">
        Skip to content
      </a>
      <div className={`app ${designer ? "standalone" : ""}`}>
        {!designer && (
          <>
            {menu && (
              <button
                className="nav-scrim"
                aria-label="Close navigation"
                onClick={() => setMenu(false)}
              />
            )}
            <aside
              className={`sidebar ${menu ? "open" : ""}`}
              id="navpanel"
              aria-label="Workspace navigation"
            >
              <Link to="/" className="brand">
                <div className="mark">D</div>
                <div>
                  <strong>DevFlow AI</strong>
                  <span>ENGINEERING OPERATIONS PLATFORM</span>
                </div>
              </Link>
              <nav aria-label="Primary">
                {navigation.map((group) => (
                  <div key={group.section}>
                    <div className="navhead">{group.section}</div>
                    {group.links.map(([path, icon, label]) => (
                      <NavLink
                        key={path}
                        to={
                          path === "/ticket"
                            ? `/tickets/${ticket?.id ?? ""}`
                            : path!
                        }
                        end={
                          path === "/" ||
                          path === "/tickets" ||
                          path === "/knowledge"
                        }
                        className={`nav ${active === icon ? "active" : ""}`}
                        onClick={() => setMenu(false)}
                      >
                        <span className="ni">
                          <Icon name={icon!} />
                        </span>
                        {label}
                        {icon === "approvals" && (
                          <span className="badge-count">{waiting}</span>
                        )}
                      </NavLink>
                    ))}
                  </div>
                ))}
              </nav>
              <div className="sidefoot">
                <strong>Sandbox environment</strong>Realistic fictional
                engineering scenarios — not customer incidents. No live AI,
                Jira, or cloud operations are performed.
                <div style={{ marginTop: 10 }}>
                  <button
                    className="btn tiny"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Reset all simulated tickets, reviews and sources to the starting dataset?",
                        )
                      ) {
                        reset();
                        navigate("/");
                        notify("Demo reset complete");
                      }
                    }}
                  >
                    ↻ Reset demo
                  </button>
                </div>
                <Link className="live-link" to="/login">
                  Open API workspace
                </Link>
              </div>
            </aside>
          </>
        )}
        <div
          className="main"
          style={designer ? { margin: 0, width: "100%" } : undefined}
        >
          {designer ? (
            <header className="topbar">
              <div className="row">
                <div className="mark" style={{ width: 32, height: 32 }}>
                  D
                </div>
                <strong>DevFlow AI — Workflow Designer</strong>
                <span className="small muted">/ Full-screen canvas</span>
              </div>
              <Link className="btn" to="/workflows/templates">
                Back to platform
              </Link>
            </header>
          ) : (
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
                    DevFlow AI <span style={{ padding: "0 4px" }}>·</span>{" "}
                    Sandbox preview
                  </div>
                </div>
              </div>
              <div className="tools">
                <button
                  className="top-search"
                  onClick={() => {
                    setQuery("");
                    setSearch(true);
                  }}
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
                  value={db.project}
                  onChange={(e) => changeProject(e.target.value)}
                >
                  <option value="PAY">Payments Engineering</option>
                  <option value="CITY">CityOS SDLC</option>
                </select>
                <select
                  className="select smallctl locale-select"
                  aria-label="Date locale"
                  value={db.locale}
                  onChange={(e) => {
                    const locale =
                      e.target.value === "en-GB" ? "en-GB" : "en-US";
                    update((d) => {
                      d.locale = locale;
                    });
                    notify(
                      `Date formatting set to English (${locale === "en-GB" ? "UK" : "US"})`,
                    );
                  }}
                >
                  <option value="en-US">EN-US</option>
                  <option value="en-GB">EN-GB</option>
                </select>
                <select
                  className="select smallctl"
                  aria-label="Demo user role"
                  value={db.role}
                  onChange={(e) =>
                    update((d) => {
                      d.role = e.target.value;
                    })
                  }
                >
                  {["Tech Lead", "Support Engineer", "Requester", "Admin"].map(
                    (role) => (
                      <option key={role}>{role}</option>
                    ),
                  )}
                </select>
                <div className="avatar" title={db.role}>
                  {
                    (
                      {
                        "Tech Lead": "TL",
                        "Support Engineer": "SE",
                        Requester: "RQ",
                        Admin: "AD",
                      } as Record<string, string>
                    )[db.role]
                  }
                </div>
              </div>
            </header>
          )}
          <main
            id="main-content"
            className="content"
            tabIndex={-1}
            style={designer ? { padding: 0, maxWidth: "none" } : undefined}
          >
            <Outlet />
          </main>
        </div>
      </div>
      {search && (
        <Modal title="Search workspace" onClose={() => setSearch(false)}>
          <div className="field">
            <label htmlFor="global-search">
              Search tickets and published templates
            </label>
            <input
              id="global-search"
              className="input"
              type="search"
              placeholder="Ticket ID, title, or workflow name"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div aria-live="polite">
            <div className="tagline">Tickets · {results.length}</div>
            {results.map((t) => (
              <button
                key={t.id}
                className="search-result"
                onClick={() => {
                  setSearch(false);
                  navigate(`/tickets/${t.id}`);
                }}
              >
                <span>
                  <b>
                    {t.id} · {t.title}
                  </b>
                  <small>
                    {t.assignee} · {t.status}
                  </small>
                </span>
              </button>
            ))}
            {!results.length && (
              <p className="muted small">No matching project tickets.</p>
            )}
            <div className="tagline" style={{ marginTop: 19 }}>
              Workflow templates · {templates.length}
            </div>
            {templates.map((t) => (
              <button
                key={t.id}
                className="search-result"
                onClick={() => {
                  setSearch(false);
                  navigate(`/workflows/designer/${t.id}`);
                }}
              >
                <span>
                  <b>{t.name}</b>
                  <small>
                    v{t.version} · {t.status}
                  </small>
                </span>
                <Badge>{t.status}</Badge>
              </button>
            ))}
            {!templates.length && (
              <p className="muted small">No matching workflow templates.</p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
