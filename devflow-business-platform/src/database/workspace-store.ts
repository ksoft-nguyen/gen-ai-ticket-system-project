import {
  DataSource,
  QueryFailedError,
  type EntityManager,
  type WhereExpressionBuilder,
} from "typeorm";
import { DomainError } from "../common.js";
import { type Row, type WorkspaceStore } from "../workspace/types.js";
import { resourceEntity } from "./entities.js";

export class TypeOrmWorkspaceStore implements WorkspaceStore {
  private readonly manager: EntityManager;
  private queries: Promise<unknown> = Promise.resolve();
  constructor(db: DataSource | EntityManager) {
    this.manager = db instanceof DataSource ? db.manager : db;
  }
  private repository(table: string) {
    return this.manager.getRepository(resourceEntity(table));
  }
  private execute<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.manager.queryRunner?.isTransactionActive) return operation();
    // A transaction owns one PostgreSQL connection, so queries share its sequence.
    const result = this.queries.then(operation);
    this.queries = result;
    return result;
  }
  private validate(table: string, input: Row): void {
    const metadata = this.repository(table).metadata;
    for (const [key, value] of Object.entries(input)) {
      if (!metadata.findColumnWithPropertyName(key))
        throw Error("Unknown persisted column");
      if (value === undefined || typeof value === "function")
        throw Error("Invalid SQL value");
    }
  }
  private where(
    query: WhereExpressionBuilder,
    table: string,
    where: Row,
  ): void {
    this.validate(table, where);
    const metadata = this.repository(table).metadata;
    query.where("TRUE");
    for (const [index, [key, value]] of Object.entries(where).entries()) {
      const column = metadata.findColumnWithPropertyName(key)!;
      const name = this.manager.dataSource.driver.escape(column.databaseName);
      query.andWhere(
        value === null ? `${name} IS NULL` : `${name} = :where_${index}`,
        { [`where_${index}`]: value },
      );
    }
  }
  private decode(table: string, raw: Row): Row {
    const result = { ...raw };
    for (const column of this.repository(table).metadata.columns) {
      if (column.propertyName === column.databaseName) continue;
      result[column.propertyName] = raw[column.databaseName];
      delete result[column.databaseName];
    }
    return JSON.parse(
      JSON.stringify(result, (_, value: unknown) =>
        typeof value === "bigint" ? value.toString() : value,
      ),
    ) as Row;
  }
  async find(table: string, where: Row = {}): Promise<Row[]> {
    const query = this.repository(table)
      .createQueryBuilder("record")
      .select("record.*")
      .limit(10001);
    this.where(query, table, where);
    const result = await this.execute(() => query.getRawMany<Row>());
    if (result.length > 10000)
      throw new DomainError(
        "QUERY_TOO_BROAD",
        "Narrow the requested scope before loading more records",
        422,
      );
    return result.map((row) => this.decode(table, row));
  }
  async insert(table: string, row: Row): Promise<Row> {
    this.validate(table, row);
    if (this.repository(table).metadata.tableType === "view")
      throw Error("Read-only persisted resource");
    const query = this.repository(table)
      .createQueryBuilder()
      .insert()
      .values(row)
      .returning("*");
    const result = await this.execute(() => query.execute());
    return this.decode(table, (result.raw as Row[])[0]!);
  }
  async update(table: string, where: Row, changes: Row): Promise<Row[]> {
    if (!Object.keys(where).length) throw Error("Unbounded update denied");
    this.validate(table, changes);
    if (this.repository(table).metadata.tableType === "view")
      throw Error("Read-only persisted resource");
    const query = this.repository(table)
      .createQueryBuilder()
      .update()
      .set(changes)
      .returning("*");
    this.where(query, table, where);
    const result = await this.execute(() => query.execute());
    return (result.raw as Row[]).map((row) => this.decode(table, row));
  }
  async remove(table: string, where: Row): Promise<void> {
    if (!Object.keys(where).length) throw Error("Unbounded delete denied");
    if (this.repository(table).metadata.tableType === "view")
      throw Error("Read-only persisted resource");
    const query = this.repository(table).createQueryBuilder().delete();
    this.where(query, table, where);
    await this.execute(() => query.execute());
  }
  async transaction<T>(
    scope: string,
    action: (store: WorkspaceStore) => Promise<T>,
  ): Promise<T> {
    if (this.manager.queryRunner?.isTransactionActive) return action(this);
    try {
      return await this.manager.transaction(async (manager) => {
        await manager.query("SET LOCAL lock_timeout = '10s'");
        await manager.query("SET LOCAL statement_timeout = '20s'");
        await manager.query(
          "SET LOCAL idle_in_transaction_session_timeout = '20s'",
        );
        await manager.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
          [scope],
        );
        return action(new TypeOrmWorkspaceStore(manager));
      });
    } catch (error) {
      const code =
        error instanceof QueryFailedError
          ? (error.driverError as { code?: string }).code
          : undefined;
      if (code && ["23505", "40001", "40P01", "55P03"].includes(code))
        throw new DomainError(
          "CONCURRENT_CHANGE",
          "Reload the current state",
          409,
        );
      throw error;
    }
  }
}
