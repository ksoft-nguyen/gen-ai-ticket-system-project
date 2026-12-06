import { createContext, useContext, useState, type ReactNode } from "react";
import { api, setSessionToken } from "../../shared/api/api-client";
import { queryClient } from "./QueryProvider";
type Session = {
  userId: string;
  tenantId: string;
  projectIds: string[];
  role: string;
};
interface Auth {
  session: Session | null;
  login(token: string): Promise<void>;
  logout(): void;
}
const Context = createContext<Auth | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  async function login(token: string) {
    queryClient.clear();
    setSessionToken(token);
    try {
      const me = await api<{
        userId: string;
        tenantId: string;
        projects: { id: string; role: string }[];
      }>("/me");
      setSession({
        userId: me.userId,
        tenantId: me.tenantId,
        projectIds: me.projects.map((p) => p.id),
        role: me.projects[0]?.role ?? "",
      });
    } catch (error) {
      setSessionToken("");
      throw error;
    }
  }
  function logout() {
    setSession(null);
    setSessionToken("");
    queryClient.clear();
  }
  return (
    <Context.Provider value={{ session, login, logout }}>
      {children}
    </Context.Provider>
  );
}
export function useAuth(): Auth {
  const auth = useContext(Context);
  if (!auth) throw Error("Auth provider required");
  return auth;
}
