import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../../app/providers/AuthProvider";
import { api, ApiError } from "../../shared/api/api-client";
import { LoginPreview, LoginSymbols } from "./LoginPreview";
import "./login.css";

type Account = { id: string; displayName: string; role: "USER" };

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
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState("");
  const [loading, setLoading] = useState(true);
  const [manual, setManual] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<{ accounts: Account[] }>("/auth/demo-accounts", {
      signal: controller.signal,
    })
      .then(({ accounts: available }) => {
        setAccounts(available);
        setAccountId(available[0]?.id ?? "");
        setManual(!available.length);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setManual(true);
        if (!(e instanceof ApiError && e.status === 404))
          setError(
            "Accounts could not be loaded. Use a workspace session token or reload.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  if (auth.session) return <Navigate to={returnTo} replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const credential = manual
        ? token.trim()
        : (
            await api<{ accessToken: string }>("/auth/demo-session", {
              method: "POST",
              body: JSON.stringify({ accountId }),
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
            {loading ? (
              <p role="status">Loading available accounts…</p>
            ) : manual ? (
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
              <div className="fgroup">
                <label className="flabel" htmlFor="account">
                  Available account
                </label>
                <select
                  className="account-input"
                  id="account"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  disabled={pending}
                  required
                >
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.displayName} · User
                    </option>
                  ))}
                </select>
                <p className="account-caption">
                  All accounts can submit requests and approve reviews.
                </p>
              </div>
            )}
            {error && (
              <p className="login-error" role="alert">
                {error}
              </p>
            )}
            <button
              type="submit"
              className="primary"
              disabled={
                pending || loading || !(manual ? token.trim() : accountId)
              }
            >
              {pending ? "Signing in…" : "Sign in to workspace"}{" "}
              <span aria-hidden="true">→</span>
            </button>
          </form>
          {!loading && accounts.length > 0 && (
            <button
              className="text-button account-toggle"
              type="button"
              disabled={pending}
              onClick={() => {
                setManual(!manual);
                setError("");
              }}
            >
              {manual ? "Use available account" : "Use session token"}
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
