import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  ALL_SYNC_TABLES,
  FirestorePgAdapter,
  LocalMockFirestoreBackend,
  analyzeWriteSql,
  decodeFromFirestore,
  encodeForFirestore,
} from "../src/lib/db/firestore-adapter";
import { seedInitialData } from "../src/lib/db/seed";

const SCHEMA_SQL = fs.readFileSync(
  path.resolve(process.cwd(), "supabase", "migrations", "0001_initial_schema.sql"),
  "utf-8"
);

test("Firestore永続化アダプタ 総合テストスイート", async (t) => {
  await t.test("1. Firestoreエンコード/デコードでネスト配列・undefined・JSONBを安全に往復できる", () => {
    const sample = {
      id: "u1",
      name: "山田 太郎",
      note: undefined,
      tags: ["柔道整復師", "管理者"],
      nested: [
        [1, 2],
        [3, 4],
      ],
      meta: { ok: true, count: 5 },
    };
    const encoded = encodeForFirestore(sample) as Record<string, unknown>;
    assert.equal(encoded.note, null);
    assert.equal(Array.isArray((encoded.nested as unknown[])[0]), false);

    const decoded = decodeFromFirestore(encoded) as Record<string, unknown>;
    assert.deepEqual(decoded.nested, [
      [1, 2],
      [3, 4],
    ]);
    assert.equal(decoded.name, "山田 太郎");
    assert.equal(decoded.note, null);
  });

  await t.test("2. 書き込みSQL解析とCASCADE子テーブル抽出が正確に動作する", () => {
    assert.equal(analyzeWriteSql("SELECT * FROM staff").isWrite, false);
    assert.equal(analyzeWriteSql("WITH cte AS (SELECT 1) SELECT * FROM cte").isWrite, false);

    const upd = analyzeWriteSql("UPDATE staff SET display_name = $1 WHERE id = $2");
    assert.equal(upd.isWrite, true);
    assert.deepEqual(upd.tables, ["staff"]);

    const del = analyzeWriteSql("DELETE FROM events WHERE id = $1");
    assert.equal(del.isWrite, true);
    assert.ok(del.tables.includes("events"));
    assert.ok(del.tables.includes("event_staff_assignments"));
  });

  await t.test("3. 初回起動で全29コレクションがFirestoreへ永続化され、別コンテナ(B)から完全復元できる", async () => {
    const sharedBackend = new LocalMockFirestoreBackend();

    // コンテナA: 初回コールドスタート（シード → Firestore保存）
    const adapterA = new FirestorePgAdapter(sharedBackend);
    await adapterA.bootstrap(SCHEMA_SQL, seedInitialData);

    const stats = sharedBackend.getCollectionStats();
    assert.equal(Object.keys(stats).length, ALL_SYNC_TABLES.length);
    assert.equal(stats.staff, 8);
    assert.equal(stats.attendance_types, 14);
    assert.ok(stats.daily_assignments > 0);

    // コンテナB: 空の状態から同じFirestoreをマウントして復元
    const adapterB = new FirestorePgAdapter(sharedBackend);
    await adapterB.bootstrap(SCHEMA_SQL, seedInitialData);

    const staffB = await adapterB.query<{ staff_code: string; employment_status: string }>(
      `SELECT staff_code, employment_status FROM staff ORDER BY staff_code ASC`
    );
    assert.equal(staffB.rows.length, 8);
    assert.equal(staffB.rows.find((s) => s.staff_code === "STF-008")?.employment_status, "retired");

    // 過去月確定シフトも復元されていること
    const verB = await adapterB.query<{ status: string }>(
      `SELECT sv.status FROM schedule_versions sv
       JOIN schedule_months sm ON sm.id = sv.schedule_month_id
       WHERE sm.year = 2026 AND sm.month = 9`
    );
    assert.equal(verB.rows[0]?.status, "finalized");

    await adapterA.close();
    await adapterB.close();
  });

  await t.test("4. 複数コンテナ間同期・楽観的ロック競合検知・CASCADE削除のFirestore反映", async () => {
    const sharedBackend = new LocalMockFirestoreBackend();
    const adapterA = new FirestorePgAdapter(sharedBackend);
    const adapterB = new FirestorePgAdapter(sharedBackend);
    await adapterA.bootstrap(SCHEMA_SQL, seedInitialData);
    await adapterB.bootstrap(SCHEMA_SQL, seedInitialData);

    // コンテナAで STF-001 の display_name と lock_version を更新
    const before = await adapterA.query<{ id: string; lock_version: number }>(
      `SELECT id, lock_version FROM staff WHERE staff_code = 'STF-001'`
    );
    const staffId = before.rows[0].id;
    const oldLock = before.rows[0].lock_version;

    const updA = await adapterA.query(
      `UPDATE staff SET display_name = $1, lock_version = lock_version + 1
       WHERE id = $2 AND lock_version = $3 RETURNING id, lock_version`,
      ["山田(Firestore同期)", staffId, oldLock]
    );
    assert.equal(updA.rowCount, 1);

    // コンテナBが古いlock_versionで更新を試みる → 同期により最新lock_versionを検知し 0件（409相当）
    const staleB = await adapterB.query(
      `UPDATE staff SET display_name = $1, lock_version = lock_version + 1
       WHERE id = $2 AND lock_version = $3 RETURNING id`,
      ["古い更新", staffId, oldLock]
    );
    assert.equal(staleB.rowCount, 0);

    // コンテナBの読み取りでコンテナAの変更が反映されていること
    const readB = await adapterB.query<{ display_name: string; lock_version: number }>(
      `SELECT display_name, lock_version FROM staff WHERE id = $1`,
      [staffId]
    );
    assert.equal(readB.rows[0].display_name, "山田(Firestore同期)");
    assert.equal(readB.rows[0].lock_version, oldLock + 1);

    // CASCADE削除（shift_templates削除 → template_segmentsもFirestoreから削除される）
    const tplBefore = await adapterA.query<{ id: string }>(
      `SELECT id FROM shift_templates LIMIT 1`
    );
    const tplId = tplBefore.rows[0].id;
    const segCountBefore = (await sharedBackend.readCollection("template_segments")).length;
    await adapterA.query(`DELETE FROM shift_templates WHERE id = $1`, [tplId]);
    const segCountAfter = (await sharedBackend.readCollection("template_segments")).length;
    assert.ok(segCountAfter < segCountBefore, "CASCADE削除された子セグメントがFirestoreから消えていません");

    await adapterA.close();
    await adapterB.close();
  });
});
