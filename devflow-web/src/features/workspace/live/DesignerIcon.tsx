export function DesignerIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    plus: <path d="M12 4v16M4 12h16" />,
    refresh: (
      <>
        <path d="M19 8a8 8 0 1 1-6-4" />
        <path d="m15 2 4 3-4 3" />
      </>
    ),
    left: <path d="m15 4-8 8 8 8" />,
    right: <path d="m9 4 8 8-8 8" />,
    edit: (
      <>
        <path d="m4 16 12-12 4 4L8 20H4zM14 6l4 4" />
      </>
    ),
    settings: (
      <>
        <path d="m9 3-1 3-3 1 1 3-2 2 2 2-1 3 3 1 1 3h6l1-3 3-1-1-3 2-2-2-2 1-3-3-1-1-3z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
    trash: (
      <>
        <path d="M5 6h14M9 6V3h6v3M7 6l1 15h8l1-15M10 9v8M14 9v8" />
      </>
    ),
    play: <path d="m7 4 13 8-13 8z" fill="currentColor" stroke="none" />,
    power: (
      <>
        <path d="M12 3v9M7 5a9 9 0 1 0 10 0" />
      </>
    ),
    history: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 6v6l4 3" />
      </>
    ),
    export: (
      <>
        <path d="M12 2v13m-5-5 5 5 5-5M4 15v6h16v-6" />
      </>
    ),
    import: (
      <>
        <path d="M7 3h8l5 5v13H7zM15 3v6h5M2 13h11m-4-4 4 4-4 4" />
      </>
    ),
    events: (
      <>
        <path d="M5 5h14M5 12h14M5 19h14" />
        <path d="M5 3v4M15 10v4M9 17v4" strokeWidth="4" />
      </>
    ),
    properties: (
      <>
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 8h8M8 12h8M8 16h5" />
      </>
    ),
    more: (
      <>
        <circle cx="5" cy="12" r="1" fill="currentColor" />
        <circle cx="12" cy="12" r="1" fill="currentColor" />
        <circle cx="19" cy="12" r="1" fill="currentColor" />
      </>
    ),
    zoomIn: (
      <>
        <circle cx="12" cy="12" r="9" fill="currentColor" stroke="none" />
        <path d="M7 12h10M12 7v10" stroke="white" />
      </>
    ),
    zoomOut: (
      <>
        <circle cx="12" cy="12" r="9" fill="currentColor" stroke="none" />
        <path d="M7 12h10" stroke="white" />
      </>
    ),
    fit: (
      <path d="M9 3H3v6M15 3h6v6M3 15v6h6M21 15v6h-6M3 3l6 6M21 3l-6 6M3 21l6-6M21 21l-6-6" />
    ),
    close: <path d="m5 5 14 14M19 5 5 19" />,
    back: <path d="M20 12H4m7-7-7 7 7 7" />,
  };
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? paths.properties}
    </svg>
  );
}
