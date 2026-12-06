import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Modal } from "./components";
import { record, type Ticket } from "./model";
import { useWorkspace } from "./WorkspaceProvider";

export function CreateTicketDialog({ onClose }: { onClose: () => void }) {
  const { db, update, notify } = useWorkspace(),
    navigate = useNavigate();
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget),
      value = (key: string) => String(form.get(key) ?? "").trim();
    if (!value("title") || value("description").length < 18) {
      setError("Provide a title and at least 18 characters of description.");
      return;
    }
    const type = value("type"),
      template =
        type === "APPLICATION_ACCESS"
          ? "tpl-access"
          : type === "DEVICE_PROVISIONING"
            ? "tpl-device"
            : "tpl-cicd";
    const id = `${type === "SOFTWARE_SUPPORT" ? "INC" : "REQ"}-${Math.max(3000, ...db.tickets.map((t) => Number(t.id.split("-")[1]) || 0)) + 1}`;
    const service = value("service") || "Unspecified service",
      description = value("description"),
      expected =
        value("expected") ||
        "Follow the approved support process and restore the expected operation.";
    const created = new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "short",
      day: "2-digit",
      timeZone: "Asia/Ho_Chi_Minh",
    }).format(new Date());
    const ticket: Ticket = {
      id,
      project: db.project,
      type,
      title: value("title"),
      requester: "Demo User",
      assignee:
        type === "SOFTWARE_SUPPORT"
          ? "Platform Support"
          : type === "APPLICATION_ACCESS"
            ? "Identity & Access"
            : "Engineering Asset Desk",
      priority: "P3",
      status: "Open",
      created,
      description,
      template,
      runId: null,
      tags: ["New"],
      events: ["Ticket created by Demo User"],
      service,
      component: service,
      environment: value("environment"),
      impact:
        value("impact") ||
        "The requester needs assistance to continue assigned engineering work.",
      urgency: "Not assessed",
      affected: "Pending confirmation",
      firstSeen: created,
      slaDue: "Pending policy calculation",
      sourceRef: "Self-service request",
      version: "Not specified",
      expected,
      actual: value("actual") || description,
      reproduction: [
        "Confirm the affected service and expected behaviour.",
        "Attach logs or screenshots, if available.",
      ],
      evidence: [],
      analysis: {
        classification: type.replaceAll("_", " "),
        hypotheses: ["AI analysis has not run; do not assume a cause."],
        risks: ["No evidence has yet been verified."],
        nextActions: [
          "Request any missing context.",
          "Run the authorised triage workflow.",
        ],
        missing: ["Verified source evidence"],
      },
      acceptance: [
        "Evidence is verified before conclusions are approved.",
        "Workflow review is recorded.",
        "Sensitive changes require explicit approval.",
      ],
      related: [],
      timeline: [
        {
          time: created,
          actor: "Demo User",
          event: "Ticket created",
          details: "Pending initial triage.",
        },
      ],
      approval: { status: "Not requested", owner: "Per workflow", reason: "" },
    };
    update((d) => {
      d.tickets.unshift(ticket);
      record(d, "Created ticket", id, "Open");
    });
    onClose();
    navigate(`/tickets/${id}`);
    notify("Ticket created in browser demo");
  }
  return (
    <Modal
      title="Create Engineering Ticket"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" type="submit" form="create-ticket">
            Create Ticket
          </button>
        </>
      }
    >
      <form id="create-ticket" onSubmit={submit}>
        <div className="field">
          <label htmlFor="new-type">Service category</label>
          <select id="new-type" name="type" className="select">
            <option value="SOFTWARE_SUPPORT">Software & DevOps Support</option>
            <option value="APPLICATION_ACCESS">
              Engineering Application Access
            </option>
            <option value="DEVICE_PROVISIONING">
              Engineering Device Provisioning
            </option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="new-title">Issue title</label>
          <input
            id="new-title"
            name="title"
            className="input"
            placeholder="e.g. Docker build fails for Payment API"
            required
            maxLength={200}
          />
        </div>
        <div className="field">
          <label htmlFor="new-description">Business description</label>
          <textarea
            id="new-description"
            name="description"
            className="textarea"
            rows={5}
            placeholder="Describe the issue, environment, symptoms and expected result in plain language."
            required
            minLength={18}
            maxLength={10000}
          />
        </div>
        <div className="grid grid-2">
          <div className="field">
            <label htmlFor="new-service">Affected service</label>
            <input
              id="new-service"
              name="service"
              className="input"
              placeholder="e.g. payment-api"
            />
          </div>
          <div className="field">
            <label htmlFor="new-environment">Environment</label>
            <select id="new-environment" name="environment" className="select">
              {[
                "UAT",
                "DEV",
                "CI / Build",
                "Production",
                "Office / Assets",
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="new-impact">Business impact</label>
          <input
            id="new-impact"
            name="impact"
            className="input"
            placeholder="e.g. QA regression cannot continue"
          />
        </div>
        <div className="grid grid-2">
          <div className="field">
            <label htmlFor="new-expected">Expected behaviour</label>
            <textarea
              id="new-expected"
              name="expected"
              className="textarea"
              rows={3}
              placeholder="What should happen?"
            />
          </div>
          <div className="field">
            <label htmlFor="new-actual">Actual result</label>
            <textarea
              id="new-actual"
              name="actual"
              className="textarea"
              rows={3}
              placeholder="What is happening instead?"
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="new-project">Assigned project</label>
          <input
            id="new-project"
            className="input"
            value={
              db.project === "PAY" ? "Payments Engineering" : "CityOS SDLC"
            }
            disabled
          />
          <small>
            A published workflow is automatically attached by category.
          </small>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="info">
          Demo note: The generated ticket stays in your browser and can start a
          synthetic reviewable workflow.
        </div>
      </form>
    </Modal>
  );
}
