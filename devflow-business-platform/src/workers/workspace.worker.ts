import { randomUUID } from "node:crypto";
import {
  connectBroker,
  prepareAiStepQueue,
  publishWorkspace,
} from "./broker.js";
import { createDatabase } from "../database/database.js";
import { OutboxStore } from "../database/outbox-store.js";
import { TypeOrmWorkspaceStore } from "../database/workspace-store.js";
import {
  verifyDataRelease,
  verifyWorkspaceCapability,
} from "../database/data-release.js";
import { WorkspaceService } from "../workspace/workspace.service.js";
import { CopilotService } from "../workspace/copilot.service.js";
import { createServer } from "node:http";
import { config, log } from "../config.js";
const cfg = config(),
  db = createDatabase(cfg.DATABASE_URL);
await db.initialize();
const outbox = new OutboxStore(db);
await verifyDataRelease(db);
await verifyWorkspaceCapability(db);
const service = new WorkspaceService(new TypeOrmWorkspaceStore(db));
const copilot = new CopilotService(new TypeOrmWorkspaceStore(db), {
  enabled: process.env.COPILOT_ENABLED !== "false",
});
const copilotProvider = process.env.COPILOT_AI_URL
  ? { url: process.env.COPILOT_AI_URL, token: cfg.INTERNAL_SERVICE_TOKEN }
  : undefined;
if (
  copilotProvider &&
  cfg.NODE_ENV === "production" &&
  !copilotProvider.url.startsWith("https://")
)
  throw Error("Production Copilot requires HTTPS");
const mode =
  process.env.WORKSPACE_EXECUTION_MODE === "synthetic"
    ? "synthetic"
    : process.env.WORKSPACE_EXECUTION_MODE === "broker"
      ? "broker"
      : "disabled";
if (mode === "synthetic" && cfg.AUTH_MODE !== "synthetic")
  throw Error("Synthetic execution requires synthetic authentication");
const tenant = process.env.INTERNAL_TENANT_ID ?? "demo-tenant",
  projects = (process.env.INTERNAL_ALLOWED_PROJECT_IDS ?? "demo-sdlc").split(
    ",",
  );
const provider =
  process.env.AI_STEP_URL || process.env.AI_ANSWER_URL
    ? {
        url: process.env.AI_STEP_URL ?? "",
        answerUrl: process.env.AI_ANSWER_URL,
        token: cfg.INTERNAL_SERVICE_TOKEN,
      }
    : undefined;
if (
  provider &&
  [provider.url, provider.answerUrl]
    .filter(Boolean)
    .some((url) => !url!.startsWith("https://")) &&
  cfg.NODE_ENV === "production"
)
  throw Error("Production AI adapter requires HTTPS");
const broker = mode === "broker" ? await connectBroker(cfg.RABBITMQ_URL) : null;
if (broker) await prepareAiStepQueue(broker);
async function publishAiOutbox() {
  if (!broker) return;
  for (const event of await outbox.pending(
    "event_type",
    "workflow.step.requested.v2",
  )) {
    const envelope = event.envelope as Record<string, unknown>;
    const payload = envelope.payload as Record<string, unknown>;
    if (
      !["investigate", "incident-triage"].includes(String(payload.operation)) ||
      envelope.tenant_id !== tenant ||
      !projects.includes(String(envelope.project_id))
    )
      continue;
    const claimId = randomUUID();
    if (!(await outbox.claim(event.id, claimId))) continue;
    await publishWorkspace(broker.channel, envelope);
    await outbox.published(event.id, claimId);
  }
}
let stopping = false;
let ready = true;
const health = createServer((request, response) => {
  if (request.url !== "/health/live" && request.url !== "/health/ready") {
    response.writeHead(404).end();
    return;
  }
  response
    .writeHead(request.url === "/health/ready" && !ready ? 503 : 200, {
      "Content-Type": "application/json",
    })
    .end(
      JSON.stringify({
        status: ready ? "ready" : "unavailable",
        service: "workspace-worker",
        executionMode: mode,
      }),
    );
});
health.listen(cfg.PORT, "0.0.0.0");
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    stopping = true;
  });
try {
  while (!stopping) {
    ready = true;
    try {
      await publishAiOutbox();
    } catch {
      ready = false;
      log("workspace-worker", "ai_outbox_publish_failed");
    }
    for (const project of projects) {
      try {
        await service.processPending(tenant, project, mode, provider);
        await copilot.processPending(tenant, project, copilotProvider);
      } catch {
        ready = false;
        log("workspace-worker", "poll_failed", { project_id: project });
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
} finally {
  health.closeAllConnections();
  await new Promise<void>((resolve) => health.close(() => resolve()));
  if (broker) {
    await broker.channel.close();
    await broker.connection.close();
  }
  await db.destroy();
}
