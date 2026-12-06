import { api, apiResponse } from "../../../shared/api/api-client";
import {
  operations,
  type Operation,
} from "../../../shared/api/generated/workspace-operations";

export type Row = Record<string, unknown>;
export const row = (value: unknown): Row =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : {};
export const list = (value: unknown): Row[] =>
  Array.isArray(value) ? value.map(row) : [];
export const str = (value: unknown): string =>
  value == null
    ? ""
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
export const items = (value: unknown): Row[] => list(row(value).items);
export const key = (value: Row): string => str(value.id ?? value.userId);
export function endpoint(
  operation: Operation,
  params: Row = {},
  query: Row = {},
) {
  const path = operations[operation].path.replace(
    /:([A-Za-z]+)/g,
    (_, name: string) => {
      if (params[name] == null || params[name] === "")
        throw Error(`Missing ${name}`);
      return encodeURIComponent(str(params[name]));
    },
  );
  const search = new URLSearchParams(
    Object.entries(query)
      .filter(([, value]) => value !== "" && value != null)
      .map(([name, value]) => [name, str(value)]),
  );
  return path + (search.size ? "?" + search : "");
}
export interface Command {
  operation: Operation;
  params?: Row;
  body?: Row;
  version?: unknown;
}
export async function read(
  operation: Operation,
  params: Row = {},
  query: Row = {},
): Promise<Row> {
  return row(await api<unknown>(endpoint(operation, params, query)));
}
export async function command(
  { operation, params, body = {}, version }: Command,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<Row> {
  return row(
    await api<unknown>(endpoint(operation, params), {
      method: operations[operation].method,
      headers: {
        "Idempotency-Key": idempotencyKey,
        ...(version == null ? {} : { "If-Match": String(version) }),
      },
      body: JSON.stringify(body),
    }),
  );
}
export async function textArtifact(attemptId: string, kind: string) {
  return (await apiResponse(endpoint("artifact", { attemptId, kind }))).text();
}
export async function evidenceUpload(
  ticketId: string,
  file: File,
  classification: string,
) {
  const intent = await command({
    operation: "evidence",
    params: { ticketId },
    body: {
      title: file.name,
      kind: "Attachment",
      classification,
      sizeBytes: file.size,
      mediaType: file.type || "text/plain",
    },
  });
  const evidenceId = key(intent) || key(row(intent.evidence));
  if (!evidenceId) throw Error("The server did not return an evidence ID");
  const bytes = await file.arrayBuffer();
  await apiResponse(endpoint("uploadEvidence", { ticketId, evidenceId }), {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
  });
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const contentHash =
    "sha256:" +
    Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  return command({
    operation: "completeEvidence",
    params: { ticketId, evidenceId },
    body: { contentHash },
  });
}
export async function downloadEvidence(ticketId: string, evidence: Row) {
  const response = await apiResponse(
    endpoint("getEvidence", { ticketId, evidenceId: key(evidence) }),
  );
  if (response.headers.get("content-type")?.includes("application/json"))
    return row(await response.json());
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = str(evidence.title) || "evidence";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { downloaded: true };
}
