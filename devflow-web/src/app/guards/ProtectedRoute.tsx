import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../providers/AuthProvider";
export function ProtectedRoute() {
  const location = useLocation();
  const auth = useAuth();
  if (auth.status === "restoring") {
    return (
      <main className="login" role="status" aria-live="polite">
        Restoring your workspace session…
      </main>
    );
  }
  if (auth.status === "error") {
    return (
      <main className="login">
        <h1>Unable to verify your session</h1>
        <p role="alert">{auth.restoreError}</p>
        <button className="btn" type="button" onClick={auth.retryRestore}>
          Retry
        </button>{" "}
        <button className="btn" type="button" onClick={auth.logout}>
          Sign in again
        </button>
      </main>
    );
  }
  return auth.session ? (
    <Outlet />
  ) : (
    <Navigate
      to="/login"
      replace
      state={{ from: location.pathname + location.search }}
    />
  );
}
