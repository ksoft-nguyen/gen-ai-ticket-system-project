import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

// Keep business rules independent of Nest, persistence and process entrypoints.
const allowed = {
  contracts: [],
  workflow: ["contracts", "common.ts"],
  workspace: ["contracts", "workflow", "common.ts"],
  database: ["contracts", "workflow", "workspace", "common.ts"],
  api: [
    "contracts",
    "workflow",
    "workspace",
    "database",
    "common.ts",
    "config.ts",
  ],
  workers: ["contracts", "workflow", "workspace", "database", "config.ts"],
};
const files = walk("src").filter((file) => file.endsWith(".ts"));
for (const file of files) {
  const source = readFileSync(file, "utf8");
  const layer = relative("src", file).split("/")[0];
  const syntax = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  for (const node of syntax.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node))
      continue;
    if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier))
      continue;
    const dep = node.moduleSpecifier.text;
    if (dep.startsWith("@devflow/"))
      throw Error(`${file}: obsolete workspace import ${dep}`);
    if (
      ["workflow", "workspace", "common.ts"].includes(layer) &&
      /^(?:@nestjs\/|typeorm$|amqplib$|pg$)/.test(dep)
    )
      throw Error(`${file}: business rules cannot import ${dep}`);
    if (!dep.startsWith(".")) continue;
    const target = resolve(dirname(file), dep.replace(/\.js$/, ".ts"));
    if (!existsSync(target)) throw Error(`${file}: missing import ${dep}`);
    const destination = relative(resolve("src"), target).split("/")[0];
    if (destination === "..")
      throw Error(`${file}: source imports outside src`);
    if (
      layer !== destination &&
      allowed[layer] &&
      !allowed[layer].includes(destination)
    )
      throw Error(`${file}: ${layer} cannot import ${destination}`);
  }
  if (
    /CREATE\s+TABLE|ALTER\s+TABLE|DROP\s+TABLE|(?:synchronize|dropSchema|migrationsRun|installExtensions)\s*:\s*true|\.(?:synchronize|runMigrations)\s*\(/i.test(
      source,
    )
  )
    throw Error(`Runtime DDL is forbidden: ${file}`);
}
for (const path of [
  "prisma",
  "prisma.config.ts",
  "src/database/generated",
  "apps",
  "packages",
  "pnpm-workspace.yaml",
])
  if (existsSync(path))
    throw Error(`Unexpected legacy packaging or database ownership: ${path}`);
console.log(
  `Architecture checked: ${files.length} source files; business rules and Data Platform ownership verified`,
);
