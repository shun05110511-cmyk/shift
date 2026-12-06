/**
 * Phase 2 HTTP統合テスト（スタッフCRUD/ライフサイクル・勤務区分・テンプレート・共通/曜日/個別ルール・RBAC・楽観的ロック）
 * 使い方: node tests/verify-phase2-http.mjs http://127.0.0.1:3100
 */
import assert from "node:assert/strict";

const BASE = process.argv[2] || "http://127.0.0.1:3100";

function extractCookie(res) {
  const setCookie = res.headers.get("set-cookie");
  return setCookie ? setCookie.split(";")[0] : "";
}

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return { status: res.status, cookie: extractCookie(res) };
}

async function run() {
  console.log(`=== Phase 2 HTTP統合テスト開始 (${BASE}) ===`);
  const admin = await login("admin@example.local", "Admin1234!");
  assert.equal(admin.status, 200);
  const adminHeaders = { Cookie: admin.cookie, "Content-Type": "application/json" };

  const mgr = await login("manager@example.local", "Manager1234!");
  assert.equal(mgr.status, 200);
  const mgrHeaders = { Cookie: mgr.cookie, "Content-Type": "application/json" };

  // 1. スタッフ編集 + 楽観的ロック409検証 + 休職→復職→退職→再雇用ライフサイクル検証
  const staffListRes = await fetch(`${BASE}/api/staff`, { headers: adminHeaders });
  const staffData = await staffListRes.json();
  const target = staffData.staff.find((s) => s.staff_code === "STF-005");
  assert.ok(target);

  const editRes = await fetch(`${BASE}/api/staff/${target.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({
      fullName: target.full_name,
      displayName: "田中(更新)",
      department: target.department,
      jobTitle: target.job_title,
      roleTitle: target.role_title,
      hireDate: target.hire_date,
      displayOrder: target.display_order,
      notes: "Phase2更新テスト",
      skillIds: target.skills.map((sk) => sk.id),
      lockVersion: target.lock_version,
    }),
  });
  assert.equal(editRes.status, 200);

  // 古いlockVersionで再送信 -> 409 Conflict
  const staleRes = await fetch(`${BASE}/api/staff/${target.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({
      fullName: target.full_name,
      displayName: "古い更新",
      department: target.department,
      jobTitle: target.job_title,
      roleTitle: target.role_title,
      hireDate: target.hire_date,
      displayOrder: target.display_order,
      notes: "",
      skillIds: [],
      lockVersion: target.lock_version,
    }),
  });
  assert.equal(staleRes.status, 409);

  // 休職 → 復職 → 退職 → 再雇用
  for (const step of [
    { action: "leave", effectiveDate: "2026-12-10", expectedStatus: "leave" },
    { action: "return_to_work", effectiveDate: "2026-12-15", expectedStatus: "active" },
    { action: "retire", effectiveDate: "2026-12-20", expectedStatus: "retired" },
    { action: "rehire", effectiveDate: "2027-01-05", expectedStatus: "active" },
  ]) {
    const r = await fetch(`${BASE}/api/staff/${target.id}/status`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        action: step.action,
        effectiveDate: step.effectiveDate,
        note: `テスト:${step.action}`,
      }),
    });
    assert.equal(r.status, 200, `status action ${step.action} failed`);
    const b = await r.json();
    assert.equal(b.employmentStatus, step.expectedStatus);
  }
  console.log("✔ [1] スタッフ編集・楽観的ロック409・休職/復職/退職/再雇用ライフサイクル OK");

  // 2. 勤務区分追加・編集・無効化 + 権限チェック(shift_managerはrules:writeなし->403)
  const attDenied = await fetch(`${BASE}/api/settings/attendance-types`, {
    method: "POST",
    headers: mgrHeaders,
    body: JSON.stringify({
      code: "TEST_NG",
      name: "不可",
      excelSymbol: "NG",
      bgColor: "#FFFFFF",
      textColor: "#000000",
      defaultStartMinute: null,
      defaultEndMinute: null,
      defaultBreakMinutes: 0,
      workDayCountMode: "none",
      workDayCountValue: 0,
      workTimeCountMode: "none",
      countsOnsite: false,
      countsAm: false,
      countsPm: false,
      countsMid: false,
      isLeaveType: false,
      displayPriority: 200,
      isActive: true,
    }),
  });
  assert.equal(attDenied.status, 403);

  const attCreate = await fetch(`${BASE}/api/settings/attendance-types`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      code: "EXT_SEMINAR",
      name: "外部セミナー",
      excelSymbol: "セミ",
      bgColor: "#FCE7F3",
      textColor: "#831843",
      defaultStartMinute: 600,
      defaultEndMinute: 960,
      defaultBreakMinutes: 60,
      workDayCountMode: "full",
      workDayCountValue: 1,
      workTimeCountMode: "actual",
      countsOnsite: false,
      countsAm: false,
      countsPm: false,
      countsMid: false,
      isLeaveType: false,
      displayPriority: 150,
      isActive: true,
    }),
  });
  assert.equal(attCreate.status, 201);
  const { id: attId } = await attCreate.json();

  const attDisable = await fetch(`${BASE}/api/settings/attendance-types/${attId}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({
      name: "外部セミナー（更新）",
      excelSymbol: "セミ",
      bgColor: "#FCE7F3",
      textColor: "#831843",
      defaultStartMinute: 600,
      defaultEndMinute: 960,
      defaultBreakMinutes: 60,
      workDayCountMode: "full",
      workDayCountValue: 1,
      workTimeCountMode: "actual",
      countsOnsite: false,
      countsAm: false,
      countsPm: false,
      countsMid: false,
      isLeaveType: false,
      displayPriority: 150,
      isActive: false,
    }),
  });
  assert.equal(attDisable.status, 200);
  console.log("✔ [2] 勤務区分追加・更新・無効化 & RBAC(403) OK");

  // 3. 勤務時間テンプレート作成（重複セグメント拒否400 & 正常複数セグメント201）
  const attList = (
    await (await fetch(`${BASE}/api/settings/attendance-types`, { headers: adminHeaders })).json()
  ).attendanceTypes;
  const amId = attList.find((a) => a.code === "AM").id;
  const lecId = attList.find((a) => a.code === "LECTURE").id;

  const overlapTpl = await fetch(`${BASE}/api/settings/templates`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      code: "TPL_OVERLAP",
      name: "重複テスト",
      segments: [
        { attendanceTypeId: amId, startMinute: 540, endMinute: 780, breakMinutes: 0 },
        { attendanceTypeId: lecId, startMinute: 720, endMinute: 900, breakMinutes: 0 },
      ],
    }),
  });
  assert.equal(overlapTpl.status, 400);

  const validTpl = await fetch(`${BASE}/api/settings/templates`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      code: "TPL_P2_MULTI",
      name: "午前院内＋午後講座(P2)",
      primaryAttendanceTypeId: lecId,
      segments: [
        { attendanceTypeId: amId, startMinute: 540, endMinute: 720, breakMinutes: 0 },
        { attendanceTypeId: lecId, startMinute: 780, endMinute: 960, breakMinutes: 0 },
      ],
    }),
  });
  assert.equal(validTpl.status, 201);
  console.log("✔ [3] 勤務時間テンプレート重複検知(400) & 複数セグメント保存(201) OK");

  // 4. 共通ルール新リビジョン保存 & 楽観的ロック検証
  const crData = await (
    await fetch(`${BASE}/api/settings/common-rules`, { headers: adminHeaders })
  ).json();
  const crSave = await fetch(`${BASE}/api/settings/common-rules`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      ruleSetId: crData.ruleSet.id,
      lockVersion: crData.ruleSet.lock_version,
      effectiveFrom: "2027-01-01",
      notes: "Phase2リビジョンテスト",
      hardConstraints: {
        min_daily_headcount: 2,
        recommended_daily_headcount: 3,
        max_daily_minutes: 540,
        max_weekly_minutes: 2400,
        monthly_work_days_min: 16,
        monthly_work_days_max: 22,
        monthly_holidays_min: 8,
        max_consecutive_work_days: 5,
        min_rest_interval_minutes: 660,
        weekend_work_policy: "fair",
        holiday_work_policy: "fair",
        treat_regular_day_off_request_as_hard: false,
        check_prev_month_consecutive: true,
      },
      softWeights: {
        day_off_request_penalty: 1200,
        work_preference_penalty: 400,
        recommended_headcount_shortage_penalty: 300,
        monthly_days_deviation_penalty: 200,
        weekend_fairness_penalty: 150,
        consecutive_work_penalty: 120,
        band_fairness_penalty: 100,
        workload_concentration_penalty: 80,
      },
    }),
  });
  assert.equal(crSave.status, 201);
  const crCreated = await crSave.json();
  assert.equal(crCreated.revisionNo, 2);
  console.log("✔ [4] 共通ルール新リビジョン(v2)保存 OK");

  // 5. 拠点判定間隔変更(15分) + 曜日/特定日ルール + カレンダー例外
  const wsPatch = await fetch(`${BASE}/api/settings/worksite`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({
      slotIntervalMinutes: 15,
      bands: {
        AM: { label: "AM", start_minute: 540, end_minute: 720 },
        MID: { label: "中行", start_minute: 720, end_minute: 900 },
        PM: { label: "PM", start_minute: 900, end_minute: 1080 },
      },
    }),
  });
  assert.equal(wsPatch.status, 200);

  const reqAdd = await fetch(`${BASE}/api/settings/day-time-rules`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      scope: "specific_date",
      targetDate: "2027-01-15",
      bandCode: "AM",
      minHeadcount: 4,
      recommendedHeadcount: 4,
      isHard: true,
    }),
  });
  assert.equal(reqAdd.status, 201);

  const excAdd = await fetch(`${BASE}/api/settings/calendar-exceptions`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      targetDate: "2027-01-01",
      exceptionType: "closed",
      name: "元日休診",
      isClosed: true,
    }),
  });
  assert.equal(excAdd.status, 201);
  console.log("✔ [5] 判定間隔15分変更・特定日必要人数・カレンダー例外登録 OK");

  // 6. スタッフ個別ルール登録（共通ルール矛盾警告検知 & 勤務可能/固定休重複エラー400）
  const badStaffRule = await fetch(`${BASE}/api/settings/staff-rules`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      staffId: target.id,
      effectiveFrom: "2027-02-01",
      workableWeekdays: [1, 2, 3],
      fixedHolidays: [3],
      standardDailyMinutes: 480,
    }),
  });
  assert.equal(badStaffRule.status, 400);

  const warnStaffRule = await fetch(`${BASE}/api/settings/staff-rules`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      staffId: target.id,
      effectiveFrom: "2027-02-01",
      workableWeekdays: [1, 2, 4, 5],
      fixedHolidays: [0, 3, 6],
      workableTimeWindows: { "1": { mode: "am_only" } },
      standardDailyMinutes: 480,
      monthlyWorkDaysMax: 12,
      maxConsecutiveWorkDays: 6,
      notes: "翌月からの時短個別ルール",
    }),
  });
  assert.equal(warnStaffRule.status, 201);
  const warnBody = await warnStaffRule.json();
  assert.ok(warnBody.conflicts.length >= 2);
  console.log(`✔ [6] スタッフ個別ルール保存 & 共通ルール矛盾警告(${warnBody.conflicts.length}件)検知 OK`);

  console.log("=== Phase 2 全HTTP統合テスト合格 ===");
}

run().catch((err) => {
  console.error("Phase 2 HTTP統合テスト失敗:", err);
  process.exit(1);
});
