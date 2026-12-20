import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../../app/providers/AuthProvider";
import { api, ApiError } from "../../shared/api/api-client";
import { LoginPreview, LoginSymbols } from "./LoginPreview";
import "./login.css";

type Credentials = { identifier: string; password: string };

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
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [demo, setDemo] = useState<Credentials | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [manual, setManual] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<{ demoCredentials: Credentials | null }>("/auth/demo-accounts", {
      signal: controller.signal,
    })
      .then(({ demoCredentials }) => {
        setDemo(demoCredentials);
        setIdentifier(demoCredentials?.identifier ?? "");
        setPassword(demoCredentials?.password ?? "");
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (e instanceof ApiError && e.status === 404) setManual(true);
        else
          setError(
            "Demo account could not be loaded. Enter your username/email and password, or reload.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  if (auth.status === "restoring") {
    return (
      <main className="login" role="status" aria-live="polite">
        Restoring your workspace session…
      </main>
    );
  }

  if (auth.session) return <Navigate to={returnTo} replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const credential = manual
        ? token.trim()
        : (
            await api<{ accessToken: string }>("/auth/login", {
              method: "POST",
              body: JSON.stringify({ identifier, password }),
            })
          ).accessToken;
      await auth.login(credential);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign in failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-page">
      <LoginSymbols />
      <section className="left" aria-label="DevFlow AI sign in">
        <a className="brand" href="/login" aria-label="DevFlow AI home">
          <span className="brandmark" aria-hidden="true">
            D
          </span>
          <span>
            <span className="brand-name">
              DevFlow <span>AI</span>
            </span>
            <span className="brand-caption">Enterprise Service Desk</span>
          </span>
        </a>
        <div className="login-shell">
          <h1>
            Welcome back<span style={{ color: "#2c65be" }}>.</span>
          </h1>
          <p className="subtitle">
            Request, review, and approve in one workspace.
          </p>
          <form onSubmit={submit} aria-busy={pending || loading}>
            {auth.status === "error" && (
              <div className="login-error" role="alert">
                <p>{auth.restoreError}</p>
                <button
                  className="text-button"
                  type="button"
                  onClick={auth.retryRestore}
                >
                  Retry saved session
                </button>
              </div>
            )}
            {manual ? (
              <div className="fgroup">
                <label className="flabel" htmlFor="session-token">
                  Session token
                </label>
                <input
                  className="account-input"
                  id="session-token"
                  type="password"
                  autoComplete="off"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Enter your workspace token"
                  required
                  disabled={pending}
                />
              </div>
            ) : (
              <>
                <div className="fgroup">
                  <label className="flabel" htmlFor="username">
                    Username or email
                  </label>
                  <div className="field">
                    <svg className="input-icon" aria-hidden="true">
                      <use href="#ic-mail" />
                    </svg>
                    <input
                      id="username"
                      name="username"
                      type="text"
                      autoComplete="username"
                      spellCheck={false}
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="Enter your username or email"
                      required
                      disabled={pending || loading}
                    />
                  </div>
                </div>
                <div className="fgroup">
                  <label className="flabel" htmlFor="password">
                    Password
                  </label>
                  <div className="field has-toggle">
                    <svg className="input-icon" aria-hidden="true">
                      <use href="#ic-lock" />
                    </svg>
                    <input
                      id="password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      required
                      disabled={pending || loading}
                    />
                    <button
                      className="eye"
                      type="button"
                      aria-label={
                        showPassword ? "Hide password" : "Show password"
                      }
                      aria-pressed={showPassword}
                      onClick={() => setShowPassword(!showPassword)}
                      disabled={pending || loading}
                    >
                      <svg aria-hidden="true">
                        <use href={showPassword ? "#ic-eyeoff" : "#ic-eye"} />
                      </svg>
                    </button>
                  </div>
                </div>
                {demo && (
                  <p className="account-caption">
                    Demo credentials are prefilled. You can sign in directly.
                  </p>
                )}
              </>
            )}
            {loading && <p role="status">Loading demo account…</p>}
            {error && (
              <p className="login-error" role="alert">
                {error}
              </p>
            )}
            <button
              type="submit"
              className="primary"
              disabled={
                pending ||
                loading ||
                !(manual ? token.trim() : identifier.trim() && password)
              }
            >
              {pending ? "Signing in…" : "Sign in to workspace"}{" "}
              <span aria-hidden="true">→</span>
            </button>
          </form>
          {!loading &&
            demo &&
            (identifier !== demo.identifier || password !== demo.password) && (
              <button
                className="text-button account-toggle"
                type="button"
                disabled={pending}
                onClick={() => {
                  setIdentifier(demo.identifier);
                  setPassword(demo.password);
                  setError("");
                }}
              >
                Reset demo account
              </button>
            )}
          {!loading && !demo && (
            <button
              className="text-button account-toggle"
              type="button"
              disabled={pending}
              onClick={() => {
                setManual(!manual);
                setError("");
              }}
            >
              {manual ? "Use username and password" : "Use session token"}
            </button>
          )}
        </div>
        <footer className="foot">
          <span>© 2026 DevFlow AI · Engineering operations</span>
        </footer>
      </section>
      <LoginPreview />
    </main>
  );
}
