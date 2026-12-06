import "reflect-metadata";
import { Module, Controller, Get } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
// Fail-closed composition root: no Jira credentials, subscriptions or external calls.
@Controller("health")
class Health {
  @Get("live") live() {
    return { status: "ok", mode: "external-writes-disabled" };
  }
  @Get("ready") ready() {
    return { status: "ready", capabilities: [] };
  }
}
@Module({ controllers: [Health] })
class JiraWorkerModule {}
const app = await NestFactory.create(JiraWorkerModule);
app.enableShutdownHooks();
await app.listen(Number(process.env.PORT ?? 4000), "0.0.0.0");
