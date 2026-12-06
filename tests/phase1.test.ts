import test from "node:test";
import assert from "node:assert/strict";
import { getDb, resetDbForTests } from "../src/lib/db/client";
import { hashPassword, verifyPassword } from "../src/lib/auth/password";
import {
  createSessionToken,
  verifySessionToken,
  loadSessionUserById,
} from "../src/lib/auth/session";
import {
  DEFAULT_ROLE_PERMISSIONS,
  hasPermission,
} from "../src/lib/auth/permissions";

const EXPECTED_TABLES = [
  "organizations",
  "worksites",
  "app_users",
  "user_roles",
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
];

test("Phase 1 基盤検証テストスイート", async (t) => {
  process.env.PGLITE_DATA_DIR = "memory://";
  await resetDbForTests();
  const db = await getDb();

  await t.test("1. 仕様書第15章の全29テーブルが正確に作成されている", async () => {
    const res = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
    );
    const created = new Set(res.rows.map((r) => r.table_name));
    assert.equal(created.size, 29, `テーブル数が29ではありません: ${created.size}`);
    for (const expected of EXPECTED_TABLES) {
      assert.ok(created.has(expected), `必須テーブル ${expected} が不足しています`);
    }
  });

  await t.test("2. 架空サンプルデータ（スタッフ8名・初期14勤務区分・3ロール・4ユーザー）が投入されている", async () => {
    const staffRes = await db.query<{ employment_status: string }>(
      `SELECT employment_status FROM staff`
    );
    assert.equal(staffRes.rows.length, 8);
    assert.equal(
      staffRes.rows.filter((r) => r.employment_status === "active").length,
      6
    );
    assert.equal(
      staffRes.rows.filter((r) => r.employment_status === "leave").length,
      1
    );
    assert.equal(
      staffRes.rows.filter((r) => r.employment_status === "retired").length,
      1
    );

    const attRes = await db.query<{ code: string; counts_onsite: boolean; work_day_count_value: string }>(
      `SELECT code, counts_onsite, work_day_count_value::text AS work_day_count_value FROM attendance_types`
    );
    assert.equal(attRes.rows.length, 14);

    // 講座・出勤扱いは勤務日数算入かつ現場人数除外になっていることを検証
    const lecture = attRes.rows.find((r) => r.code === "LECTURE");
    assert.ok(lecture);
    assert.equal(lecture.counts_onsite, false);
    assert.equal(Number(lecture.work_day_count_value), 1);

    const deemed = attRes.rows.find((r) => r.code === "DEEMED_WORK");
    assert.ok(deemed);
    assert.equal(deemed.counts_onsite, false);
    assert.equal(Number(deemed.work_day_count_value), 1);
  });

  await t.test("3. パスワードハッシュ検証および署名付きセッショントークンの改ざん検知", () => {
    const hash = hashPassword("SecretPass!123");
    assert.ok(verifyPassword("SecretPass!123", hash));
    assert.equal(verifyPassword("WrongPass", hash), false);

    const token = createSessionToken("00000000-0000-0000-0000-000000000001");
    const verified = verifySessionToken(token);
    assert.ok(verified);
    assert.equal(verified.uid, "00000000-0000-0000-0000-000000000001");

    // 署名改ざんを拒否すること
    const tampered = `${token.slice(0, -2)}AA`;
    assert.equal(verifySessionToken(tampered), null);
  });

  await t.test("4. 管理者・シフト担当者・スタッフのロール権限分離と動的権限変更が即時反映される", async () => {
    const usersRes = await db.query<{ id: string; email: string }>(
      `SELECT id, email FROM app_users WHERE email IN ('admin@example.local', 'manager@example.local', 'staff1@example.local')`
    );
    const byEmail = new Map(usersRes.rows.map((u) => [u.email, u.id]));

    const admin = await loadSessionUserById(byEmail.get("admin@example.local")!);
    const manager = await loadSessionUserById(byEmail.get("manager@example.local")!);
    const staff = await loadSessionUserById(byEmail.get("staff1@example.local")!);

    assert.ok(admin && manager && staff);
    assert.equal(hasPermission(admin.permissions, "roles:manage"), true);
    assert.equal(hasPermission(manager.permissions, "roles:manage"), false);
    assert.equal(hasPermission(manager.permissions, "schedule:edit"), true);
    assert.equal(hasPermission(manager.permissions, "schedule:finalize"), false);
    assert.equal(hasPermission(staff.permissions, "staff:read"), false);
    assert.equal(hasPermission(staff.permissions, "requests:read_all"), false);
    assert.equal(hasPermission(staff.permissions, "requests:submit_own"), true);

    // 管理者がシフト担当者に schedule:finalize を付与した場合、次回セッション読込で即座に有効になること
    const updatedPerms = [...DEFAULT_ROLE_PERMISSIONS.shift_manager, "schedule:finalize"];
    await db.query(`UPDATE user_roles SET permissions = $1::jsonb WHERE id = $2`, [
      JSON.stringify(updatedPerms),
      manager.roleId,
    ]);
    const reloadedManager = await loadSessionUserById(manager.id);
    assert.ok(reloadedManager);
    assert.equal(hasPermission(reloadedManager.permissions, "schedule:finalize"), true);
  });

  await resetDbForTests();
});
