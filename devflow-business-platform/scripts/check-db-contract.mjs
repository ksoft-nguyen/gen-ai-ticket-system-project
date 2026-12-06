import assert from "node:assert/strict";
import { createDatabase } from "../dist/database/database.js";
import { resourceEntity } from "../dist/database/entities.js";
import {
  verifyDataRelease,
  verifyWorkspaceCapability,
} from "../dist/database/data-release.js";
assert.ok(
  process.env.DATABASE_URL,
  "DATABASE_URL is required for the read-only database check",
);
const db = createDatabase(process.env.DATABASE_URL);
try {
  await db.initialize();
  await verifyDataRelease(db);
  await verifyWorkspaceCapability(db);
  const rows = await db.query(
    "SELECT table_schema, table_name, column_name, data_type, is_nullable, character_maximum_length FROM information_schema.columns WHERE table_schema IN ('business','knowledge','ai')",
  );
  const types = {
    varchar: "character varying",
    char: "character",
    timestamp: "timestamp without time zone",
    timestamptz: "timestamp with time zone",
  };
  let checked = 0;
  for (const entity of db.entityMetadatas) {
    if (entity.tableType === "view") continue;
    for (const column of entity.columns) {
      const actual = rows.find(
        (row) =>
          row.table_schema === entity.schema &&
          row.table_name === entity.tableName &&
          row.column_name === column.databaseName,
      );
      const name = `${entity.schema}.${entity.tableName}.${column.databaseName}`;
      assert.ok(actual, `Missing mapped column ${name}`);
      const type = db.driver.normalizeType(column);
      assert.equal(
        actual.data_type,
        types[type] ?? type,
        `SQL type changed for ${name}`,
      );
      assert.equal(
        actual.is_nullable,
        column.isNullable ? "YES" : "NO",
        `Nullability changed for ${name}`,
      );
      if (column.length)
        assert.equal(
          actual.character_maximum_length,
          Number(column.length),
          `Length changed for ${name}`,
        );
      checked++;
    }
  }
  assert.ok(
    checked >= 410,
    "Runtime mappings must cover the baseline database contract",
  );
  await db
    .getRepository(resourceEntity("projects"))
    .createQueryBuilder("project")
    .limit(1)
    .getMany();
  console.log(
    JSON.stringify({
      status: "passed",
      checks: [
        "typeorm-runtime-mapping",
        "data-release-pin",
        "workspace-capability",
        "readonly-query",
      ],
      mapped_columns: checked,
    }),
  );
} finally {
  if (db.isInitialized) await db.destroy();
}
