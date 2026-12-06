import "reflect-metadata";
import {
  verifyDataRelease,
  verifyWorkspaceCapability,
} from "./database/data-release.js";
import { NestFactory } from "@nestjs/core";
import { json, raw } from "express";
import { setupSwagger } from "./api/openapi.js";
import { AppModule } from "./app.module.js";
import { DB, CONFIG, type Database, type Config } from "./config.js";
import { BoundaryFilter } from "./api/boundary.filter.js";
import helmet from "helmet";
const app = await NestFactory.create(AppModule, { bodyParser: false });
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: { upgradeInsecureRequests: null },
    },
  }),
);
app.use(raw({ type: "application/octet-stream", limit: "10mb" }));
app.use(json({ limit: "256kb" }));
app.useGlobalFilters(new BoundaryFilter());
app.enableShutdownHooks();
const cfg = app.get<Config>(CONFIG);
const db = app.get<Database>(DB);
setupSwagger(app);
await verifyDataRelease(db);
await verifyWorkspaceCapability(db);
await app.listen(cfg.PORT, "0.0.0.0");
