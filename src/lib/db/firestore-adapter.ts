import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { DbClient, QueryResult } from "./client";

/**
 * 全29テーブル（外部キー親→子順）
 */
export const ALL_SYNC_TABLES = [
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

export type SyncTableName = (typeof ALL_SYNC_TABLES)[number];

const TABLE_SET = new Set<string>(ALL_SYNC_TABLES);

/**
 * ON DELETE CASCADE で連鎖削除され得る子テーブルマップ
 */
const CASCADE_CHILDREN: Record<string, SyncTableName[]> = {
  organizations: [
    "worksites",
    "user_roles",
    "app_users",
    "staff",
    "skills",
    "audit_logs",
  ],
  worksites: [
    "staff",
    "attendance_types",
    "shift_templates",
    "rule_sets",
    "staffing_requirements",
    "calendar_exceptions",
    "request_windows",
    "events",
    "schedule_months",
    "export_profiles",
  ],
  staff: [
    "staff_employment_periods",
    "staff_contract_rules",
    "staff_skills",
    "availability_requests",
    "event_staff_assignments",
    "daily_assignments",
  ],
  skills: ["staff_skills"],
  shift_templates: ["template_segments"],
  rule_sets: ["rule_revisions"],
  request_windows: ["availability_requests"],
  availability_requests: ["request_decisions"],
  events: ["event_staff_assignments"],
  schedule_months: ["schedule_versions", "solver_runs"],
  schedule_versions: ["daily_assignments", "export_history"],
  daily_assignments: ["assignment_segments"],
};

export interface SyncMeta {
  revision: number;
  updatedAt: string;
  tableRevisions: Record<string, number>;
}

export interface TableMutation {
  table: SyncTableName;
  upserts: { id: string; doc: Record<string, unknown> }[];
  deletes: string[];
}

export interface FirestoreBackend {
  getMeta(): Promise<SyncMeta | null>;
  createInitialState(
    allTables: Record<string, { id: string; doc: Record<string, unknown> }[]>,
    meta: SyncMeta
  ): Promise<boolean>;
  readCollection(table: string): Promise<Record<string, unknown>[]>;
  applyMutations(mutations: TableMutation[], nextMeta: SyncMeta): Promise<void>;
}

/**
 * Firestore に保存できない型（undefined / ネスト配列）を安全に変換しつつ
 * Firebase Console でそのまま人間が読める JSON 構造を維持する。
 */
export function encodeForFirestore(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (Array.isArray(item)) {
        return { __pg_nested_array: encodeForFirestore(item) };
      }
      return encodeForFirestore(item);
    });
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = encodeForFirestore(v);
    }
    return out;
  }
  return value;
}

export function decodeFromFirestore(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) {
    return value.map((item) => decodeFromFirestore(item));
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if ("__pg_nested_array" in obj && Object.keys(obj).length === 1) {
      return decodeFromFirestore(obj.__pg_nested_array);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = decodeFromFirestore(v);
    }
    return out;
  }
  return value;
}

/**
 * SQLが書き込み系かどうかを判定し、影響を受けるテーブル一覧（CASCADE子含む）を抽出する
 */
export function analyzeWriteSql(sql: string): {
  isWrite: boolean;
  tables: SyncTableName[];
} {
  const cleaned = sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:''|[^'])*'/g, "''")
    .trim();

  if (!/^(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|WITH)\b/i.test(cleaned)) {
    return { isWrite: false, tables: [] };
  }

  // WITH ... SELECT は読み取り専用
  if (
    /^WITH\b/i.test(cleaned) &&
    !/\b(INSERT|UPDATE|DELETE)\b/i.test(cleaned)
  ) {
    return { isWrite: false, tables: [] };
  }

  const found = new Set<SyncTableName>();
  const addWithCascade = (name: string, includeCascade: boolean) => {
    const norm = name.replace(/"/g, "").toLowerCase();
    if (!TABLE_SET.has(norm)) return;
    found.add(norm as SyncTableName);
    if (includeCascade) {
      const queue = [...(CASCADE_CHILDREN[norm] ?? [])];
      while (queue.length > 0) {
        const child = queue.shift()!;
        if (!found.has(child)) {
          found.add(child);
          for (const grand of CASCADE_CHILDREN[child] ?? []) {
            queue.push(grand);
          }
        }
      }
    }
  };

  for (const m of cleaned.matchAll(/\bINSERT\s+INTO\s+"?([a-zA-Z0-9_]+)"?/gi)) {
    addWithCascade(m[1], false);
  }
  for (const m of cleaned.matchAll(/\bUPDATE\s+(?:ONLY\s+)?"?([a-zA-Z0-9_]+)"?/gi)) {
    addWithCascade(m[1], false);
  }
  for (const m of cleaned.matchAll(/\bDELETE\s+FROM\s+(?:ONLY\s+)?"?([a-zA-Z0-9_]+)"?/gi)) {
    addWithCascade(m[1], true);
  }
  for (const m of cleaned.matchAll(/\bTRUNCATE\s+(?:TABLE\s+)?"?([a-zA-Z0-9_]+)"?/gi)) {
    addWithCascade(m[1], true);
  }

  return {
    isWrite: true,
    tables: found.size > 0 ? Array.from(found) : [...ALL_SYNC_TABLES],
  };
}

/**
 * 本番用: firebase-admin SDK による Cloud Firestore バックエンド
 * - Firebase App Hosting (Cloud Run) では引数なし initializeApp() で ADC 自動認証
 * - 外部環境では FIREBASE_SERVICE_ACCOUNT_JSON または FIREBASE_PROJECT_ID + CLIENT_EMAIL + PRIVATE_KEY に対応
 */
export class FirebaseAdminFirestoreBackend implements FirestoreBackend {
  private prefix: string;
  private dbPromise: Promise<FirebaseFirestore.Firestore> | null = null;

  constructor(prefix = "") {
    this.prefix = prefix;
  }

  private colName(table: string): string {
    return this.prefix ? `${this.prefix}${table}` : table;
  }

  private async getFirestore(): Promise<FirebaseFirestore.Firestore> {
    if (!this.dbPromise) {
      this.dbPromise = (async () => {
        const { getApps, initializeApp, cert } = await import("firebase-admin/app");
        const { getFirestore } = await import("firebase-admin/firestore");

        if (getApps().length === 0) {
          const saJsonRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
          const projectId =
            process.env.FIREBASE_PROJECT_ID?.trim() ||
            process.env.GCLOUD_PROJECT?.trim() ||
            process.env.GOOGLE_CLOUD_PROJECT?.trim();
          const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
          const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");

          if (saJsonRaw) {
            const parsed = JSON.parse(
              saJsonRaw.startsWith("{")
                ? saJsonRaw
                : Buffer.from(saJsonRaw, "base64").toString("utf-8")
            );
            initializeApp({ credential: cert(parsed), projectId: parsed.project_id || projectId });
          } else if (projectId && clientEmail && privateKey) {
            initializeApp({
              credential: cert({ projectId, clientEmail, privateKey }),
              projectId,
            });
          } else if (projectId) {
            // Firebase App Hosting / Cloud Run (ADC) または Firestore Emulator
            initializeApp({ projectId });
          } else {
            // Firebase App Hosting のデフォルト認証・プロジェクト設定を使用
            initializeApp();
          }
        }

        const databaseId = process.env.FIRESTORE_DATABASE_ID?.trim();
        const db = databaseId ? getFirestore(databaseId) : getFirestore();
        return db;
      })();
    }
    return this.dbPromise;
  }

  async getMeta(): Promise<SyncMeta | null> {
    const fsDb = await this.getFirestore();
    const snap = await fsDb.collection(this.colName("_shift_sync")).doc("meta").get();
    if (!snap.exists) return null;
    const data = snap.data() as SyncMeta | undefined;
    if (!data || typeof data.revision !== "number") return null;
    return {
      revision: data.revision,
      updatedAt: data.updatedAt ?? new Date().toISOString(),
      tableRevisions: data.tableRevisions ?? {},
    };
  }

  async createInitialState(
    allTables: Record<string, { id: string; doc: Record<string, unknown> }[]>,
    meta: SyncMeta
  ): Promise<boolean> {
    const fsDb = await this.getFirestore();
    const metaRef = fsDb.collection(this.colName("_shift_sync")).doc("meta");

    // 同時コールドスタート時の二重シード防止
    const existing = await metaRef.get();
    if (existing.exists) return false;

    const ops: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
    for (const [table, rows] of Object.entries(allTables)) {
      const col = fsDb.collection(this.colName(table));
      for (const row of rows) {
        ops.push((b) =>
          b.set(col.doc(row.id), encodeForFirestore(row.doc) as FirebaseFirestore.DocumentData)
        );
      }
    }

    // Firestore WriteBatch 上限は 500 件なので 400 件ずつ分割コミット
    for (let i = 0; i < ops.length; i += 400) {
      const batch = fsDb.batch();
      for (const op of ops.slice(i, i + 400)) {
        op(batch);
      }
      await batch.commit();
    }

    try {
      await metaRef.create(meta);
      return true;
    } catch {
      // 競合コンテナが先に作成済み
      return false;
    }
  }

  async readCollection(table: string): Promise<Record<string, unknown>[]> {
    const fsDb = await this.getFirestore();
    const snap = await fsDb.collection(this.colName(table)).get();
    return snap.docs.map((d) => decodeFromFirestore(d.data()) as Record<string, unknown>);
  }

  async applyMutations(mutations: TableMutation[], nextMeta: SyncMeta): Promise<void> {
    const fsDb = await this.getFirestore();
    const ops: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];

    for (const m of mutations) {
      const col = fsDb.collection(this.colName(m.table));
      for (const u of m.upserts) {
        ops.push((b) =>
          b.set(col.doc(u.id), encodeForFirestore(u.doc) as FirebaseFirestore.DocumentData)
        );
      }
      for (const delId of m.deletes) {
        ops.push((b) => b.delete(col.doc(delId)));
      }
    }

    const metaRef = fsDb.collection(this.colName("_shift_sync")).doc("meta");
    ops.push((b) => b.set(metaRef, nextMeta));

    for (let i = 0; i < ops.length; i += 400) {
      const batch = fsDb.batch();
      for (const op of ops.slice(i, i + 400)) {
        op(batch);
      }
      await batch.commit();
    }
  }
}

/**
 * テスト・ローカル検証用のインメモリ／ファイル永続 Firestore バックエンド
 * （実Firestoreと同じコレクション構造・同期メタデータ・リビジョン契約を検証可能）
 */
export class LocalMockFirestoreBackend implements FirestoreBackend {
  private collections = new Map<string, Map<string, Record<string, unknown>>>();
  private meta: SyncMeta | null = null;
  private persistPath: string | null;

  constructor(persistPath?: string | null) {
    this.persistPath = persistPath ?? null;
    if (this.persistPath && fs.existsSync(this.persistPath)) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk(): void {
    if (!this.persistPath || !fs.existsSync(this.persistPath)) return;
    const raw = JSON.parse(fs.readFileSync(this.persistPath, "utf-8")) as {
      meta: SyncMeta | null;
      collections: Record<string, Record<string, Record<string, unknown>>>;
    };
    this.meta = raw.meta ?? null;
    this.collections.clear();
    for (const [col, docs] of Object.entries(raw.collections ?? {})) {
      this.collections.set(col, new Map(Object.entries(docs)));
    }
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
    const out: Record<string, Record<string, Record<string, unknown>>> = {};
    for (const [col, map] of this.collections.entries()) {
      out[col] = Object.fromEntries(map.entries());
    }
    fs.writeFileSync(this.persistPath, JSON.stringify({ meta: this.meta, collections: out }), "utf-8");
  }

  async getMeta(): Promise<SyncMeta | null> {
    if (this.persistPath) this.loadFromDisk();
    return this.meta ? structuredClone(this.meta) : null;
  }

  async createInitialState(
    allTables: Record<string, { id: string; doc: Record<string, unknown> }[]>,
    meta: SyncMeta
  ): Promise<boolean> {
    if (this.persistPath) this.loadFromDisk();
    if (this.meta) return false;
    for (const [table, rows] of Object.entries(allTables)) {
      const m = new Map<string, Record<string, unknown>>();
      for (const r of rows) {
        m.set(r.id, encodeForFirestore(r.doc) as Record<string, unknown>);
      }
      this.collections.set(table, m);
    }
    this.meta = structuredClone(meta);
    this.saveToDisk();
    return true;
  }

  async readCollection(table: string): Promise<Record<string, unknown>[]> {
    if (this.persistPath) this.loadFromDisk();
    const m = this.collections.get(table);
    if (!m) return [];
    return Array.from(m.values()).map((d) => decodeFromFirestore(d) as Record<string, unknown>);
  }

  async applyMutations(mutations: TableMutation[], nextMeta: SyncMeta): Promise<void> {
    if (this.persistPath) this.loadFromDisk();
    for (const m of mutations) {
      let col = this.collections.get(m.table);
      if (!col) {
        col = new Map();
        this.collections.set(m.table, col);
      }
      for (const u of m.upserts) {
        col.set(u.id, encodeForFirestore(u.doc) as Record<string, unknown>);
      }
      for (const delId of m.deletes) {
        col.delete(delId);
      }
    }
    this.meta = structuredClone(nextMeta);
    this.saveToDisk();
  }

  /** テスト検証用: 保存されているコレクション名と件数を取得 */
  getCollectionStats(): Record<string, number> {
    const stats: Record<string, number> = {};
    for (const [k, v] of this.collections.entries()) {
      stats[k] = v.size;
    }
    return stats;
  }
}

/**
 * Cloud Firestore 永続化 × インメモリ PostgreSQL(PGlite) エンジン統合アダプタ
 *
 * - 全29テーブルを Firestore の実コレクションとしてそのまま可読JSON保存
 * - 複雑なSQL・JOIN・JSON集計・楽観的ロック(409)・28項目必須検証を100%そのまま維持
 * - `_shift_sync/meta` のリビジョン監視により Firebase App Hosting (複数Cloud Runインスタンス) でも整合性を維持
 */
export class FirestorePgAdapter implements DbClient {
  public readonly driver = "firestore" as const;
  private pg: PGlite;
  private backend: FirestoreBackend;
  private localRevision = 0;
  private localTableRevisions: Record<string, number> = {};
  private tableCache = new Map<SyncTableName, Map<string, string>>();
  private writeQueue: Promise<unknown> = Promise.resolve();
  private initialized = false;

  constructor(backend: FirestoreBackend) {
    this.pg = new PGlite();
    this.backend = backend;
    for (const t of ALL_SYNC_TABLES) {
      this.tableCache.set(t, new Map());
    }
  }

  /**
   * 初期化：スキーマ適用後、Firestore に既存データがあればロード、なければ初回シードを1回だけ一括保存
   */
  async bootstrap(
    schemaSql: string,
    seedFn: (rawClient: DbClient) => Promise<void>
  ): Promise<void> {
    if (this.initialized) return;
    await this.pg.exec(schemaSql);

    const remoteMeta = await this.backend.getMeta();
    if (remoteMeta) {
      await this.hydrateTables([...ALL_SYNC_TABLES], remoteMeta);
      this.initialized = true;
      return;
    }

    // 初回起動：インメモリPGlite上でシードを実行し、全29コレクションを一括Firestoreへ書き出す
    const rawClient: DbClient = {
      driver: "firestore",
      query: async <T = Record<string, unknown>>(sql: string, params?: unknown[]) => {
        const res = await this.pg.query<T>(sql, params);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
      exec: async (sql: string) => {
        await this.pg.exec(sql);
      },
      close: async () => {},
    };

    await seedFn(rawClient);

    const allTables: Record<string, { id: string; doc: Record<string, unknown> }[]> = {};
    const tableRevs: Record<string, number> = {};
    for (const table of ALL_SYNC_TABLES) {
      const rows = await this.readTableRowsFromPg(table);
      allTables[table] = rows;
      tableRevs[table] = 1;
      const cache = new Map<string, string>();
      for (const r of rows) {
        cache.set(r.id, JSON.stringify(r.doc));
      }
      this.tableCache.set(table, cache);
    }

    const initialMeta: SyncMeta = {
      revision: 1,
      updatedAt: new Date().toISOString(),
      tableRevisions: tableRevs,
    };
    const wonRace = await this.backend.createInitialState(allTables, initialMeta);
    if (wonRace) {
      this.localRevision = 1;
      this.localTableRevisions = tableRevs;
    } else {
      const actualMeta = await this.backend.getMeta();
      if (actualMeta) {
        await this.hydrateTables([...ALL_SYNC_TABLES], actualMeta);
      }
    }
    this.initialized = true;
  }

  private async readTableRowsFromPg(
    table: SyncTableName
  ): Promise<{ id: string; doc: Record<string, unknown> }[]> {
    const res = await this.pg.query<{ doc: Record<string, unknown> }>(
      `SELECT row_to_json(t) AS doc FROM "${table}" t`
    );
    return res.rows.map((r) => ({
      id: String(r.doc.id),
      doc: r.doc,
    }));
  }

  private async hydrateTables(
    tables: SyncTableName[],
    remoteMeta: SyncMeta
  ): Promise<void> {
    if (tables.length === 0) {
      this.localRevision = remoteMeta.revision;
      this.localTableRevisions = { ...remoteMeta.tableRevisions };
      return;
    }

    const fetched = await Promise.all(
      tables.map(async (table) => ({
        table,
        docs: await this.backend.readCollection(table),
      }))
    );

    await this.pg.exec(`SET session_replication_role = 'replica';`);
    try {
      for (const { table, docs } of fetched) {
        await this.pg.query(`DELETE FROM "${table}"`);
        if (docs.length > 0) {
          await this.pg.query(
            `INSERT INTO "${table}" SELECT * FROM jsonb_populate_recordset(NULL::"${table}", $1::jsonb)`,
            [JSON.stringify(docs)]
          );
        }
        // 正規化済みPG表現でキャッシュを更新（不要な差分書き込み防止）
        const canonical = await this.readTableRowsFromPg(table);
        const cache = new Map<string, string>();
        for (const r of canonical) {
          cache.set(r.id, JSON.stringify(r.doc));
        }
        this.tableCache.set(table, cache);
      }
    } finally {
      await this.pg.exec(`SET session_replication_role = 'origin';`);
    }

    this.localRevision = remoteMeta.revision;
    this.localTableRevisions = { ...remoteMeta.tableRevisions };
  }

  private async syncIfStale(): Promise<void> {
    if (!this.initialized) return;
    const remoteMeta = await this.backend.getMeta();
    if (!remoteMeta) return;
    if (remoteMeta.revision === this.localRevision) return;

    const dirtyTables = ALL_SYNC_TABLES.filter(
      (t) => (remoteMeta.tableRevisions[t] ?? 0) !== (this.localTableRevisions[t] ?? 0)
    );
    await this.hydrateTables(dirtyTables, remoteMeta);
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>> {
    const { isWrite, tables } = analyzeWriteSql(sql);

    if (!isWrite) {
      await this.writeQueue;
      await this.syncIfStale();
      const res = await this.pg.query<T>(sql, params);
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
      };
    }

    return this.enqueue(async () => {
      await this.syncIfStale();
      const res = await this.pg.query<T>(sql, params);

      const mutations: TableMutation[] = [];
      const changedTables: SyncTableName[] = [];

      for (const table of tables) {
        const currentRows = await this.readTableRowsFromPg(table);
        const prevCache = this.tableCache.get(table) ?? new Map<string, string>();
        const nextCache = new Map<string, string>();
        const upserts: { id: string; doc: Record<string, unknown> }[] = [];
        const deletes: string[] = [];

        for (const row of currentRows) {
          const serialized = JSON.stringify(row.doc);
          nextCache.set(row.id, serialized);
          if (prevCache.get(row.id) !== serialized) {
            upserts.push(row);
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
          this.tableCache.set(table, nextCache);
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
        await this.backend.applyMutations(mutations, nextMeta);
        this.localRevision = nextRev;
        this.localTableRevisions = nextTableRevs;
      }

      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
      };
    });
  }

  async exec(sql: string): Promise<void> {
    await this.enqueue(async () => {
      await this.pg.exec(sql);
    });
  }

  async close(): Promise<void> {
    await this.pg.close();
  }
}
