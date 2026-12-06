import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageTitle, Card, Badge } from "../components";
import {
  useLiveWorkspace,
  useResource,
  Resource,
  canManage,
  canAdmin,
} from "./context";
import { read, type Row } from "./client";
import {
  Listing,
  Table,
  CommandForm,
  ActionButton,
  Details,
  Job,
  column,
  statusColumn,
  useDialog,
  row,
  list,
  items,
  key,
  str,
} from "./ui";
export function Jira() {
  const { projectId, role } = useLiveWorkspace(),
    [draftId, setDraftId] = useState(""),
    dialog = useDialog(),
    connectors = useResource("connectors", { projectId });
  return (
    <>
      <PageTitle title="Jira MCP Integration">
        {canManage(role) && (
          <button
            className="btn primary"
            onClick={() =>
              dialog.open(
                "Create Jira draft",
                <DraftCreator
                  onDone={(r) => {
                    setDraftId(key(r));
                    dialog.close();
                  }}
                />,
              )
            }
          >
            Create Jira draft
          </button>
        )}
      </PageTitle>
      <div className="grid knowledge-columns">
        <div className="grid">
          <Card
            title="Jira Draft Queue"
            large
            badge={<Badge color="purple">Review before write</Badge>}
          >
            <Listing
              operation="drafts"
              params={{ projectId }}
              columns={[
                column("ticketId", "Ticket"),
                statusColumn,
                column("updatedAt", "Updated"),
                {
                  label: "Draft",
                  render: (d) => (
                    <button className="btn" onClick={() => setDraftId(key(d))}>
                      Inspect draft
                    </button>
                  ),
                },
              ]}
            />
          </Card>
          {draftId && <DraftDetail key={draftId} id={draftId} />}
        </div>
        <div className="grid">
          <Card title="Connector" large>
            <Resource query={connectors}>
              {(data) =>
                items(data).filter((c) => str(c.provider) === "JIRA").length ? (
                  items(data)
                    .filter((c) => str(c.provider) === "JIRA")
                    .map((c) => (
                      <Details
                        key={key(c)}
                        value={{
                          provider: c.provider,
                          mode: c.mode,
                          ...(c.status !== c.mode ? { status: c.status } : {}),
                        }}
                      />
                    ))
                ) : (
                  <div className="mutedbox">
                    No Jira connector is configured for this project.
                  </div>
                )
              }
            </Resource>
          </Card>
        </div>
      </div>{" "}
      {dialog.element}
    </>
  );
}
function DraftCreator({ onDone }: { onDone: (r: Row) => void }) {
  const { projectId } = useLiveWorkspace(),
    tickets = useResource("tickets", { projectId }, { limit: 100 }),
    [ticketId, setTicketId] = useState("");
  const ticket = useResource(
      "ticketDetail",
      { projectId, ticketId },
      {},
      !!ticketId,
    ),
    steps = list(row(ticket.data?.workflow).steps),
    ids = steps.flatMap((s) =>
      list(s.attempts)
        .filter((a) => a.state === "APPROVED")
        .map(key),
    );
  const artifacts = useQuery({
    queryKey: ["workspace", "approved-artifacts", ticketId, ids],
    enabled: !!ticketId,
    queryFn: async () =>
      (
        await Promise.all(
          ids.map((attemptId) => read("attempt", { attemptId })),
        )
      ).flatMap((a) => list(a.artifacts)),
    retry: false,
  });
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <>
      <label>
        Source ticket
        <select
          className="select"
          value={ticketId}
          onChange={(e) => {
            setTicketId(e.target.value);
            setSelected([]);
          }}
        >
          <option value="">Choose a ticket</option>
          {items(tickets.data).map((t) => (
            <option key={key(t)} value={key(t)}>
              {str(t.ticketKey)} · {str(t.title)}
            </option>
          ))}
        </select>
      </label>
      {ticketId && (
        <>
          <Resource
            query={
              artifacts.isPending
                ? { ...artifacts, data: undefined }
                : { ...artifacts, data: { items: artifacts.data } }
            }
          >
            {(d) => (
              <>
                <h3>Approved artifacts</h3>
                {items(d).map((a) => (
                  <label className="api-check" key={key(a)}>
                    <input
                      type="checkbox"
                      checked={selected.includes(key(a))}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, key(a)]
                            : selected.filter((v) => v !== key(a)),
                        )
                      }
                    />
                    {str(a.kind)} · {str(a.contentHash)}
                  </label>
                ))}
                {!items(d).length && (
                  <p>
                    Approve a workflow attempt before drafting a Jira issue.
                  </p>
                )}
              </>
            )}
          </Resource>
          <CommandForm
            key={ticketId}
            title="Create Jira draft"
            input={{ operation: "createDraft", params: { ticketId } }}
            canSubmit={selected.length > 0}
            fields={[
              {
                name: "connectorId",
                label: "Jira connector",
                kind: "select",
                options: list(ticket.data?.jiraConnectors),
                required: true,
              },
              {
                name: "issueType",
                label: "Issue type",
                kind: "select",
                options: ["Task", "Bug", "Story"],
                required: true,
                value: "Bug",
              },
              {
                name: "title",
                label: "Issue title",
                required: true,
                value: ticket.data?.title,
              },
              {
                name: "description",
                label: "Issue description",
                kind: "textarea",
                required: true,
                value: ticket.data?.description,
              },
            ]}
            build={(v) => ({ ...v, artifactIds: selected })}
            onDone={onDone}
          />
        </>
      )}
    </>
  );
}
function DraftDetail({ id }: { id: string }) {
  const query = useResource("draft", { draftId: id }),
    dialog = useDialog(),
    [actionId, setActionId] = useState("");
  return (
    <Resource query={query}>
      {(d) => {
        const current =
            list(d.revisions).find((r) => key(r) === d.currentRevisionId) ?? {},
          payload = row(current.exactPayload);
        return (
          <Card title="Exact Jira draft revisions">
            <Table
              rows={list(d.revisions)}
              columns={[
                column("revision", "Revision"),
                column("payloadHash", "Payload hash"),
                {
                  label: "Exact payload",
                  render: (r) => (
                    <details>
                      <summary>Inspect payload</summary>
                      <Details value={r.exactPayload} />
                    </details>
                  ),
                },
              ]}
            />
            <div className="actions">
              <button
                className="btn"
                disabled={["EXECUTING", "EXECUTED"].includes(str(d.status))}
                onClick={() =>
                  dialog.open(
                    "Revise Jira draft",
                    <CommandForm
                      title="Revise Jira draft"
                      input={{
                        operation: "reviseDraft",
                        params: { draftId: id },
                        version: d.version,
                      }}
                      fields={[
                        {
                          name: "title",
                          label: "Issue title",
                          required: true,
                          value: payload.title,
                        },
                        {
                          name: "description",
                          label: "Issue description",
                          kind: "textarea",
                          required: true,
                          value: payload.description,
                        },
                        {
                          name: "issueType",
                          label: "Issue type",
                          kind: "select",
                          options: ["Task", "Bug", "Story"],
                          required: true,
                          value: payload.issueType,
                        },
                      ]}
                      onDone={dialog.close}
                    />,
                  )
                }
              >
                Create new revision
              </button>
              <ActionButton
                input={{
                  operation: "reviewDraft",
                  params: { revisionId: key(current) },
                }}
                disabled={!key(current) || d.status !== "DRAFT"}
                onDone={(r) =>
                  dialog.open(
                    "Jira approval requested",
                    <Link to={"/approvals/" + key(r)}>
                      Open exact payload review
                    </Link>,
                  )
                }
              >
                Request approval
              </ActionButton>
            </div>
            <Table
              rows={list(d.actions)}
              columns={[
                column("executionMode", "Mode"),
                statusColumn,
                column("externalIssueKey", "External issue"),
                {
                  label: "Ledger",
                  render: (r) => (
                    <button className="btn" onClick={() => setActionId(key(r))}>
                      Inspect external action
                    </button>
                  ),
                },
              ]}
            />
            <Table
              rows={list(d.reviewRequests)}
              columns={[
                statusColumn,
                {
                  label: "Review",
                  render: (r) => (
                    <Link to={"/approvals/" + key(r)}>
                      Open approval package
                    </Link>
                  ),
                },
              ]}
            />
            {actionId && <ExternalAction id={actionId} />}
            {dialog.element}
          </Card>
        );
      }}
    </Resource>
  );
}
function ExternalAction({ id }: { id: string }) {
  const q = useResource("action", { actionId: id });
  return (
    <Resource query={q}>
      {(d) => (
        <>
          <Details value={d} />
          <CommandForm
            title="Reconcile external action"
            input={{ operation: "reconcile", params: { actionId: id } }}
            fields={[
              {
                name: "reason",
                label: "Reconciliation reason",
                kind: "textarea",
                required: true,
              },
              {
                name: "externalIssueKey",
                label: "External issue key (if known)",
              },
            ]}
            submit="Request reconciliation"
          />
        </>
      )}
    </Resource>
  );
}
export function Audit() {
  const { projectId } = useLiveWorkspace(),
    [filters, setFilters] = useState({
      action: "",
      actorId: "",
      subjectId: "",
    }),
    [jobId, setJobId] = useState("");
  return (
    <>
      <PageTitle title="Audit & Workflow History">
        <ActionButton
          input={{ operation: "auditExport", params: { projectId } }}
          onDone={(r) => setJobId(key(r))}
        >
          Export audit CSV
        </ActionButton>
      </PageTitle>
      <div className="filters">
        {Object.entries(filters).map(([name, v]) => (
          <label key={name}>
            {name === "actorId"
              ? "Actor"
              : name === "subjectId"
                ? "Object ID"
                : "Action"}
            <input
              className="input"
              value={v}
              onChange={(e) =>
                setFilters({ ...filters, [name]: e.target.value })
              }
            />
          </label>
        ))}
      </div>
      <Card>
        <Listing
          key={JSON.stringify(filters)}
          operation="audit"
          params={{ projectId }}
          query={filters}
          columns={[
            column("createdAt", "Time"),
            column("actorId", "Actor"),
            column("action", "Action"),
            column("objectId", "Object"),
            column("correlationId", "Correlation"),
          ]}
        />
      </Card>
      {jobId && <Job projectId={projectId} jobId={jobId} />}
    </>
  );
}
export function Settings() {
  const { project, projectId, role } = useLiveWorkspace();
  const [section, setSection] = useState("general");
  const memberships = useResource(
    "memberships",
    { projectId },
    { limit: 100 },
    ["ADMIN", "TECH_LEAD"].includes(role),
  );
  const teams = useResource("teams", { projectId }, { limit: 100 });
  const dialog = useDialog();
  const sections = [
    ["general", "General"],
    ...(["ADMIN", "TECH_LEAD"].includes(role) ? [["members", "Members"]] : []),
    ["teams", "Teams"],
    ...(canAdmin(role) ? [["connectors", "Connectors"]] : []),
  ];
  const permissions = [
    ["Requester", "Submit requests and view your tickets."],
    ["Support Engineer", "Triage requests and prepare action drafts."],
    ["Tech Lead", "Review outputs and workflow changes."],
    ["Admin", "Manage project settings and access."],
  ];
  return (
    <>
      <PageTitle title="Project & User Management">
        <button
          className="btn"
          onClick={() =>
            dialog.open(
              "Project roles",
              <div className="role-reference">
                {permissions.map(([name, description]) => (
                  <div className="lineitem" key={name}>
                    <strong>{name}</strong>
                    <span className="small muted">{description}</span>
                  </div>
                ))}
              </div>,
            )
          }
        >
          Role permissions
        </button>
      </PageTitle>
      <nav className="section-tabs" aria-label="Project settings sections">
        {sections.map(([value, label]) => (
          <button
            key={value}
            className={section === value ? "active" : ""}
            aria-pressed={section === value}
            onClick={() => setSection(value!)}
          >
            {label}
          </button>
        ))}
      </nav>
      {section === "general" && (
        <div className="grid settings-grid">
          <Card title="Project settings">
            {canAdmin(role) ? (
              <CommandForm
                key={str(project.version)}
                title="Project settings"
                input={{
                  operation: "project",
                  params: { projectId },
                  version: project.version,
                }}
                fields={[
                  {
                    name: "name",
                    label: "Project name",
                    value: project.name,
                    required: true,
                  },
                  {
                    name: "locale",
                    label: "Date locale",
                    kind: "select",
                    options: ["en-US", "en-GB"],
                    value: row(project.settings).locale ?? "en-US",
                    required: true,
                  },
                ]}
                build={(v) => ({
                  name: v.name,
                  settings: { locale: v.locale },
                })}
              />
            ) : (
              <Details value={{ name: project.name, key: project.key, role }} />
            )}
          </Card>
        </div>
      )}
      {section === "members" && ["ADMIN", "TECH_LEAD"].includes(role) && (
        <Card
          title="Project members"
          badge={
            canAdmin(role) && (
              <button
                className="btn primary"
                onClick={() =>
                  dialog.open(
                    "Add project member",
                    <Membership onDone={dialog.close} />,
                  )
                }
              >
                Add member
              </button>
            )
          }
        >
          <Resource query={memberships}>
            {(data) => (
              <Table
                rows={items(data)}
                columns={[
                  column("userId", "User"),
                  column("role", "Role"),
                  statusColumn,
                  {
                    label: "Manage",
                    render: (member) =>
                      canAdmin(role) && (
                        <button
                          className="btn tiny"
                          onClick={() =>
                            dialog.open(
                              "Edit membership",
                              <Membership
                                userId={str(member.userId)}
                                version={member.version}
                                initial={member}
                                onDone={dialog.close}
                              />,
                            )
                          }
                        >
                          Edit membership
                        </button>
                      ),
                  },
                ]}
              />
            )}
          </Resource>
        </Card>
      )}
      {section === "teams" && (
        <Card
          title="Project teams"
          badge={
            canAdmin(role) && (
              <button
                className="btn primary"
                onClick={() =>
                  dialog.open(
                    "Create team",
                    <CommandForm
                      title="Create team"
                      input={{ operation: "createTeam", params: { projectId } }}
                      fields={[
                        {
                          name: "name",
                          label: "New team name",
                          required: true,
                        },
                      ]}
                      submit="Create team"
                      onDone={dialog.close}
                    />,
                  )
                }
              >
                Create team
              </button>
            )
          }
        >
          <Resource query={teams}>
            {(data) => (
              <Table
                rows={items(data)}
                columns={[
                  column("name", "Team"),
                  {
                    label: "Members",
                    render: (team) =>
                      list(team.members)
                        .map((member) => str(member.userId))
                        .join(", ") || "No members",
                  },
                  {
                    label: "Manage",
                    render: (team) =>
                      canAdmin(role) && (
                        <button
                          className="btn tiny"
                          onClick={() =>
                            dialog.open(
                              str(team.name),
                              <TeamMembers team={team} />,
                            )
                          }
                        >
                          Manage team
                        </button>
                      ),
                  },
                ]}
              />
            )}
          </Resource>
        </Card>
      )}
      {section === "connectors" && canAdmin(role) && <Connectors />}
      {dialog.element}
    </>
  );
}
function Membership({
  userId,
  version,
  initial = {},
  onDone,
}: {
  userId?: string;
  version?: unknown;
  initial?: Row;
  onDone: () => void;
}) {
  const { projectId } = useLiveWorkspace(),
    [newId, setNewId] = useState(userId ?? "");
  return (
    <>
      {!userId && (
        <label>
          Existing user ID
          <input
            className="input"
            required
            value={newId}
            onChange={(e) => setNewId(e.target.value)}
          />
        </label>
      )}
      <CommandForm
        title="Update membership"
        canSubmit={!!newId.trim()}
        input={{
          operation: "membership",
          params: { projectId, userId: newId },
          version,
        }}
        fields={[
          {
            name: "role",
            label: "Project role",
            kind: "select",
            options: ["REQUESTER", "SUPPORT_ENGINEER", "TECH_LEAD", "ADMIN"],
            required: true,
            value: initial.role ?? "REQUESTER",
          },
          {
            name: "status",
            label: "Membership status",
            kind: "select",
            options: ["ACTIVE", "DISABLED"],
            required: true,
            value: initial.status ?? "ACTIVE",
          },
        ]}
        onDone={onDone}
      />
    </>
  );
}
function TeamMembers({ team }: { team: Row }) {
  const [userId, setUserId] = useState("");
  return (
    <>
      <p>
        Current members:{" "}
        {list(team.members)
          .map((m) => str(m.userId))
          .join(", ") || "None"}
      </p>
      <label>
        Existing project user ID
        <input
          className="input"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
        />
      </label>
      <div className="actions">
        <ActionButton
          input={{
            operation: "teamMember",
            params: { teamId: key(team), userId },
          }}
          disabled={!userId}
        >
          Add team member
        </ActionButton>
        <ActionButton
          input={{
            operation: "removeTeamMember",
            params: { teamId: key(team), userId },
          }}
          disabled={!userId}
        >
          Remove team member
        </ActionButton>
      </div>
    </>
  );
}
function Connectors() {
  const { projectId, role } = useLiveWorkspace();
  const dialog = useDialog();
  return (
    <Card
      title="Connector configuration"
      badge={
        canAdmin(role) && (
          <button
            className="btn primary"
            onClick={() =>
              dialog.open(
                "Register connector",
                <CommandForm
                  title="Register connector"
                  input={{
                    operation: "createConnector",
                    params: { projectId },
                  }}
                  fields={[
                    {
                      name: "provider",
                      label: "Provider",
                      kind: "select",
                      required: true,
                      options: ["JIRA", "DOCUMENTS"],
                      value: "JIRA",
                    },
                    { name: "jiraProjectKey", label: "Jira project key" },
                    {
                      name: "secretReference",
                      label: "Secret reference",
                      hint: "Use an existing secret:// reference. Do not enter credentials.",
                    },
                  ]}
                  build={(values) => ({
                    provider: values.provider,
                    ...(values.secretReference
                      ? { secretReference: values.secretReference }
                      : {}),
                    config: values.jiraProjectKey
                      ? { jiraProjectKey: values.jiraProjectKey }
                      : {},
                  })}
                  submit="Register connector"
                  onDone={dialog.close}
                />,
              )
            }
          >
            Register connector
          </button>
        )
      }
    >
      <Listing
        operation="connectors"
        params={{ projectId }}
        columns={[
          column("provider", "Provider"),
          column("mode", "Mode"),
          statusColumn,
          {
            label: "Connection",
            render: (connector) => (
              <ActionButton
                input={{
                  operation: "testConnector",
                  params: { connectorId: key(connector) },
                }}
                onDone={(result) =>
                  dialog.open(
                    "Connection test result",
                    <Details value={result} />,
                  )
                }
              >
                Test connection
              </ActionButton>
            ),
          },
        ]}
      />
      {dialog.element}
    </Card>
  );
}
