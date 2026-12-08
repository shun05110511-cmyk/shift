import test from "node:test";
import assert from "node:assert/strict";
import {
  LocalFirestoreBackend,
  docToFields,
  fieldsToDoc,
} from "../src/lib/db/firestore-rest";
import { ALL_TABLES, ShiftStore } from "../src/lib/db/store";
import { seedStoreData } from "../src/lib/db/seed-store";

test("Cloudflare Workers + Firestore REST 永続化ストア検証スイート", async (t) => {
  await t.test("1. Firestore REST Value 変換が数値・真偽値・JSONB・ネスト配列・nullを正確に往復できる", () => {
    const doc = {
      id: "doc-1",
      name: "山田 太郎",
      workDays: 21,
      dayVal: 0.5,
      active: true,
      note: null,
      tags: ["柔道整復師", "管理者"],
      nested: [
        [1, 2],
        [3, 4],
      ],
      settings: { AM: { start_minute: 540, end_minute: 720 } },
    };
    const fields = docToFields(doc);
    assert.ok("integerValue" in fields.workDays);
    assert.ok("doubleValue" in fields.dayVal);
    assert.ok("booleanValue" in fields.active);
    assert.ok("nullValue" in fields.note);

    const restored = fieldsToDoc(fields);
    assert.deepEqual(restored, doc);
  });

  await t.test("2. 初回起動で全29コレクションがFirestoreへ永続化され、別Worker(B)から完全復元できる", async () => {
    const sharedBackend = new LocalFirestoreBackend("memory://");

    const workerA = new ShiftStore(sharedBackend);
    await workerA.bootstrap(seedStoreData);

    const stats = sharedBackend.getCollectionStats();
    assert.equal(Object.keys(stats).length, ALL_TABLES.length);
    assert.equal(stats.staff, 8);
    assert.equal(stats.attendance_types, 14);
    assert.ok(stats.daily_assignments >= 4);

    // 別Cloudflare Workerインスタンス(B)がコールドスタートして同じFirestoreから復元
    const workerB = new ShiftStore(sharedBackend);
    await workerB.bootstrap(seedStoreData);

    const checkB = await workerB.read((r) => ({
      staff: r.all<{ staff_code: string; employment_status: string }>("staff"),
      pastMonth: r.find<{ id: string; year: number; month: number }>(
        "schedule_months",
        (m) => m.year === 2026 && m.month === 9
      ),
      versions: r.all<{ schedule_month_id: string; status: string }>("schedule_versions"),
    }));
    assert.equal(checkB.staff.length, 8);
    assert.equal(
      checkB.staff.find((s) => s.staff_code === "STF-008")?.employment_status,
      "retired"
    );
    assert.ok(checkB.pastMonth);
    assert.equal(
      checkB.versions.find((v) => v.schedule_month_id === checkB.pastMonth!.id)?.status,
      "finalized"
    );
  });

  await t.test("3. マルチWorker間リビジョン同期・楽観的ロック競合検知・CASCADE削除", async () => {
    const sharedBackend = new LocalFirestoreBackend("memory://");
    const workerA = new ShiftStore(sharedBackend);
    const workerB = new ShiftStore(sharedBackend);
    await workerA.bootstrap(seedStoreData);
    await workerB.bootstrap(seedStoreData);

    const target = await workerA.read((r) =>
      r.find<{ id: string; staff_code: string; lock_version: number }>(
        "staff",
        (s) => s.staff_code === "STF-001"
      )
    );
    assert.ok(target);

    // Worker A で更新（lock_version: 1 -> 2）
    const updA = await workerA.mutate((tx) =>
      tx.update("staff", target.id, { display_name: "山田(Worker同期)" }, target.lock_version)
    );
    assert.ok(updA);

    // Worker B が古い lock_version で更新しようとすると同期により null（HTTP 409相当）
    const staleB = await workerB.mutate((tx) =>
      tx.update("staff", target.id, { display_name: "古い上書き" }, target.lock_version)
    );
    assert.equal(staleB, null);

    // Worker B の読み取りで Worker A の変更が見える
    const readB = await workerB.read((r) =>
      r.byId<{ display_name: string; lock_version: number }>("staff", target.id)
    );
    assert.equal(readB?.display_name, "山田(Worker同期)");
    assert.equal(readB?.lock_version, target.lock_version + 1);

    // CASCADE削除（shift_templates削除 → template_segments も Firestore から自動削除）
    const tpl = await workerA.read((r) => r.all<{ id: string }>("shift_templates")[0]);
    const segsBefore = (await sharedBackend.readCollection("template_segments")).length;
    await workerA.mutate((tx) => tx.deleteById("shift_templates", tpl.id));
    const segsAfter = (await sharedBackend.readCollection("template_segments")).length;
    assert.ok(segsAfter < segsBefore);
  });
});
