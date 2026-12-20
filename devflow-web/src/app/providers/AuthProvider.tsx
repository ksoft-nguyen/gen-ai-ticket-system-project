import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { ApiError, api, setSessionToken } from "../../shared/api/api-client";
import { queryClient } from "./QueryProvider";
const SESSION_TOKEN_KEY = "devflow.session-token";
type Session = {
  userId: string;
  tenantId: string;
  projectIds: string[];
  role: string;
};
type SessionResponse = {
  userId: string;
  tenantId: string;
  projects: { id: string; role: string }[];
};
type AuthStatus = "restoring" | "ready" | "error";
interface Auth {
  session: Session | null;
  status: AuthStatus;
  restoreError: string | null;
  login(token: string): Promise<void>;
  logout(): void;
  retryRestore(): void;
}
const Context = createContext<Auth | null>(null);

function toSession(me: SessionResponse): Session {
  return {
    userId: me.userId,
    tenantId: me.tenantId,
    projectIds: me.projects.map((project) => project.id),
    role: me.projects[0]?.role ?? "",
  };
}

function readStoredToken(): string | null {
  try {
    return window.sessionStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

function clearStoredToken(): void {
  try {
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // Keep logout effective in memory if browser storage is unavailable.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<AuthStatus>(() =>
    readStoredToken() ? "restoring" : "ready",
  );
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const token = readStoredToken();
    if (!token) {
      setSessionToken("");
      return () => controller.abort();
    }

    setSessionToken(token);
    api<SessionResponse>("/me", { signal: controller.signal })
      .then((me) => {
        if (controller.signal.aborted) return;
        setSession(toSession(me));
        setRestoreError(null);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setSession(null);
        setSessionToken("");
        if (error instanceof ApiError && error.status === 401) {
          clearStoredToken();
          setRestoreError(null);
          setStatus("ready");
          return;
        }
        setRestoreError(
          "Could not verify the saved session. Check that the API is available, then retry or sign in again.",
        );
        setStatus("error");
      });

    return () => controller.abort();
  }, [restoreAttempt]);

  async function login(token: string) {
    queryClient.clear();
    clearStoredToken();
    setSession(null);
    setRestoreError(null);
    setSessionToken(token);
    try {
      const me = await api<SessionResponse>("/me");
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
      setSession(toSession(me));
      setStatus("ready");
    } catch (error) {
      setSessionToken("");
      clearStoredToken();
      setSession(null);
      setStatus("ready");
      throw error;
    }
  }
  function logout() {
    setSession(null);
    setSessionToken("");
    clearStoredToken();
    setRestoreError(null);
    setStatus("ready");
    queryClient.clear();
  }
  function retryRestore() {
    setRestoreError(null);
    setStatus("restoring");
    setRestoreAttempt((attempt) => attempt + 1);
  }
  return (
    <Context.Provider
      value={{ session, status, restoreError, login, logout, retryRestore }}
    >
      {children}
    </Context.Provider>
  );
}
export function useAuth(): Auth {
  const auth = useContext(Context);
  if (!auth) throw Error("Auth provider required");
  return auth;
}
