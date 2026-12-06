import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parseCsv } from "./csv.mjs";
const root = new URL("../../", import.meta.url);
const raw = await readFile(new URL("tests/e2e/test-case-matrix.v1.csv", root));
const pins = JSON.parse(
  await readFile(new URL("tests/e2e/plan-sources.v1.json", root), "utf8"),
);
if (
  createHash("sha256").update(raw).digest("hex") !==
  pins.files["DevFlow_AI_MVP_Playwright_100_Test_Case_Matrix_v1.csv"]
)
  throw Error("Source matrix differs from the reviewed v1 plan pin");
const rows = parseCsv(raw.toString("utf8").replace(/^\uFEFF/, ""));
if (rows.length !== 100 || new Set(rows.map((r) => r.ID)).size !== 100)
  throw Error("Expected exactly 100 unique matrix cases");
const counts = {
  AUTH: 8,
  TKT: 10,
  AI: 10,
  WT: 8,
  WR: 12,
  HITL: 14,
  KN: 8,
  JIRA: 6,
  AUD: 6,
  SEC: 10,
  REC: 8,
};
for (const [prefix, count] of Object.entries(counts)) {
  for (let i = 1; i <= count; i++) {
    if (!rows.some((r) => r.ID === `${prefix}-${String(i).padStart(2, "0")}`))
      throw Error("Missing canonical case ID");
  }
}
const value =
  JSON.stringify(
    {
      planVersion: "1.0",
      sourceSha256: createHash("sha256").update(raw).digest("hex"),
      cases: rows.map((r) => ({
        id: r.ID,
        group: r.Group,
        title: r.Title,
        priority: r.Priority,
        release: r.Release,
        actions: r["Setup / User Actions"],
        expected: r["Expected Result"],
        lane: r["Recommended Lane"],
      })),
    },
    null,
    2,
  ) + "\n";
const target = new URL("tests/e2e/matrix.generated.json", root);
if (process.argv.includes("--check")) {
  if ((await readFile(target, "utf8")) !== value)
    throw Error("Matrix drift: run pnpm sync:e2e-matrix");
} else await writeFile(target, value);
console.log("Canonical 100-case matrix verified.");
