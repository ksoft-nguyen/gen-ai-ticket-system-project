import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDatabase,
  TypeOrmWorkflowStore,
} from "../../dist/database/database.js";
import { TypeOrmWorkspaceStore } from "../../dist/database/workspace-store.js";
import { OutboxStore } from "../../dist/database/outbox-store.js";
import { WorkflowService } from "../../dist/workflow/workflow.service.js";

const url = process.env.V12_DATABASE_URL;
const db = url ? createDatabase(url) : null;
const store = db ? new TypeOrmWorkspaceStore(db) : null;

describe.runIf(!!url)("TypeORM PostgreSQL storage contract", () => {
  beforeAll(async () => {
    await db!.initialize();
  });
  afterAll(async () => {
    await db!.destroy();
  });

  it("round-trips bound text, JSON arrays, nulls, dates and legacy column names", async () => {
    const id = randomUUID();
    const title = "TypeORM '); SELECT pg_sleep(30); --";
    const inserted = await store!.insert("tickets", {
      id,
      tenant_id: "demo-tenant",
      project_id: "project-pay",
      requester_id: "demo-requester",
      type: "SOFTWARE_SUPPORT",
      title,
      description: "A synthetic parameter binding check.",
      status: "OPEN",
      version: 1,
      correlation_id: randomUUID(),
      tags: ["a", "b"],
      reproduction: [{ text: "Inspect the logs" }],
      impact: null,
    });
    expect(inserted.title).toBe(title);
    expect(inserted.tags).toEqual(["a", "b"]);
    expect(inserted.impact).toBeNull();
    expect(inserted.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(inserted).not.toHaveProperty("projectId");
    const changed = await store!.update(
      "tickets",
      { id, impact: null },
      { tags: ["updated"], impact: "LOW" },
    );
    expect(changed).toHaveLength(1);
    expect(changed[0]!.tags).toEqual(["updated"]);
    expect((await store!.find("tickets", { id, title }))[0]!.impact).toBe(
      "LOW",
    );
  });

  it("rolls back every write when a nested command fails", async () => {
    const id = randomUUID();
    await expect(
      store!.transaction(id, async (transaction) => {
        await transaction.insert("outbox", {
          id,
          envelope: { test: "rollback" },
        });
        await transaction.transaction(id, async (nested) => {
          expect(await nested.find("outbox", { id })).toHaveLength(1);
          throw Error("Abort the synthetic command");
        });
      }),
    ).rejects.toThrow("Abort the synthetic command");
    expect(await store!.find("outbox", { id })).toEqual([]);
  });

  it("claims outbox messages atomically, recovers expired leases and rejects stale acknowledgements", async () => {
    const id = randomUUID();
    await store!.insert("outbox", {
      id,
      envelope: { event_type: "typeorm-verification", schema_version: "1.0" },
    });
    const outbox = new OutboxStore(db!);
    expect(
      (await outbox.pending("event_type", "typeorm-verification")).map(
        (event) => event.id,
      ),
    ).toContain(id);
    const claims = await Promise.all([
      outbox.claim(id, "first"),
      outbox.claim(id, "second"),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(
      (await outbox.pending("event_type", "typeorm-verification")).map(
        (event) => event.id,
      ),
    ).not.toContain(id);
    await store!.update(
      "outbox",
      { id },
      { locked_until: new Date(Date.now() - 1000) },
    );
    expect(await outbox.claim(id, "replacement")).toBe(true);
    await outbox.published(id, "stale-claim");
    expect((await store!.find("outbox", { id }))[0]!.published_at).toBeNull();
    await outbox.published(id, "replacement");
    expect((await store!.find("outbox", { id }))[0]!.published_at).toMatch(
      /^\d{4}-/,
    );
    expect(await outbox.claim(id, "too-late")).toBe(false);
  });

  it("preserves legacy ticket summaries, optimistic updates and transaction atomicity", async () => {
    const legacy = new TypeOrmWorkflowStore(db!);
    const service = new WorkflowService(legacy);
    const actor = {
      userId: "demo-requester",
      tenantId: "demo-tenant",
      projectIds: ["project-pay"],
      role: "REQUESTER" as const,
    };
    const ticket = await service.create(
      actor,
      {
        projectId: "project-pay",
        type: "SOFTWARE_SUPPORT",
        title: "TypeORM legacy lifecycle",
        description: "Preserve the legacy workflow contract.",
      },
      randomUUID(),
    );
    const read = await legacy.get(ticket.id);
    expect(read).toEqual(ticket);
    const listed = await legacy.list(actor.tenantId, actor.projectIds);
    expect(listed.find((item) => item.id === ticket.id)).toMatchObject({
      attemptCount: 1,
      currentAttemptId: ticket.currentAttemptId,
      version: 1,
    });
    expect(await legacy.list("other-tenant", actor.projectIds)).toEqual([]);
    expect(await legacy.list(actor.tenantId, [])).toEqual([]);
    const messageId = randomUUID();
    await legacy.save(ticket, 1, undefined, messageId);
    expect(await legacy.hasProcessed(messageId)).toBe(true);
    await expect(legacy.save(ticket, 1)).rejects.toMatchObject({
      code: "CONCURRENT_CHANGE",
    });
    const event = (await store!.find("outbox")).find((item) =>
      JSON.stringify(item.envelope).includes(ticket.id),
    )!;
    const failed = {
      ...ticket,
      id: randomUUID(),
      workflowId: randomUUID(),
      currentAttemptId: randomUUID(),
    };
    failed.attempts = [{ ...ticket.attempts[0]!, id: failed.currentAttemptId }];
    await expect(
      legacy.create(
        failed,
        event.envelope as Parameters<TypeOrmWorkflowStore["create"]>[1],
      ),
    ).rejects.toMatchObject({ code: "CONCURRENT_CHANGE" });
    expect(await legacy.get(failed.id)).toBeNull();
  });

  it("rejects unknown resources, columns and unbounded writes before touching data", async () => {
    await expect(store!.find("__proto__")).rejects.toThrow(
      "Unknown persisted resource",
    );
    await expect(
      store!.find("tickets", { 'id" OR TRUE --': "invalid" }),
    ).rejects.toThrow("Unknown persisted column");
    await expect(store!.find("tickets", { id: undefined })).rejects.toThrow(
      "Invalid SQL value",
    );
    await expect(
      store!.update("tickets", {}, { title: "invalid" }),
    ).rejects.toThrow("Unbounded update denied");
    await expect(store!.remove("tickets", {})).rejects.toThrow(
      "Unbounded delete denied",
    );
    await expect(store!.remove("retrievable", { id: "test" })).rejects.toThrow(
      "Read-only persisted resource",
    );
  });
});
