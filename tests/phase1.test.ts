import test from "node:test";
import assert from "node:assert/strict";
import { ALL_TABLES, getStore, resetStoreForTests } from "../src/lib/db/store";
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
  resetStoreForTests();
  const store = await getStore();

  await t.test("1. 仕様書第15章の全29コレクションが正確に定義・初期化されている", async () => {
    const created = new Set<string>(ALL_TABLES);
    assert.equal(created.size, 29, `コレクション数が29ではありません: ${created.size}`);
    for (const expected of EXPECTED_TABLES) {
      assert.ok(created.has(expected), `必須コレクション ${expected} が不足しています`);
    }
  });

  await t.test("2. 架空サンプルデータ（スタッフ8名・初期14勤務区分・3ロール・4ユーザー）が投入されている", async () => {
    const snapshot = await store.read((r) => ({
      staff: r.all<{ employment_status: string }>("staff"),
      attendanceTypes: r.all<{
        code: string;
        counts_onsite: boolean;
        work_day_count_value: number;
      }>("attendance_types"),
    }));
    assert.equal(snapshot.staff.length, 8);
    assert.equal(snapshot.staff.filter((r) => r.employment_status === "active").length, 6);
    assert.equal(snapshot.staff.filter((r) => r.employment_status === "leave").length, 1);
    assert.equal(snapshot.staff.filter((r) => r.employment_status === "retired").length, 1);

    assert.equal(snapshot.attendanceTypes.length, 14);
    const lecture = snapshot.attendanceTypes.find((r) => r.code === "LECTURE");
    assert.ok(lecture);
    assert.equal(lecture.counts_onsite, false);
    assert.equal(Number(lecture.work_day_count_value), 1);

    const deemed = snapshot.attendanceTypes.find((r) => r.code === "DEEMED_WORK");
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

    const tampered = `${token.slice(0, -2)}AA`;
    assert.equal(verifySessionToken(tampered), null);
  });

  await t.test("4. 管理者・シフト担当者・スタッフのロール権限分離と動的権限変更が即時反映される", async () => {
    const users = await store.read((r) =>
      r.all<{ id: string; email: string }>("app_users")
    );
    const byEmail = new Map(users.map((u) => [u.email, u.id]));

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

    const updatedPerms = [...DEFAULT_ROLE_PERMISSIONS.shift_manager, "schedule:finalize"];
    await store.mutate((tx) => {
      tx.update("user_roles", manager.roleId, { permissions: updatedPerms });
    });
    const reloadedManager = await loadSessionUserById(manager.id);
    assert.ok(reloadedManager);
    assert.equal(hasPermission(reloadedManager.permissions, "schedule:finalize"), true);
  });

  resetStoreForTests();
});
