export type Row = Record<string, unknown>;
export interface WorkspaceActor {
  userId: string;
  tenantId: string;
}
export interface WorkspaceStore {
  find(table: string, where?: Row): Promise<Row[]>;
  insert(table: string, row: Row): Promise<Row>;
  update(table: string, where: Row, changes: Row): Promise<Row[]>;
  remove(table: string, where: Row): Promise<void>;
  transaction<T>(
    scope: string,
    action: (store: WorkspaceStore) => Promise<T>,
  ): Promise<T>;
}
export const text = (value: unknown): string =>
  typeof value === "string" ? value : "";
export const object = (value: unknown): Row =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : {};
export const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.map(object) : [];
