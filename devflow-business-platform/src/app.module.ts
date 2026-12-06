import { Module, Inject, type OnApplicationShutdown } from "@nestjs/common";
import { BusinessController } from "./api/business.controller.js";
import { WorkspaceController } from "./api/workspace.controller.js";
import {
  WorkspaceInternalController,
  AiToolsController,
} from "./api/workspace-internal.controller.js";
import { WorkspaceService } from "./workspace/workspace.service.js";
import { WorkflowService } from "./workflow/workflow.service.js";
import { createDatabase, TypeOrmWorkflowStore } from "./database/database.js";
import { TypeOrmWorkspaceStore } from "./database/workspace-store.js";
import { config, DB, CONFIG, type Config, type Database } from "./config.js";
@Module({
  controllers: [
    BusinessController,
    WorkspaceController,
    WorkspaceInternalController,
    AiToolsController,
  ],
  providers: [
    {
      provide: WorkspaceService,
      inject: [DB],
      useFactory: (db: Database) =>
        new WorkspaceService(new TypeOrmWorkspaceStore(db), {
          answerEnabled: !!process.env.AI_ANSWER_URL,
        }),
    },
    { provide: CONFIG, useFactory: config },
    {
      provide: DB,
      inject: [CONFIG],
      useFactory: (cfg: Config) =>
        createDatabase(cfg.DATABASE_URL).initialize(),
    },
    {
      provide: WorkflowService,
      inject: [DB],
      useFactory: (db: Database) =>
        new WorkflowService(new TypeOrmWorkflowStore(db)),
    },
  ],
})
export class AppModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Database) {}
  async onApplicationShutdown(): Promise<void> {
    if (this.db.isInitialized) await this.db.destroy();
  }
}
