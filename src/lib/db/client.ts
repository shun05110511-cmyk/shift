import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { PGlite } from "@electric-sql/pglite";

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  driver: "postgres" | "pglite";
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

class PgPoolAdapter implements DbClient {
  public readonly driver = "postgres" as const;
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>> {
    const res = await this.pool.query(sql, params);
    return {
      rows: res.rows as T[],
      rowCount: res.rowCount ?? res.rows.length,
    };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PGliteAdapter implements DbClient {
  public readonly driver = "pglite" as const;
  private pg: PGlite;

  constructor(dataDir: string) {
    if (dataDir !== "memory://") {
      fs.mkdirSync(dataDir, { recursive: true });
      this.pg = new PGlite(dataDir);
    } else {
      this.pg = new PGlite();
    }
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>> {
    const res = await this.pg.query<T>(sql, params);
    return {
      rows: res.rows,
      rowCount: res.affectedRows ?? res.rows.length,
    };
  }

  async exec(sql: string): Promise<void> {
    await this.pg.exec(sql);
  }

  async close(): Promise<void> {
    await this.pg.close();
  }
}

interface GlobalDbState {
  client?: DbClient;
  initPromise?: Promise<DbClient>;
}

const globalForDb = globalThis as unknown as { __shiftManagerDb?: GlobalDbState };
if (!globalForDb.__shiftManagerDb) {
  globalForDb.__shiftManagerDb = {};
}

function createAdapter(): DbClient {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    return new PgPoolAdapter(databaseUrl);
  }
  const configuredDir = process.env.PGLITE_DATA_DIR?.trim();
  const dataDir =
    configuredDir === "memory://"
      ? "memory://"
      : path.resolve(process.cwd(), configuredDir || "data/pgdata");
  return new PGliteAdapter(dataDir);
}

export async function getDb(): Promise<DbClient> {
  const state = globalForDb.__shiftManagerDb!;
  if (state.client) {
    return state.client;
  }
  if (!state.initPromise) {
    state.initPromise = (async () => {
      const client = createAdapter();
      const migrationPath = path.resolve(
        process.cwd(),
        "supabase",
        "migrations",
        "0001_initial_schema.sql"
      );
      const schemaSql = fs.readFileSync(migrationPath, "utf-8");
      await client.exec(schemaSql);

      // Dynamic import to avoid circular initialization
      const { seedInitialData } = await import("./seed");
      await seedInitialData(client);

      state.client = client;
      return client;
    })().catch((err) => {
      state.initPromise = undefined;
      throw err;
    });
  }
  return state.initPromise;
}

export async function resetDbForTests(): Promise<void> {
  const state = globalForDb.__shiftManagerDb!;
  if (state.client) {
    await state.client.close();
    state.client = undefined;
  }
  state.initPromise = undefined;
}
