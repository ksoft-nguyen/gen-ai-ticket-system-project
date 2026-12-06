import type { DataSource } from "typeorm";
export const REQUIRED_DATA_RELEASE = "data-v0.1.0";
export async function verifyDataRelease(db: DataSource): Promise<void> {
  const rows = await db.query<Array<{ release: string }>>(
    "SELECT release FROM db_migration.schema_releases ORDER BY applied_at DESC, release DESC LIMIT 1",
  );
  if (rows[0]?.release !== REQUIRED_DATA_RELEASE)
    throw Error(
      "Unsupported data release; migrate the pinned data artifact before starting applications",
    );
}
export async function verifyWorkspaceCapability(db: DataSource): Promise<void> {
  const rows = await db.query<Array<{ name: string }>>(
    "SELECT name FROM db_migration.schema_capabilities WHERE name = $1",
    ["v12-workspace"],
  );
  if (!rows.length)
    throw Error(
      "Install the pinned v12 workspace migrations before starting the v12 API or worker",
    );
}
