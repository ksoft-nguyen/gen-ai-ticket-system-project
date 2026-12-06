export function CopilotWelcome({
  projectKey,
  onPrompt,
  disabled,
}: {
  projectKey: string;
  onPrompt: (text: string) => void;
  disabled: boolean;
}) {
  const prompts =
    projectKey === "CITY"
      ? [
          [
            "Investigate duplicate assignments",
            "Why can RabbitMQ retries cause duplicate assignments?",
            "Troubleshooting",
          ],
          [
            "Track a ticket",
            "What is the status of DEF-2095?",
            "Ticket tracking",
          ],
          [
            "Prepare an engineering request",
            "Create a ticket for repeated workflow assignment records",
            "Service request",
          ],
          [
            "Engineering guidance",
            "How should I document a workflow incident?",
            "Knowledge",
          ],
        ]
      : [
          [
            "Investigate a failed deployment",
            "Why do Payment API pods restart after the UAT rollout?",
            "Troubleshooting",
          ],
          [
            "Prepare an engineering request",
            "Create a ticket for a Jenkins deployment failure",
            "Service request",
          ],
          [
            "Check a ticket status",
            "What is the status of INC-1041?",
            "Ticket tracking",
          ],
          [
            "Request repository access",
            "How do I request read-only GitHub access?",
            "Access policy",
          ],
        ];
  return (
    <div className="cp-empty">
      <div className="cp-empty-icon" aria-hidden="true">
        ✦
      </div>
      <h2 className="cp-welcome-title">
        How can I help with your engineering work?
      </h2>
      <p
        className="muted"
        style={{ fontSize: 13, maxWidth: 510, margin: "auto" }}
      >
        Find a runbook, track a ticket or prepare a request.
      </p>
      <div className="cp-suggestions">
        {prompts.map(([label, text]) => (
          <button
            className="cp-prompt"
            key={label}
            onClick={() => onPrompt(text!)}
            disabled={disabled}
          >
            <strong>{label}</strong>
            <span style={{ fontSize: 11, color: "#63748a" }}>{text} ↗</span>
          </button>
        ))}
      </div>
    </div>
  );
}
