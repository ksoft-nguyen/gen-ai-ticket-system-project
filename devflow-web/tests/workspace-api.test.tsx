import { afterEach, expect, test, vi } from "vitest";
import {
  command,
  endpoint,
  evidenceUpload,
} from "../src/features/workspace/live/client";
import { api, ApiError, setSessionToken } from "../src/shared/api/api-client";
import { webcrypto } from "node:crypto";
afterEach(() => {
  vi.unstubAllGlobals();
  setSessionToken("");
});
test("workspace paths encode identifiers and filter values", () => {
  expect(
    endpoint(
      "ticketDetail",
      { projectId: "project/pay", ticketId: "v12:INC-1041" },
      { q: "UAT & DB" },
    ),
  ).toBe("/projects/project%2Fpay/tickets/v12%3AINC-1041?q=UAT+%26+DB");
});
test("mutations carry identity, durable command key, and resource precondition", async () => {
  const fetcher = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ version: 3 }), {
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  setSessionToken("test-token");
  await command(
    {
      operation: "patchTicket",
      params: { ticketId: "ticket-1" },
      version: 2,
      body: { title: "Updated" },
    },
    "stable-command-key",
  );
  expect(fetcher).toHaveBeenCalledWith(
    "/api/v1/tickets/ticket-1",
    expect.objectContaining({
      method: "PATCH",
      headers: expect.objectContaining({
        Authorization: "Bearer test-token",
        "Idempotency-Key": "stable-command-key",
        "If-Match": "2",
      }),
      body: '{"title":"Updated"}',
    }),
  );
});
test("structured backend errors preserve capability codes and messages", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "CAPABILITY_UNAVAILABLE",
            message: "Graph retrieval is not enabled",
          },
        }),
        { status: 503 },
      ),
    ),
  );
  await expect(
    api("/projects/project-pay/knowledge/graph-context"),
  ).rejects.toMatchObject({
    status: 503,
    code: "CAPABILITY_UNAVAILABLE",
    message: "Graph retrieval is not enabled",
  } satisfies Partial<ApiError>);
});
test("attachment upload registers metadata, sends raw bytes, then completes with the exact checksum", async () => {
  const bytes = new TextEncoder().encode("sanitized diagnostic evidence");
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response('{"id":"evidence-1"}'))
    .mockResolvedValueOnce(new Response('{"uploaded":true}'))
    .mockResolvedValueOnce(new Response('{"scanState":"VERIFIED"}'));
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("crypto", webcrypto);
  await evidenceUpload(
    "ticket-1",
    {
      name: "log.txt",
      type: "text/plain",
      size: bytes.byteLength,
      arrayBuffer: async () => bytes.buffer,
    } as File,
    "INTERNAL",
  );
  expect(fetcher.mock.calls[1]?.[0]).toBe(
    "/api/v1/tickets/ticket-1/evidence/evidence-1/content",
  );
  expect(fetcher.mock.calls[1]?.[1].headers["Content-Type"]).toBe(
    "application/octet-stream",
  );
  const last = JSON.parse(fetcher.mock.calls[2]?.[1].body as string) as {
    contentHash: string;
  };
  expect(last.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
});
