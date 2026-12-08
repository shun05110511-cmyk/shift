import {
  CloudFirestoreRestBackend,
  LocalFirestoreBackend,
  parseFirebaseCredentialsFromEnv,
  type FirestoreRestBackend,
  type SyncMeta,
  type TableMutation,
} from "./firestore-rest";

export const ALL_TABLES = [
  "organizations",
  "worksites",
  "user_roles",
  "app_users",
  "staff",
  "staff_employment_periods",
  "staff_contract_rules",
  "skills",
  "staff_skills",
  "attendance_types",
  "shift_templates",
  "template_segments",
  "rule_sets",
  "rule_revisions",
  "staffing_requirements",
  "calendar_exceptions",
  "request_windows",
  "availability_requests",
  "request_decisions",
  "events",
  "event_staff_assignments",
  "schedule_months",
  "schedule_versions",
  "daily_assignments",
  "assignment_segments",
  "solver_runs",
  "export_profiles",
  "export_history",
  "audit_logs",
] as const;

export type TableName = (typeof ALL_TABLES)[number];

export type Row = Record<string, unknown> & { id: string };

/**
 * ON DELETE CASCADE 定義（親削除時に対応する子ドキュメントをFirestoreからも自動削除）
 */
const CASCADE_RULES: Partial<
  Record<TableName, { childTable: TableName; foreignKey: string }[]>
> = {
  organizations: [
    { childTable: "worksites", foreignKey: "organization_id" },
    { childTable: "user_roles", foreignKey: "organization_id" },
    { childTable: "app_users", foreignKey: "organization_id" },
    { childTable: "staff", foreignKey: "organization_id" },
    { childTable: "skills", foreignKey: "organization_id" },
    { childTable: "audit_logs", foreignKey: "organization_id" },
  ],
  worksites: [
    { childTable: "staff", foreignKey: "worksite_id" },
    { childTable: "attendance_types", foreignKey: "worksite_id" },
    { childTable: "shift_templates", foreignKey: "worksite_id" },
    { childTable: "rule_sets", foreignKey: "worksite_id" },
    { childTable: "staffing_requirements", foreignKey: "worksite_id" },
    { childTable: "calendar_exceptions", foreignKey: "worksite_id" },
    { childTable: "request_windows", foreignKey: "worksite_id" },
    { childTable: "events", foreignKey: "worksite_id" },
    { childTable: "schedule_months", foreignKey: "worksite_id" },
    { childTable: "export_profiles", foreignKey: "worksite_id" },
  ],
  staff: [
    { childTable: "staff_employment_periods", foreignKey: "staff_id" },
    { childTable: "staff_contract_rules", foreignKey: "staff_id" },
    { childTable: "staff_skills", foreignKey: "staff_id" },
    { childTable: "availability_requests", foreignKey: "staff_id" },
    { childTable: "event_staff_assignments", foreignKey: "staff_id" },
    { childTable: "daily_assignments", foreignKey: "staff_id" },
  ],
  skills: [{ childTable: "staff_skills", foreignKey: "skill_id" }],
  shift_templates: [{ childTable: "template_segments", foreignKey: "shift_template_id" }],
  rule_sets: [{ childTable: "rule_revisions", foreignKey: "rule_set_id" }],
  request_windows: [{ childTable: "availability_requests", foreignKey: "request_window_id" }],
  availability_requests: [
    { childTable: "request_decisions", foreignKey: "availability_request_id" },
  ],
  events: [{ childTable: "event_staff_assignments", foreignKey: "event_id" }],
  schedule_months: [
    { childTable: "schedule_versions", foreignKey: "schedule_month_id" },
    { childTable: "solver_runs", foreignKey: "schedule_month_id" },
  ],
  schedule_versions: [
    { childTable: "daily_assignments", foreignKey: "schedule_version_id" },
    { childTable: "export_history", foreignKey: "schedule_version_id" },
  ],
  daily_assignments: [
    { childTable: "assignment_segments", foreignKey: "daily_assignment_id" },
  ],
};

export interface StoreTx {
  all<T = Row>(table: TableName): T[];
  byId<T = Row>(table: TableName, id: string): T | undefined;
  find<T = Row>(table: TableName, pred: (row: T) => boolean): T | undefined;
  filter<T = Row>(table: TableName, pred: (row: T) => boolean): T[];
  insert<T extends Record<string, unknown>>(table: TableName, data: T): T & { id: string };
  update<T = Row>(
    table: TableName,
    id: string,
    patch: Record<string, unknown>,
    expectedLockVersion?: number
  ): T | null;
  deleteById(table: TableName, id: string): boolean;
  deleteWhere<T = Row>(table: TableName, pred: (row: T) => boolean): number;
}

/**
 * Cloudflare Workers & Node.js 完全互換・29コレクション管理エンジン
 * - WASM / gRPC / pg 依存ゼロ（超軽量・数KB）
 * - `_shift_sync/meta` によるマルチワーカー間リビジョン同期＆楽観的ロック完全対応
 */
export class ShiftStore {
  public readonly backend: FirestoreRestBackend;
  private tables = new Map<TableName, Map<string, Row>>();
  private serializedCache = new Map<TableName, Map<string, string>>();
  private localRevision = 0;
  private localTableRevisions: Record<string, number> = {};
  private writeQueue: Promise<unknown> = Promise.resolve();
  private initialized = false;

  constructor(backend: FirestoreRestBackend) {
    this.backend = backend;
    for (const t of ALL_TABLES) {
      this.tables.set(t, new Map());
      this.serializedCache.set(t, new Map());
    }
  }

  get driver(): "firestore" | "local-memory" | "local-file" {
    return this.backend.mode === "firestore-rest" ? "firestore" : this.backend.mode;
  }

  get tableCount(): number {
    return ALL_TABLES.length;
  }

  async bootstrap(seedFn: (tx: StoreTx) => void): Promise<void> {
    if (this.initialized) return;

    const remoteMeta = await this.backend.getMeta();
    if (remoteMeta) {
      await this.hydrateTables([...ALL_TABLES], remoteMeta);
      this.initialized = true;
      return;
    }

    // 初回起動：全29コレクションをシードして Firestore へ一括保存
    const touched = new Set<TableName>();
    const tx = this.createTx(touched);
    seedFn(tx);

    const allTablesPayload: Record<string, { id: string; doc: Record<string, unknown> }[]> = {};
    const tableRevs: Record<string, number> = {};

    for (const table of ALL_TABLES) {
      const map = this.tables.get(table)!;
      const cache = new Map<string, string>();
      const list: { id: string; doc: Record<string, unknown> }[] = [];
      for (const [id, row] of map.entries()) {
        list.push({ id, doc: row });
        cache.set(id, JSON.stringify(row));
      }
      allTablesPayload[table] = list;
      tableRevs[table] = 1;
      this.serializedCache.set(table, cache);
    }

    const initialMeta: SyncMeta = {
      revision: 1,
      updatedAt: new Date().toISOString(),
      tableRevisions: tableRevs,
    };

    const won = await this.backend.createInitialState(allTablesPayload, initialMeta);
    if (won) {
      this.localRevision = 1;
      this.localTableRevisions = tableRevs;
    } else {
      const actualMeta = await this.backend.getMeta();
      if (actualMeta) {
        await this.hydrateTables([...ALL_TABLES], actualMeta);
      }
    }
    this.initialized = true;
  }

  private async hydrateTables(tables: TableName[], remoteMeta: SyncMeta): Promise<void> {
    if (tables.length === 0) {
      this.localRevision = remoteMeta.revision;
      this.localTableRevisions = { ...remoteMeta.tableRevisions };
      return;
    }

    const loaded = await Promise.all(
      tables.map(async (table) => ({
        table,
        docs: await this.backend.readCollection(table),
      }))
    );

    for (const { table, docs } of loaded) {
      const map = new Map<string, Row>();
      const cache = new Map<string, string>();
      for (const raw of docs) {
        const id = String(raw.id);
        const row = { ...raw, id } as Row;
        map.set(id, row);
        cache.set(id, JSON.stringify(row));
      }
      this.tables.set(table, map);
      this.serializedCache.set(table, cache);
    }

    this.localRevision = remoteMeta.revision;
    this.localTableRevisions = { ...remoteMeta.tableRevisions };
  }

  async sync(): Promise<void> {
    if (!this.initialized) return;
    await this.writeQueue;
    const remoteMeta = await this.backend.getMeta();
    if (!remoteMeta) return;
    if (remoteMeta.revision === this.localRevision) return;

    const dirtyTables = ALL_TABLES.filter(
      (t) => (remoteMeta.tableRevisions[t] ?? 0) !== (this.localTableRevisions[t] ?? 0)
    );
    await this.hydrateTables(dirtyTables, remoteMeta);
  }

  private async syncInsideWrite(): Promise<void> {
    if (!this.initialized) return;
    const remoteMeta = await this.backend.getMeta();
    if (!remoteMeta) return;
    if (remoteMeta.revision === this.localRevision) return;

    const dirtyTables = ALL_TABLES.filter(
      (t) => (remoteMeta.tableRevisions[t] ?? 0) !== (this.localTableRevisions[t] ?? 0)
    );
    await this.hydrateTables(dirtyTables, remoteMeta);
  }

  /**
   * 読み取り系（最新リビジョンへ自動同期してから取得）
   */
  async read<R>(fn: (reader: Pick<StoreTx, "all" | "byId" | "find" | "filter">) => R): Promise<R> {
    await this.sync();
    const reader = this.createReader();
    return fn(reader);
  }

  private createReader(): Pick<StoreTx, "all" | "byId" | "find" | "filter"> {
    return {
      all: <T = Row>(table: TableName): T[] => {
        return Array.from(this.tables.get(table)!.values()).map((r) => structuredClone(r) as T);
      },
      byId: <T = Row>(table: TableName, id: string): T | undefined => {
        const r = this.tables.get(table)!.get(id);
        return r ? (structuredClone(r) as T) : undefined;
      },
      find: <T = Row>(table: TableName, pred: (row: T) => boolean): T | undefined => {
        for (const r of this.tables.get(table)!.values()) {
          if (pred(r as T)) return structuredClone(r) as T;
        }
        return undefined;
      },
      filter: <T = Row>(table: TableName, pred: (row: T) => boolean): T[] => {
        const out: T[] = [];
        for (const r of this.tables.get(table)!.values()) {
          if (pred(r as T)) out.push(structuredClone(r) as T);
        }
        return out;
      },
    };
  }

  private createTx(touched: Set<TableName>): StoreTx {
    const reader = this.createReader();

    const deleteRecursive = (table: TableName, id: string): boolean => {
      const map = this.tables.get(table)!;
      if (!map.has(id)) return false;
      map.delete(id);
      touched.add(table);

      const cascades = CASCADE_RULES[table] ?? [];
      for (const { childTable, foreignKey } of cascades) {
        const childMap = this.tables.get(childTable)!;
        const childIds: string[] = [];
        for (const [cid, crow] of childMap.entries()) {
          if (crow[foreignKey] === id) {
            childIds.push(cid);
          }
        }
        for (const cid of childIds) {
          deleteRecursive(childTable, cid);
        }
      }
      return true;
    };

    return {
      ...reader,
      insert: <T extends Record<string, unknown>>(table: TableName, data: T): T & { id: string } => {
        const now = new Date().toISOString();
        const id = typeof data.id === "string" && data.id ? data.id : crypto.randomUUID();
        const row = structuredClone({
          created_at: now,
          updated_at: now,
          ...data,
          id,
        }) as unknown as Row;
        this.tables.get(table)!.set(id, row);
        touched.add(table);
        return structuredClone(row) as unknown as T & { id: string };
      },
      update: <T = Row>(
        table: TableName,
        id: string,
        patch: Record<string, unknown>,
        expectedLockVersion?: number
      ): T | null => {
        const map = this.tables.get(table)!;
        const existing = map.get(id);
        if (!existing) return null;
        if (expectedLockVersion !== undefined) {
          if (Number(existing.lock_version ?? 1) !== expectedLockVersion) {
            return null;
          }
        }
        const now = new Date().toISOString();
        const next: Row = structuredClone({
          ...existing,
          ...patch,
          id,
          updated_at: now,
        }) as Row;
        if (expectedLockVersion !== undefined && !("lock_version" in patch)) {
          next.lock_version = expectedLockVersion + 1;
        }
        map.set(id, next);
        touched.add(table);
        return structuredClone(next) as T;
      },
      deleteById: (table: TableName, id: string): boolean => {
        return deleteRecursive(table, id);
      },
      deleteWhere: <T = Row>(table: TableName, pred: (row: T) => boolean): number => {
        const map = this.tables.get(table)!;
        const ids: string[] = [];
        for (const [id, row] of map.entries()) {
          if (pred(row as T)) ids.push(id);
        }
        let count = 0;
        for (const id of ids) {
          if (deleteRecursive(table, id)) count++;
        }
        return count;
      },
    };
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  /**
   * 書き込みトランザクション：
   * 1. リモート変更があれば同期
   * 2. メモリ上で原子的に変更（エラー時はロールバック）
   * 3. 差分のみを Firestore REST `:commit` で一括永続化しリビジョン更新
   */
  async mutate<R>(fn: (tx: StoreTx) => R | Promise<R>): Promise<R> {
    return this.enqueue(async () => {
      await this.syncInsideWrite();

      const touched = new Set<TableName>();
      // 例外時のロールバック用バックアップ
      const snapshotBefore = new Map<TableName, Map<string, Row>>();
      for (const t of ALL_TABLES) {
        snapshotBefore.set(t, new Map(this.tables.get(t)!));
      }

      let result: R;
      try {
        const tx = this.createTx(touched);
        result = await fn(tx);
      } catch (err) {
        for (const [t, m] of snapshotBefore.entries()) {
          this.tables.set(t, m);
        }
        throw err;
      }

      if (touched.size === 0) {
        return result;
      }

      const mutations: TableMutation[] = [];
      const changedTables: TableName[] = [];

      for (const table of touched) {
        const currentMap = this.tables.get(table)!;
        const prevCache = this.serializedCache.get(table)!;
        const nextCache = new Map<string, string>();
        const upserts: { id: string; doc: Record<string, unknown> }[] = [];
        const deletes: string[] = [];

        for (const [id, row] of currentMap.entries()) {
          const s = JSON.stringify(row);
          nextCache.set(id, s);
          if (prevCache.get(id) !== s) {
            upserts.push({ id, doc: row });
          }
        }
        for (const oldId of prevCache.keys()) {
          if (!nextCache.has(oldId)) {
            deletes.push(oldId);
          }
        }

        if (upserts.length > 0 || deletes.length > 0) {
          mutations.push({ table, upserts, deletes });
          changedTables.push(table);
          this.serializedCache.set(table, nextCache);
        }
      }

      if (mutations.length > 0) {
        const nextRev = this.localRevision + 1;
        const nextTableRevs = { ...this.localTableRevisions };
        for (const t of changedTables) {
          nextTableRevs[t] = nextRev;
        }
        const nextMeta: SyncMeta = {
          revision: nextRev,
          updatedAt: new Date().toISOString(),
          tableRevisions: nextTableRevs,
        };
        try {
          await this.backend.applyMutations(mutations, nextMeta);
          this.localRevision = nextRev;
          this.localTableRevisions = nextTableRevs;
        } catch (err) {
          // Firestore反映失敗時はメモリ状態もロールバック
          for (const [t, m] of snapshotBefore.entries()) {
            this.tables.set(t, m);
            const c = new Map<string, string>();
            for (const [id, row] of m.entries()) {
              c.set(id, JSON.stringify(row));
            }
            this.serializedCache.set(t, c);
          }
          throw err;
        }
      }

      return result;
    });
  }
}

interface GlobalStoreState {
  store?: ShiftStore;
  initPromise?: Promise<ShiftStore>;
}

const globalForStore = globalThis as unknown as { __shiftManagerStore?: GlobalStoreState };
if (!globalForStore.__shiftManagerStore) {
  globalForStore.__shiftManagerStore = {};
}

function createBackendFromEnv(): FirestoreRestBackend {
  const localFile = process.env.FIRESTORE_LOCAL_FILE?.trim();
  if (localFile) {
    return new LocalFirestoreBackend(localFile);
  }
  const creds = parseFirebaseCredentialsFromEnv();
  if (creds) {
    return new CloudFirestoreRestBackend(creds, {
      databaseId: process.env.FIRESTORE_DATABASE_ID?.trim() || "(default)",
      prefix: process.env.FIRESTORE_COLLECTION_PREFIX?.trim() || "",
    });
  }
  // ローカル開発・テスト既定（NODE_ENV=test または memory:// はインメモリ、それ以外は data/firestore-local.json）
  const pgliteDir = process.env.PGLITE_DATA_DIR?.trim();
  if (pgliteDir === "memory://") {
    return new LocalFirestoreBackend("memory://");
  }
  // Cloudflare Workers 上で未設定の場合はインメモリ動作（環境変数設定で即Firestore永続化）
  const isWorkersRuntime =
    typeof process === "undefined" ||
    Boolean((globalThis as Record<string, unknown>).WebSocketPair) ||
    process.env.CF_PAGES === "1" ||
    Boolean(process.env.CLOUDFLARE_ENV);
  if (isWorkersRuntime) {
    return new LocalFirestoreBackend("memory://");
  }
  return new LocalFirestoreBackend(
    pgliteDir ? `${pgliteDir}/firestore-local.json` : "data/firestore-local.json"
  );
}

export async function getStore(): Promise<ShiftStore> {
  const state = globalForStore.__shiftManagerStore!;
  if (state.store) return state.store;

  if (!state.initPromise) {
    state.initPromise = (async () => {
      const backend = createBackendFromEnv();
      const store = new ShiftStore(backend);
      const { seedStoreData } = await import("./seed-store");
      await store.bootstrap(seedStoreData);
      state.store = store;
      return store;
    })().catch((err) => {
      state.initPromise = undefined;
      throw err;
    });
  }
  return state.initPromise;
}

export function resetStoreForTests(): void {
  const state = globalForStore.__shiftManagerStore!;
  state.store = undefined;
  state.initPromise = undefined;
}
