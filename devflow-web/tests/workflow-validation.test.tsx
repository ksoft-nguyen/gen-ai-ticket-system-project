import { expect, it } from "vitest";
import {
  freshWorkspace,
  validateWorkflow,
} from "../src/features/workspace/model";

it("accepts the eight supplied workflow graphs", () => {
  for (const template of freshWorkspace().templates)
    expect(validateWorkflow(template), template.name).toBeNull();
});
it("blocks publication of unreachable, dead-end and cyclic workflow graphs", () => {
  const original = freshWorkspace().templates[0]!;
  const disconnected = structuredClone(original);
  disconnected.edges = disconnected.edges.filter(([from]) => from !== "start");
  expect(validateWorkflow(disconnected)).toContain("reachable");
  const deadEnd = structuredClone(original);
  deadEnd.nodes.push({
    id: "orphan-branch",
    name: "BRANCH",
    type: "task",
    x: 200,
    y: 400,
  });
  deadEnd.edges.push(["start", "orphan-branch"]);
  expect(validateWorkflow(deadEnd)).toContain("reach the end");
  const cyclic = structuredClone(original);
  cyclic.edges.push(["evidence", "triage"]);
  expect(validateWorkflow(cyclic)).toContain("cycle");
});
