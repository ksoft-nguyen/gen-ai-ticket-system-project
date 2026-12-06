import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../../app/providers/AuthProvider";
import { Modal } from "../workspace";
import { LoginPreview, LoginSymbols } from "./LoginPreview";
import "./login.css";

function AuthIcon({ name, className }: { name: string; className?: string }) {
  return (
    <svg className={className} aria-hidden="true">
      <use href={`#ic-${name}`} />
    </svg>
  );
}

export function LoginPage() {
  const auth = useAuth();
  const location = useLocation();
  const from: unknown = (location.state as { from?: unknown } | null)?.from;
  const returnTo =
    typeof from === "string" &&
    from.startsWith("/") &&
    !from.startsWith("//") &&
    !from.includes("\\") &&
    !from.startsWith("/login")
      ? from
      : "/";
  const [token, setToken] = useState("synthetic-requester-token");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [dialog, setDialog] = useState("");
  if (auth.session) return <Navigate to={returnTo} replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      await auth.login(token);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign in failed");
    } finally {
      setPending(false);
    }
  }
  const localAccess = dialog === "Workspace access";
  return (
    <main className="auth-page">
      <LoginSymbols />
      <section className="left" aria-label="DevFlow AI sign in">
        <a className="brand" href="/login" aria-label="DevFlow AI home">
          <span className="brandmark" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path
                d="M6 21.5 14.3 8l4.5 7.1L25 8"
                stroke="white"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="24.6" cy="22" r="3.6" fill="#54d6c8" />
            </svg>
          </span>
          <span>
            <span className="brand-name">
              DevFlow <span>AI</span>
            </span>
            <span className="brand-caption">Enterprise Service Desk</span>
          </span>
        </a>
        <div className="login-shell">
          <div className="auth-badge">
            <AuthIcon name="shield" /> SECURE WORKSPACE ACCESS
          </div>
          <h1>
            Welcome back<span style={{ color: "#2c65be" }}>.</span>
          </h1>
          <p className="subtitle">
            Sign in to manage engineering tickets, review AI workflows, and keep
            delivery moving.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setDialog("Workspace access");
            }}
          >
            <div className="fgroup">
              <label className="flabel" htmlFor="email">
                Work email
              </label>
              <div className="field">
                <AuthIcon className="input-icon" name="mail" />
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  inputMode="email"
                  placeholder="name@company.com"
                  required
                />
              </div>
            </div>
            <div className="fgroup">
              <label className="flabel" htmlFor="password">
                Password
              </label>
              <div className="field has-toggle">
                <AuthIcon className="input-icon" name="lock" />
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  required
                />
                <button
                  className="eye"
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword(!showPassword)}
                >
                  <AuthIcon name={showPassword ? "eyeoff" : "eye"} />
                </button>
              </div>
            </div>
            <div className="options">
              <label className="remember">
                <input type="checkbox" /> Keep me signed in
              </label>
              <button
                type="button"
                className="text-button"
                onClick={() => setDialog("Forgot password?")}
              >
                Forgot password?
              </button>
            </div>
            <button type="submit" className="primary">
              Sign in to workspace <AuthIcon name="arrow" />
            </button>
          </form>
          <div className="divider">OR CONTINUE WITH</div>
          <div className="sso-buttons">
            <button
              className="sso"
              type="button"
              aria-label="Continue with Microsoft Entra ID"
              onClick={() => setDialog("Microsoft Entra")}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#f25022" d="M2 2h9.3v9.3H2z" />
                <path fill="#7fba00" d="M12.7 2H22v9.3h-9.3z" />
                <path fill="#00a4ef" d="M2 12.7h9.3V22H2z" />
                <path fill="#ffb900" d="M12.7 12.7H22V22h-9.3z" />
              </svg>{" "}
              Microsoft Entra
            </button>
            <button
              className="sso"
              type="button"
              onClick={() => setDialog("Company SSO")}
            >
              <AuthIcon name="shield" /> Company SSO
            </button>
          </div>
          <div className="demo-banner">
            <span className="demo-ico">
              <AuthIcon name="activity" />
            </span>
            <div>
              <strong>Exploring the platform?</strong>
              <p>
                Preview the DevFlow AI workspace with fictional engineering
                data. Use your configured workspace access.
              </p>
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setDialog("Workspace access");
                }}
              >
                Explore interactive demo <span aria-hidden="true">↗</span>
              </button>
            </div>
          </div>
        </div>
        <footer className="foot">
          <span>© 2026 DevFlow AI · Engineering operations</span>
          <div className="footlinks">
            {["Privacy", "Terms", "Support"].map((label) => (
              <a
                key={label}
                href={`#${label.toLowerCase()}`}
                onClick={(e) => {
                  e.preventDefault();
                  setDialog(label);
                }}
              >
                {label}
              </a>
            ))}
          </div>
        </footer>
      </section>
      <LoginPreview />
      {dialog && (
        <Modal title={dialog} onClose={() => setDialog("")}>
          {localAccess ? (
            <>
              <p>
                This environment uses session tokens. Email, password and SSO
                sign-in are not configured. Sign in with an authorized workspace
                token.
              </p>
              <div className="identity-options">
                {[
                  ["Requester", "synthetic-requester-token"],
                  ["Reviewer", "synthetic-reviewer-token"],
                ].map(([label, value]) => (
                  <button
                    key={label}
                    className="btn"
                    type="button"
                    onClick={() => setToken(value!)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <form className="api-form" onSubmit={submit}>
                <div className="field">
                  <label htmlFor="session-token">Session token</label>
                  <input
                    className="input"
                    id="session-token"
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    required
                  />
                </div>
                <button
                  className="btn primary"
                  type="submit"
                  disabled={pending}
                >
                  {pending ? "Signing in…" : "Sign in"}
                </button>
              </form>
              {error && (
                <p className="api-error" role="alert">
                  {error}
                </p>
              )}
              <small>
                Tokens stay in memory. Refresh requires signing in again.
              </small>
            </>
          ) : (
            <>
              <p>
                {dialog === "Privacy"
                  ? "Workspace access is limited to your authorized project memberships. Session tokens are held in memory and cleared when you sign out."
                  : dialog === "Terms"
                    ? "Use this workspace according to your organization’s access and data policies. Contact your administrator for applicable terms."
                    : dialog === "Support"
                      ? "Contact your workspace administrator for account access or help with your DevFlow AI environment."
                      : "This authentication service is not configured in this environment. Your workspace administrator can provide a session token."}
              </p>
              {!["Privacy", "Terms", "Support"].includes(dialog) && (
                <button
                  className="btn primary"
                  onClick={() => setDialog("Workspace access")}
                >
                  Use workspace token
                </button>
              )}
            </>
          )}
        </Modal>
      )}
    </main>
  );
}
