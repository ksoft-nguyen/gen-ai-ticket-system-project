import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  freshWorkspace,
  loadWorkspace,
  STORAGE_KEY,
  type Workspace,
} from "./model";

type ContextValue = {
  db: Workspace;
  update: (change: (draft: Workspace) => void) => void;
  reset: () => void;
  notify: (message: string) => void;
};
const Context = createContext<ContextValue | null>(null);
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState(loadWorkspace);
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {
      /* The workspace remains usable in memory when storage is unavailable. */
    }
  }, [db]);
  useEffect(() => () => clearTimeout(timer.current), []);
  function notify(value: string) {
    clearTimeout(timer.current);
    setMessage(value);
    timer.current = setTimeout(() => setMessage(""), 4500);
  }
  return (
    <Context.Provider
      value={{
        db,
        update: (change) =>
          setDb((previous) => {
            const draft = structuredClone(previous);
            change(draft);
            return draft;
          }),
        reset: () => setDb(freshWorkspace()),
        notify,
      }}
    >
      {children}
      <div role="status" aria-live="polite">
        {message && <div className="toast">{message}</div>}
      </div>
    </Context.Provider>
  );
}
export function useWorkspace() {
  const context = useContext(Context);
  if (!context) throw new Error("Workspace provider required");
  return context;
}
