import { Link, Outlet } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../providers/AuthProvider";
import { api } from "../../shared/api/api-client";
export function AppShell() {
  const { session, logout } = useAuth();
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api<{ status: string }>("/health/ready"),
    refetchInterval: 30000,
  });
  return (
    <div className="app live-mode">
      <a href="#main-content" className="skip-to-content">
        Skip to content
      </a>
      <aside className="sidebar">
        <Link className="brand" to="/live/tickets">
          <div className="mark">D</div>
          <span>
            DevFlow AI<small>ENGINEERING SERVICE DESK</small>
          </span>
        </Link>
        <nav aria-label="Primary">
          <div className="navhead">BUSINESS API WORKSPACE</div>
          <Link className="nav active" to="/live/tickets">
            Service desk
          </Link>
          <Link className="nav" to="/">
            Main workspace
          </Link>
        </nav>
        <p className="sidefoot">Demo workspace</p>
      </aside>
      <div className="main">
        <header className="topbar">
          <span>
            demo-sdlc <span className="badge">SYNTHETIC DATA</span>
          </span>
          <span>
            {health.isSuccess ? "API ready" : "API unavailable"} ·{" "}
            {session?.role.toLowerCase()}{" "}
            <button className="btn" onClick={logout}>
              Sign out
            </button>
          </span>
        </header>
        <main className="content" id="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
