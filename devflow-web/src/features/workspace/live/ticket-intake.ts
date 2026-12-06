import { asLines, str, ticketTypes, type Field } from "./ui";
import type { Row } from "./client";
export function ticketFields(
  teams: Row[],
  t: Row = {},
  create = true,
): Field[] {
  return [
    ...(create
      ? [
          {
            name: "type",
            label: "Request type",
            kind: "select" as const,
            options: ticketTypes,
            required: true,
            value: t.type ?? ticketTypes[0],
          },
        ]
      : []),
    { name: "title", label: "Title", required: true, value: t.title },
    {
      name: "description",
      label: "Description",
      kind: "textarea",
      required: true,
      value: t.description,
    },
    ...[
      "service",
      "component",
      "environment",
      "impact",
      "urgency",
      "affectedUsers",
      "buildVersion",
      "expected",
      "actual",
    ].map((name) => ({
      name,
      label: name.replace(/([A-Z])/g, " $1"),
      value: t[name],
    })),
    {
      name: "firstObservedAt",
      label: "First observed (UTC)",
      kind: "datetime-local",
      value: str(t.firstObservedAt).slice(0, 16),
    },
    {
      name: "assigneeTeamId",
      label: "Assigned team",
      kind: "select",
      options: teams,
      value: t.assigneeTeamId,
    },
    {
      name: "tags",
      label: "Tags (one per line)",
      kind: "textarea",
      value: Array.isArray(t.tags) ? t.tags.join("\n") : "",
    },
    {
      name: "reproduction",
      label: "Reproduction steps (one per line)",
      kind: "textarea",
      value: Array.isArray(t.reproduction) ? t.reproduction.join("\n") : "",
    },
    {
      name: "acceptance",
      label: "Acceptance criteria (one per line)",
      kind: "textarea",
      value: Array.isArray(t.acceptance) ? t.acceptance.join("\n") : "",
    },
  ];
}
export function ticketBody(v: Row) {
  return {
    ...v,
    assigneeTeamId: v.assigneeTeamId ?? null,
    ...(v.firstObservedAt
      ? {
          firstObservedAt: new Date(str(v.firstObservedAt) + "Z").toISOString(),
        }
      : {}),
    tags: asLines(v.tags),
    reproduction: asLines(v.reproduction),
    acceptance: asLines(v.acceptance),
  };
}
