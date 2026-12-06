import type { Row, WorkspaceStore } from "../../dist/workspace/types.js";
export class CopilotMemoryStore implements WorkspaceStore {
  tables: Record<string, Row[]> = {};
  private queue: Promise<unknown> = Promise.resolve();
  async find(table: string, where: Row = {}) {
    return structuredClone(
      (this.tables[table] ?? []).filter((r) =>
        Object.entries(where).every(([k, v]) => r[k] === v),
      ),
    );
  }
  async insert(table: string, r: Row) {
    const value = structuredClone({
      created_at: new Date().toISOString(),
      ...r,
    });
    (this.tables[table] ??= []).push(value);
    return value;
  }
  async update(table: string, where: Row, changes: Row) {
    const found = (this.tables[table] ?? []).filter((r) =>
      Object.entries(where).every(([k, v]) => r[k] === v),
    );
    for (const r of found) Object.assign(r, structuredClone(changes));
    return structuredClone(found);
  }
  async remove(table: string, where: Row) {
    this.tables[table] = (this.tables[table] ?? []).filter(
      (r) => !Object.entries(where).every(([k, v]) => r[k] === v),
    );
  }
  async transaction<T>(
    _scope: string,
    action: (store: WorkspaceStore) => Promise<T>,
  ): Promise<T> {
    const prior = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prior;
    const original = structuredClone(this.tables);
    try {
      const tx: WorkspaceStore = {
        find: this.find.bind(this),
        insert: this.insert.bind(this),
        update: this.update.bind(this),
        remove: this.remove.bind(this),
        transaction: async (_scope, callback) => callback(tx),
      };
      return await action(tx);
    } catch (error) {
      this.tables = original;
      throw error;
    } finally {
      release();
    }
  }
}
