import { useState } from "react";
import { Link } from "react-router-dom";
import { Card, Badge } from "../components";
import { useLiveWorkspace, useResource, Resource } from "./context";
import { type Command, type Row } from "./client";
import {
  CommandForm,
  ActionButton,
  Details,
  row,
  list,
  items,
  key,
  str,
  type Field,
} from "./ui";

function PayloadForm({
  input,
  kind,
  catalog,
  initial = {},
  onDone,
}: {
  input: Command;
  kind: string;
  catalog: Row;
  initial?: Row;
  onDone?: () => void;
}) {
  const apps = list(catalog.applications),
    assets = list(catalog.assets).filter(
      (a) => a.status === "AVAILABLE" || a.id === initial.assetId,
    );
  const first =
    apps.find((a) => a.id === initial.applicationId) ?? apps[0] ?? {};
  const access = kind === "APPLICATION_ACCESS";
  const fields: Field[] = access
    ? [
        {
          name: "applicationId",
          label: "Application",
          kind: "select",
          options: apps,
          required: true,
          value: initial.applicationId ?? first.id,
        },
        {
          name: "accessRole",
          label: "Application permission",
          required: true,
          value:
            initial.accessRole ??
            (first.allowedRoles as string[] | undefined)?.[0],
        },
        {
          name: "scope",
          label: "Access scope",
          required: true,
          value:
            initial.scope ?? (first.allowedScopes as string[] | undefined)?.[0],
        },
      ]
    : [
        {
          name: "assetId",
          label: "Available device",
          kind: "select",
          options: assets.map((a) => ({ ...a, name: a.model })),
          required: true,
          value: initial.assetId ?? assets[0]?.id,
        },
      ];
  return (
    <CommandForm
      title={
        input.operation === "requestCreate"
          ? "Prepare demo action"
          : "Revise demo action"
      }
      input={input}
      fields={[
        ...fields,
        {
          name: "durationDays",
          label: "Duration (days)",
          kind: "number",
          required: true,
          value: initial.durationDays ?? 7,
        },
        {
          name: "justification",
          label: "Business justification",
          kind: "textarea",
          required: true,
          value: initial.justification ?? "",
        },
      ]}
      build={(values) => ({
        kind,
        ...values,
        durationDays: Number(values.durationDays),
      })}
      onDone={onDone}
      submit="Save draft for review"
    />
  );
}

function ActionReview({
  action,
  ticket,
  catalog,
}: {
  action: Row;
  ticket: Row;
  catalog: Row;
}) {
  const [editing, setEditing] = useState(false),
    [confirmed, setConfirmed] = useState(false);
  const revision = row(action.revision),
    capabilities = row(action.capabilities),
    payload = row(revision.exactPayload),
    params = { requestActionId: key(action) };
  const decision = {
    expectedVersion: action.version,
    expectedPayloadHash: revision.payloadHash,
    confirmExactPayload: true,
  };
  return (
    <article
      className="card request-action-card"
      aria-label="Demo request action"
    >
      <h3>
        {action.kind === "APPLICATION_ACCESS"
          ? "Application access"
          : "Device allocation"}{" "}
        <Badge>{str(action.state)}</Badge>
      </h3>
      <p>
        This action changes demo records only. The beneficiary is the ticket
        requester. A different authorized person must approve this exact
        revision.
      </p>
      <Details value={payload} />
      {editing ? (
        <PayloadForm
          input={{
            operation: "requestRevise",
            params,
            version: action.version,
          }}
          kind={str(ticket.type)}
          catalog={catalog}
          initial={payload}
          onDone={() => setEditing(false)}
        />
      ) : (
        capabilities.canEdit === true && (
          <button className="btn" onClick={() => setEditing(true)}>
            Revise payload
          </button>
        )
      )}
      {capabilities.canSubmit === true && (
        <ActionButton
          input={{
            operation: "requestSubmit",
            params,
            version: action.version,
          }}
        >
          Request independent approval
        </ActionButton>
      )}
      {capabilities.canDecide === true && (
        <>
          <label className="api-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I reviewed the beneficiary, resource, scope and duration shown
            above.
          </label>
          <ActionButton
            disabled={!confirmed}
            input={{
              operation: "requestDecide",
              params,
              body: {
                ...decision,
                decision: "APPROVE",
                feedback: "Reviewed the exact demo action payload",
              },
            }}
          >
            Approve exact action
          </ActionButton>
          <CommandForm
            title="Reject action"
            input={{ operation: "requestDecide", params }}
            fields={[
              {
                name: "feedback",
                label: "Rejection reason",
                kind: "textarea",
                required: true,
              },
            ]}
            build={(values) => ({
              ...decision,
              decision: "REJECT",
              feedback: values.feedback,
            })}
            submit="Reject action"
          />
        </>
      )}
      {action.state === "PENDING_APPROVAL" &&
        capabilities.canDecide !== true && (
          <p>Waiting for an independent authorized approver.</p>
        )}
      {capabilities.canExecute === true && (
        <ActionButton
          input={{
            operation: "requestExecute",
            params,
            body: { expectedPayloadHash: revision.payloadHash },
          }}
        >
          Execute approved demo action
        </ActionButton>
      )}
      {Boolean(action.approval) && (
        <Details value={{ approval: action.approval }} />
      )}
      {Boolean(action.execution) && (
        <Details value={{ execution: action.execution }} />
      )}
    </article>
  );
}

export function RequestActions({ ticket }: { ticket: Row }) {
  const { projectId } = useLiveWorkspace();
  const catalog = useResource("requestCatalog", { projectId }),
    actions = useResource("requestActions", { ticketId: key(ticket) });
  return (
    <Card title="Access and device actions" badge={<Badge>SIMULATED</Badge>}>
      <p>
        Prepare a specific action, request independent approval, then let
        assigned support execute it in the demo database.
      </p>
      <Resource query={catalog}>
        {(data) => (
          <>
            {items(actions.data).map((action) => (
              <ActionReview
                key={str(row(action.revision).id)}
                action={action}
                ticket={ticket}
                catalog={data}
              />
            ))}
            {row(ticket.capabilities).canPrepareRequestAction === true && (
              <Resource query={actions}>
                {() => (
                  <PayloadForm
                    input={{
                      operation: "requestCreate",
                      params: { ticketId: key(ticket) },
                    }}
                    kind={str(ticket.type)}
                    catalog={data}
                  />
                )}
              </Resource>
            )}
          </>
        )}
      </Resource>
    </Card>
  );
}

export function RequestApprovalQueue() {
  const { projectId } = useLiveWorkspace();
  const query = useResource("projectRequestActions", { projectId });
  return (
    <Card title="Access and device approvals" badge={<Badge>SIMULATED</Badge>}>
      <Resource query={query}>
        {(data) => {
          const pending = items(data).filter(
            (a) => a.state === "PENDING_APPROVAL",
          );
          return pending.length ? (
            <ul>
              {pending.map((a) => (
                <li key={key(a)}>
                  <Link to={"/tickets/" + str(a.ticketId)}>
                    {a.kind === "APPLICATION_ACCESS"
                      ? "Application access"
                      : "Device allocation"}{" "}
                    · Open exact action for review
                  </Link>
                  {row(a.capabilities).canDecide !== true &&
                    " · Awaiting another authorized approver"}
                </li>
              ))}
            </ul>
          ) : (
            <p>No access or device actions are awaiting approval.</p>
          );
        }}
      </Resource>
    </Card>
  );
}
