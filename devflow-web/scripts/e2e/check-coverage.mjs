import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import ts from "typescript";
import { parseCsv } from "./csv.mjs";
import { format } from "prettier";
const root = process.cwd(),
  folder = path.join(root, "tests/e2e");
const raw = fs.readFileSync(path.join(folder, "test-case-matrix.v1.csv"));
const cases = parseCsv(raw.toString("utf8").replace(/^\uFEFF/, ""));
const generated = JSON.parse(
  fs.readFileSync(path.join(folder, "matrix.generated.json"), "utf8"),
);
if (
  cases.length !== 100 ||
  generated.sourceSha256 !==
    crypto.createHash("sha256").update(raw).digest("hex")
)
  throw Error("Matrix pin drift");
const found = new Map();
function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["ui-contract", "legacy", "journeys"].includes(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scan(file);
      continue;
    }
    if (!file.endsWith(".spec.ts")) continue;
    const source = fs.readFileSync(file, "utf8"),
      tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "caseTest"
      ) {
        const [id, options, body] = node.arguments;
        if (
          !id ||
          !ts.isStringLiteral(id) ||
          !options ||
          !ts.isObjectLiteralExpression(options) ||
          !body ||
          !ts.isArrowFunction(body) ||
          !ts.isBlock(body.body) ||
          !body.body.statements.length
        )
          throw Error(
            "Every matrix case needs a literal ID, explicit prerequisites and executable assertions",
          );
        if (found.has(id.text) || !cases.some((c) => c.ID === id.text))
          throw Error("Duplicate/unknown case: " + id.text);
        const requirements = options.properties.find(
          (p) =>
            ts.isPropertyAssignment(p) && p.name.getText(tree) === "requires",
        );
        const requires =
          requirements &&
          ts.isPropertyAssignment(requirements) &&
          ts.isArrayLiteralExpression(requirements.initializer)
            ? requirements.initializer.elements.map((e) => e.text)
            : [];
        const text = body.getText(tree);
        if (
          !/\bexpect\(|assertHumanGate\(|assertApproval\(|assertArtifacts\(/.test(
            text,
          )
        )
          throw Error("Case lacks an observable assertion: " + id.text);
        found.set(id.text, {
          file: path.relative(root, file),
          line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          requires,
          executionStatus: "NOT_RUN",
        });
      }
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression)
      ) {
        if (node.expression.name.text === "waitForTimeout")
          throw Error("Fixed sleeps are forbidden");
        if (
          node.expression.name.text === "route" &&
          /page$/.test(node.expression.expression.getText(tree))
        )
          throw Error("Integration API route mocking is forbidden");
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
}
scan(folder);
const missing = cases.filter((c) => !found.has(c.ID));
if (missing.length)
  throw Error("Unimplemented cases: " + missing.map((c) => c.ID).join(", "));
const artifact = await format(
  JSON.stringify(
    {
      matrixSha256: generated.sourceSha256,
      total: 100,
      implemented: found.size,
      resultsClaimed: false,
      cases: cases.map((c) => ({ id: c.ID, ...found.get(c.ID) })),
    },
    null,
    2,
  ) + "\n",
  { parser: "json" },
);
const target = path.join(folder, "implementation.generated.json");
if (process.argv.includes("--write")) fs.writeFileSync(target, artifact);
else if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== artifact)
  throw Error("Coverage drift: node scripts/e2e/check-coverage.mjs --write");
const readyCount = [...found.values()].filter(
  (c) => c.requires.length === 0,
).length;
const inventory = await format(
  [
    "# Playwright case inventory",
    "",
    `Source matrix SHA-256: \`${generated.sourceSha256}\`.`,
    "",
    `All 100 IDs have assertion bodies. ${readyCount} use current workspace APIs without an additional capability flag; ${100 - readyCount} declare extra product or private harness prerequisites. Every case is Not Run until browser execution supplies evidence. Even cases without extra flags require the isolated actor/data/runtime foundation.`,
    "",
    "| ID | Scope | Case | Source | Additional prerequisites | Execution |",
    "| --- | --- | --- | --- | --- | --- |",
    ...cases.map((c) => {
      const implementation = found.get(c.ID);
      return `| ${c.ID} | ${c.Release} / ${c.Priority} | ${c.Title} | [spec](../../${implementation.file}#L${implementation.line}) | ${implementation.requires.join(", ") || "Scoped accounts and real stack"} | Not Run |`;
    }),
    "",
  ].join("\n"),
  { parser: "markdown" },
);
const inventoryPath = path.join(root, "docs/e2e/case-inventory.md");
if (process.argv.includes("--write"))
  fs.writeFileSync(inventoryPath, inventory);
else if (
  !fs.existsSync(inventoryPath) ||
  fs.readFileSync(inventoryPath, "utf8") !== inventory
)
  throw Error("Case inventory drift: regenerate coverage");
console.log(
  "100/100 matrix IDs have distinct assertion bodies; no runtime pass is claimed.",
);
