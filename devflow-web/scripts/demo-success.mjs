import { chromium } from "@playwright/test";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { runDemo } from "./demo-flow.mjs";

const { values: flags } = parseArgs({
  options: {
    headless: { type: "boolean" },
    live: { type: "boolean" },
    interactive: { type: "boolean" },
    scenario: { type: "string" },
    "slow-mo": { type: "string" },
    "pause-ms": { type: "string" },
  },
});
const scenario = flags.scenario ?? "full";
const allowed = new Set([
  "full",
  "support",
  "invalid",
  "security",
  "success",
  "workflow",
  "copilot",
]);
if (!allowed.has(scenario)) throw new Error("Unknown demo scenario");
const slowMo = Number(flags["slow-mo"] ?? (flags.headless ? 0 : 450));
const pauseMs = Number(flags["pause-ms"] ?? 1800);
if (!Number.isFinite(slowMo) || slowMo < 0 || slowMo > 2000)
  throw new Error("slow-mo must be between 0 and 2000 ms");
if (!Number.isFinite(pauseMs) || pauseMs < 0 || pauseMs > 30000)
  throw new Error("pause-ms must be between 0 and 30000 ms");
let browser, terminal;
try {
  if (flags.interactive && !flags.headless)
    terminal = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
  browser = await chromium.launch({
    headless: !!flags.headless,
    slowMo: flags.headless ? 0 : slowMo,
  });
  await runDemo({
    browser,
    project: process.env.COMPOSE_PROJECT_NAME ?? "",
    scenario,
    live: flags.live,
    pause: async (message) => {
      console.log(message);
      if (terminal) await terminal.question("↵  Enter để tiếp tục ");
      else if (pauseMs)
        await new Promise((resolve) => setTimeout(resolve, pauseMs));
    },
    step: async (label, action) => {
      console.log("▶", label);
      const result = await action();
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
      return result;
    },
  });
} catch (error) {
  console.error(String(error.message).split("\n")[0].slice(0, 170));
  process.exitCode = 1;
} finally {
  terminal?.close();
  await browser?.close();
}
