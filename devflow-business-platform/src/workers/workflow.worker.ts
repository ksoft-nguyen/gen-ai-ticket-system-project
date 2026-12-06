import "reflect-metadata";
import { randomUUID } from "node:crypto";
import {
  Module,
  Controller,
  Get,
  ServiceUnavailableException,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { createDatabase, TypeOrmWorkflowStore } from "../database/database.js";
import { OutboxStore } from "../database/outbox-store.js";
import { verifyDataRelease } from "../database/data-release.js";
import { WorkflowService } from "../workflow/workflow.service.js";
import { commandSchema } from "../contracts/legacy.js";
import { connectBroker, consume, publish } from "./broker.js";
import { config, log } from "../config.js";
const cfg = config();
const db = createDatabase(cfg.DATABASE_URL);
await db.initialize();
const outbox = new OutboxStore(db);
await verifyDataRelease(db);
const broker = await connectBroker(cfg.RABBITMQ_URL);
const workflow = new WorkflowService(new TypeOrmWorkflowStore(db));
let ready = true;
let stopping = false;
@Controller("health")
class Health {
  @Get("live") live() {
    return { status: "ok" };
  }
  @Get("ready") async health() {
    if (!ready) throw new ServiceUnavailableException();
    await verifyDataRelease(db);
    return { status: "ready" };
  }
}
@Module({ controllers: [Health] })
class WorkerModule {}
const app = await NestFactory.create(WorkerModule);
await app.listen(cfg.PORT, "0.0.0.0");
broker.connection.on("error", () => {
  ready = false;
});
broker.connection.on("close", () => {
  ready = false;
  if (!stopping) {
    stopping = true;
    process.exitCode = 1;
    void (async () => {
      await db.destroy();
      await app.close();
    })();
  }
});
await consume(broker, "workflow.resume.q", async (event) => {
  if (event.event_type !== "workflow.resume.v1")
    throw new Error("Wrong command type");
  await workflow.resume(event);
  log("workflow-worker", "resumed", {
    correlation_id: event.correlation_id,
    step_attempt_id: event.step_attempt_id,
  });
});
async function poll(): Promise<void> {
  while (!stopping) {
    try {
      const rows = await outbox.pending("schema_version", "1.0");
      for (const row of rows) {
        const claimId = randomUUID();
        if (!(await outbox.claim(row.id, claimId))) continue;
        try {
          await publish(broker.channel, commandSchema.parse(row.envelope));
          await outbox.published(row.id, claimId);
        } catch {
          log("workflow-worker", "publish_failed", { message_id: row.id });
          // Expiring claim makes this retryable after process failure, too.
        }
      }
      ready = true;
    } catch {
      ready = false;
      log("workflow-worker", "outbox_unavailable");
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
const polling = poll();
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    stopping = true;
    ready = false;
    void (async () => {
      await polling;
      await broker.channel.close();
      await broker.connection.close();
      await db.destroy();
      await app.close();
    })();
  });
