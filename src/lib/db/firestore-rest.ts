/**
 * Cloudflare Workers / Node.js 両対応 純粋 fetch + WebCrypto RS256 による
 * Google Cloud Firestore REST API クライアント。
 *
 * - gRPC / firebase-admin / WASM に一切依存しないため Cloudflare Workers でそのまま動作
 * - Service Account JSON（FIREBASE_SERVICE_ACCOUNT_JSON または個別3環境変数）で
 *   Google OAuth2 アクセストークンを自動発行・50分間キャッシュ
 */

export interface SyncMeta {
  revision: number;
  updatedAt: string;
  tableRevisions: Record<string, number>;
}

export interface TableMutation {
  table: string;
  upserts: { id: string; doc: Record<string, unknown> }[];
  deletes: string[];
}

export interface FirestoreRestBackend {
  readonly mode: "firestore-rest" | "local-memory" | "local-file";
  getMeta(): Promise<SyncMeta | null>;
  createInitialState(
    allTables: Record<string, { id: string; doc: Record<string, unknown> }[]>,
    meta: SyncMeta
  ): Promise<boolean>;
  readCollection(table: string): Promise<Record<string, unknown>[]>;
  applyMutations(mutations: TableMutation[], nextMeta: SyncMeta): Promise<void>;
}

interface ServiceAccountCreds {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

// ---- Base64URL & PEM helpers (Web Standard, zero Node Buffer dependency) ----

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function strToBase64Url(str: string): string {
  return toBase64Url(new TextEncoder().encode(str));
}

function pemToPkcs8ArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const raw = atob(b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes.buffer;
}

// ---- JS <-> Firestore REST Value conversion ----

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === "boolean") {
    return { booleanValue: val };
  }
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return { nullValue: null };
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === "string") {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) =>
          Array.isArray(item)
            ? toFirestoreValue({ __nested_array: item })
            : toFirestoreValue(item)
        ),
      },
    };
  }
  if (typeof val === "object") {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(fv: FirestoreValue | undefined): unknown {
  if (!fv || "nullValue" in fv) return null;
  if ("booleanValue" in fv) return fv.booleanValue;
  if ("integerValue" in fv) return Number(fv.integerValue);
  if ("doubleValue" in fv) return fv.doubleValue;
  if ("stringValue" in fv) return fv.stringValue;
  if ("arrayValue" in fv) {
    const vals = fv.arrayValue.values ?? [];
    return vals.map((v) => fromFirestoreValue(v));
  }
  if ("mapValue" in fv) {
    const fields = fv.mapValue.fields ?? {};
    const keys = Object.keys(fields);
    if (keys.length === 1 && keys[0] === "__nested_array") {
      return fromFirestoreValue(fields.__nested_array);
    }
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      obj[k] = fromFirestoreValue(v);
    }
    return obj;
  }
  return null;
}

export function docToFields(doc: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(doc)) {
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export function fieldsToDoc(
  fields: Record<string, FirestoreValue> | undefined
): Record<string, unknown> {
  if (!fields) return {};
  const obj: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    obj[k] = fromFirestoreValue(v);
  }
  return obj;
}

export function parseFirebaseCredentialsFromEnv(): ServiceAccountCreds | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    const decoded = rawJson.startsWith("{")
      ? rawJson
      : new TextDecoder().decode(
          Uint8Array.from(atob(rawJson), (c) => c.charCodeAt(0))
        );
    const parsed = JSON.parse(decoded) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    if (parsed.project_id && parsed.client_email && parsed.private_key) {
      return {
        projectId: parsed.project_id,
        clientEmail: parsed.client_email,
        privateKey: parsed.private_key.replace(/\\n/g, "\n"),
      };
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim()?.replace(/\\n/g, "\n");
  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }
  return null;
}

/**
 * 本番用: Google Cloud Firestore REST API バックエンド（Cloudflare Workers / Node.js 両対応）
 */
export class CloudFirestoreRestBackend implements FirestoreRestBackend {
  public readonly mode = "firestore-rest" as const;
  private creds: ServiceAccountCreds;
  private databaseId: string;
  private prefix: string;
  private cachedToken: { token: string; expiresAt: number } | null = null;
  private importedKeyPromise: Promise<CryptoKey> | null = null;

  constructor(creds: ServiceAccountCreds, opts?: { databaseId?: string; prefix?: string }) {
    this.creds = creds;
    this.databaseId = opts?.databaseId || "(default)";
    this.prefix = opts?.prefix || "";
  }

  private colName(table: string): string {
    return this.prefix ? `${this.prefix}${table}` : table;
  }

  private get docBasePath(): string {
    return `projects/${this.creds.projectId}/databases/${this.databaseId}/documents`;
  }

  private get apiBaseUrl(): string {
    return `https://firestore.googleapis.com/v1/${this.docBasePath}`;
  }

  private async getSigningKey(): Promise<CryptoKey> {
    if (!this.importedKeyPromise) {
      const pkcs8 = pemToPkcs8ArrayBuffer(this.creds.privateKey);
      this.importedKeyPromise = crypto.subtle.importKey(
        "pkcs8",
        pkcs8,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"]
      );
    }
    return this.importedKeyPromise;
  }

  private async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.cachedToken && now < this.cachedToken.expiresAt - 120_000) {
      return this.cachedToken.token;
    }

    const iat = Math.floor(now / 1000);
    const exp = iat + 3600;
    const header = strToBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const payload = strToBase64Url(
      JSON.stringify({
        iss: this.creds.clientEmail,
        scope: "https://www.googleapis.com/auth/datastore",
        aud: "https://oauth2.googleapis.com/token",
        iat,
        exp,
      })
    );
    const signingInput = `${header}.${payload}`;
    const key = await this.getSigningKey();
    const sigBuf = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(signingInput)
    );
    const assertion = `${signingInput}.${toBase64Url(new Uint8Array(sigBuf))}`;

    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Firebase OAuth2 トークン取得失敗 (${res.status}): ${txt}`);
    }
    const json = (await res.json()) as { access_token: string; expires_in?: number };
    this.cachedToken = {
      token: json.access_token,
      expiresAt: now + (json.expires_in ?? 3600) * 1000,
    };
    return this.cachedToken.token;
  }

  private async commitWrites(writes: unknown[]): Promise<void> {
    if (writes.length === 0) return;
    const token = await this.getAccessToken();
    const commitUrl = `${this.apiBaseUrl}:commit`;

    for (let i = 0; i < writes.length; i += 400) {
      const chunk = writes.slice(i, i + 400);
      const res = await fetch(commitUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ writes: chunk }),
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Firestore コミット失敗 (${res.status}): ${txt}`);
      }
    }
  }

  async getMeta(): Promise<SyncMeta | null> {
    const token = await this.getAccessToken();
    const url = `${this.apiBaseUrl}/${encodeURIComponent(this.colName("_shift_sync"))}/meta`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Firestore メタデータ読込失敗 (${res.status}): ${txt}`);
    }
    const raw = (await res.json()) as { fields?: Record<string, FirestoreValue> };
    const doc = fieldsToDoc(raw.fields);
    if (typeof doc.revision !== "number") return null;
    return {
      revision: doc.revision,
      updatedAt: String(doc.updatedAt ?? new Date().toISOString()),
      tableRevisions: (doc.tableRevisions as Record<string, number>) ?? {},
    };
  }

  async createInitialState(
    allTables: Record<string, { id: string; doc: Record<string, unknown> }[]>,
    meta: SyncMeta
  ): Promise<boolean> {
    const existing = await this.getMeta();
    if (existing) return false;

    const writes: unknown[] = [];
    for (const [table, rows] of Object.entries(allTables)) {
      const col = this.colName(table);
      for (const r of rows) {
        writes.push({
          update: {
            name: `${this.docBasePath}/${col}/${r.id}`,
            fields: docToFields(r.doc),
          },
        });
      }
    }
    await this.commitWrites(writes);

    // メタデータは exists=false 前提条件付きで作成（同時コールドスタート競合保護）
    const token = await this.getAccessToken();
    const metaName = `${this.docBasePath}/${this.colName("_shift_sync")}/meta`;
    const res = await fetch(`${this.apiBaseUrl}:commit`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        writes: [
          {
            currentDocument: { exists: false },
            update: {
              name: metaName,
              fields: docToFields(meta as unknown as Record<string, unknown>),
            },
          },
        ],
      }),
    });
    if (res.status === 409 || res.status === 400) {
      return false;
    }
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Firestore 初期メタ作成失敗 (${res.status}): ${txt}`);
    }
    return true;
  }

  async readCollection(table: string): Promise<Record<string, unknown>[]> {
    const token = await this.getAccessToken();
    const col = encodeURIComponent(this.colName(table));
    const docs: Record<string, unknown>[] = [];
    let pageToken: string | undefined;

    do {
      const qs = new URLSearchParams({ pageSize: "1000" });
      if (pageToken) qs.set("pageToken", pageToken);
      const url = `${this.apiBaseUrl}/${col}?${qs.toString()}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (res.status === 404) return [];
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Firestore コレクション読込失敗 (${table} / ${res.status}): ${txt}`);
      }
      const json = (await res.json()) as {
        documents?: { fields?: Record<string, FirestoreValue> }[];
        nextPageToken?: string;
      };
      for (const d of json.documents ?? []) {
        docs.push(fieldsToDoc(d.fields));
      }
      pageToken = json.nextPageToken;
    } while (pageToken);

    return docs;
  }

  async applyMutations(mutations: TableMutation[], nextMeta: SyncMeta): Promise<void> {
    const writes: unknown[] = [];
    for (const m of mutations) {
      const col = this.colName(m.table);
      for (const u of m.upserts) {
        writes.push({
          update: {
            name: `${this.docBasePath}/${col}/${u.id}`,
            fields: docToFields(u.doc),
          },
        });
      }
      for (const delId of m.deletes) {
        writes.push({
          delete: `${this.docBasePath}/${col}/${delId}`,
        });
      }
    }

    writes.push({
      update: {
        name: `${this.docBasePath}/${this.colName("_shift_sync")}/meta`,
        fields: docToFields(nextMeta as unknown as Record<string, unknown>),
      },
    });

    await this.commitWrites(writes);
  }
}

/**
 * ローカル開発・自動テスト用バックエンド（インメモリまたはJSONファイル永続化）
 * Cloudflare Workers バンドルに node:fs 依存が混入しないよう fs は動的インポート。
 */
export class LocalFirestoreBackend implements FirestoreRestBackend {
  public readonly mode: "local-memory" | "local-file";
  private collections = new Map<string, Map<string, Record<string, unknown>>>();
  private meta: SyncMeta | null = null;
  private persistPath: string | null;

  constructor(persistPath?: string | null) {
    this.persistPath = persistPath && persistPath !== "memory://" ? persistPath : null;
    this.mode = this.persistPath ? "local-file" : "local-memory";
  }

  private async loadFromDisk(): Promise<void> {
    if (!this.persistPath) return;
    const fs = await import("node:fs");
    if (!fs.existsSync(this.persistPath)) return;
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

  private async saveToDisk(): Promise<void> {
    if (!this.persistPath) return;
    const fs = await import("node:fs");
    const path = await import("node:path");
    fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
    const out: Record<string, Record<string, Record<string, unknown>>> = {};
    for (const [col, map] of this.collections.entries()) {
      out[col] = Object.fromEntries(map.entries());
    }
    fs.writeFileSync(
      this.persistPath,
      JSON.stringify({ meta: this.meta, collections: out }),
      "utf-8"
    );
  }

  async getMeta(): Promise<SyncMeta | null> {
    await this.loadFromDisk();
    return this.meta ? structuredClone(this.meta) : null;
  }

  async createInitialState(
    allTables: Record<string, { id: string; doc: Record<string, unknown> }[]>,
    meta: SyncMeta
  ): Promise<boolean> {
    await this.loadFromDisk();
    if (this.meta) return false;
    for (const [table, rows] of Object.entries(allTables)) {
      const m = new Map<string, Record<string, unknown>>();
      for (const r of rows) {
        // REST変換ラウンドトリップ互換を保証
        m.set(r.id, fieldsToDoc(docToFields(r.doc)));
      }
      this.collections.set(table, m);
    }
    this.meta = structuredClone(meta);
    await this.saveToDisk();
    return true;
  }

  async readCollection(table: string): Promise<Record<string, unknown>[]> {
    await this.loadFromDisk();
    const m = this.collections.get(table);
    if (!m) return [];
    return Array.from(m.values()).map((d) => structuredClone(d));
  }

  async applyMutations(mutations: TableMutation[], nextMeta: SyncMeta): Promise<void> {
    await this.loadFromDisk();
    for (const m of mutations) {
      let col = this.collections.get(m.table);
      if (!col) {
        col = new Map();
        this.collections.set(m.table, col);
      }
      for (const u of m.upserts) {
        col.set(u.id, fieldsToDoc(docToFields(u.doc)));
      }
      for (const delId of m.deletes) {
        col.delete(delId);
      }
    }
    this.meta = structuredClone(nextMeta);
    await this.saveToDisk();
  }

  getCollectionStats(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of this.collections.entries()) {
      out[k] = v.size;
    }
    return out;
  }
}
