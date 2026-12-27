import { useEffect, useId, useRef, type ReactNode } from "react";

export function Badge({
  children,
  color,
}: {
  children: ReactNode;
  color?: string;
}) {
  const status = String(children);
  const tone =
    color ??
    (/Approved|Published|Resolved|Closed|Completed|Succeeded|Executed/i.test(
      status,
    )
      ? "green"
      : /Rejected|Failed|Blocked/i.test(status)
        ? "red"
        : /Waiting|Pending|Draft|Review/i.test(status)
          ? "amber"
          : "blue");
  return <span className={`pill ${tone}`}>{children}</span>;
}
export function PageTitle({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className="pagehead">
      <div>
        <h1>{title}</h1>
        {subtitle && <div className="subtitle">{subtitle}</div>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}
export function Kpi({
  label,
  value,
  description,
}: {
  label: string;
  value: number;
  description?: string;
}) {
  return (
    <div className="kpi">
      <div className="label">{label}</div>
      <div className="big">{value}</div>
      {description && <div className="desc">{description}</div>}
    </div>
  );
}
export function Card({
  title,
  badge,
  children,
  className = "",
  large = false,
}: {
  title?: string;
  badge?: ReactNode;
  children: ReactNode;
  className?: string;
  large?: boolean;
}) {
  return (
    <section className={`card ${large ? "pad-lg" : "pad"} ${className}`}>
      {title && (
        <div className="sectiontitle">
          <h2>{title}</h2>
          {badge}
        </div>
      )}
      {children}
    </section>
  );
}
export function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <>
      {rows.map(([label, value]) => (
        <div className="textline" key={label}>
          <div className="muted small">{label}</div>
          <b>{value}</b>
        </div>
      ))}
    </>
  );
}
export function Modal({
  title,
  children,
  footer,
  onClose,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const elements = () => [
      ...(dialog.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
      ) ?? []),
    ];
    (
      elements().find((el) => el.matches("input,textarea")) ??
      elements()[0] ??
      dialog.current
    )?.focus();
    function keydown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key === "Tab") {
        const controls = elements(),
          first = controls[0],
          last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    }
    document.addEventListener("keydown", keydown);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", keydown);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="modalback"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        ref={dialog}
      >
        <div className="modalhead">
          <h2 id={id}>{title}</h2>
          <button
            className="btn tiny"
            aria-label="Close dialog"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
        <div className="modalbody">{children}</div>
        <div className="modalfoot">
          {footer ?? (
            <button className="btn" onClick={onClose}>
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
export const icons: Record<string, ReactNode> = {
  copilot: (
    <>
      <path d="M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9L12 2Z" />
      <path d="M19 18l.7 1.8L21.5 20.5l-1.8.7L19 23l-.7-1.8-1.8-.7 1.8-.7L19 18Z" />
    </>
  ),
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="8" rx="1" />
      <rect x="14" y="3" width="7" height="5" rx="1" />
      <rect x="14" y="12" width="7" height="9" rx="1" />
      <rect x="3" y="15" width="7" height="6" rx="1" />
    </>
  ),
  tickets: (
    <>
      <path d="M5 4h14v16H5z" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  ticket: (
    <>
      <path d="M7 3h7l4 4v14H7z" />
      <path d="M14 3v5h5M10 12h6M10 16h4" />
    </>
  ),
  approvals: <path d="M20 6 9 17l-5-5" />,
  templates: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="1" />
      <rect x="13" y="3" width="8" height="8" rx="1" />
      <rect x="3" y="13" width="8" height="8" rx="1" />
      <rect x="13" y="13" width="8" height="8" rx="1" />
    </>
  ),
  designer: (
    <>
      <circle cx="6" cy="6" r="2" />
      <circle cx="18" cy="7" r="2" />
      <circle cx="10" cy="18" r="2" />
      <path d="m8 7 8 0M7 8l2 8m8-7-6 8" />
    </>
  ),
  runtime: (
    <>
      <path d="m8 5 11 7-11 7z" />
      <path d="M4 4v16" />
    </>
  ),
  knowledge: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5M8 10.5h5" />
    </>
  ),
  sources: (
    <>
      <ellipse cx="12" cy="5" rx="9" ry="3" />
      <path d="M3 5v7c0 2 4 3 9 3s9-1 9-3V5M3 12v7c0 2 4 3 9 3s9-1 9-3v-7" />
    </>
  ),
  jira: <path d="M12 3 3 12l9 9 9-9zM8 16l8-8" />,
  audit: <path d="M4 4h16v16H4zM8 8h8M8 12h8M8 16h5" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2" />
    </>
  ),
};
export function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {icons[name]}
    </svg>
  );
}
