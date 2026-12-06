import { devflowBpmnDescriptor } from "../dist/contracts/bpmn.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { format } from "prettier";
import { z } from "zod";
import {
  workspaceRoutes,
  workspaceQuerySchema,
  workspaceStepResultSchema,
} from "../dist/contracts/workspace.js";
mkdirSync("contracts/workspace-v12", { recursive: true });
writeFileSync(
  "contracts/workspace-v12/routes.json",
  await format(
    JSON.stringify(
      {
        base: "/api/v1",
        query: z.toJSONSchema(workspaceQuerySchema),
        stepResult: z.toJSONSchema(workspaceStepResultSchema),
        routes: workspaceRoutes.map((r) => ({
          operation: r.operation,
          method: r.method,
          path: r.path,
          status: r.status ?? (r.method === "POST" ? 201 : 200),
          body: r.method === "GET" ? null : z.toJSONSchema(r.schema),
        })),
      },
      null,
      2,
    ) + "\n",
    { parser: "json" },
  ),
);
console.log(
  "Exported " + workspaceRoutes.length + " workspace HTTP contracts.",
);

mkdirSync("contracts/bpmn", { recursive: true });
writeFileSync(
  "contracts/bpmn/devflow.json",
  await format(JSON.stringify(devflowBpmnDescriptor), { parser: "json" }),
);
