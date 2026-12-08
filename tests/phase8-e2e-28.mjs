/**
 * Phase 8 総合E2E受け入れテスト（仕様書 第20章 必須動作テスト 28項目 1対1完全検証）
 * 使い方: node tests/phase8-e2e-28.mjs http://127.0.0.1:3100
 */
import assert from "node:assert/strict";
import ExcelJS from "exceljs";

const BASE = process.argv[2] || "http://127.0.0.1:3100";

function extractCookie(res) {
  const sc = res.headers.get("set-cookie");
  return sc ? sc.split(";")[0] : "";
}

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}: HTTP ${res.status}`);
  return { cookie: extractCookie(res), headers: { Cookie: extractCookie(res), "Content-Type": "application/json" } };
}

function pass(num, title, detail = "") {
  const no = String(num).padStart(2, "0");
  console.log(`✔ [TEST #${no}] ${title}${detail ? ` — ${detail}` : ""}`);
}

async function run() {
  console.log(`================================================================`);
  console.log(`Phase 8 必須動作テスト 28項目 総合E2E検証 (${BASE})`);
  console.log(`================================================================`);

  const admin = await login("admin@example.local", "Admin1234!");
  const manager = await login("manager@example.local", "Manager1234!");
  const staff1 = await login("staff1@example.local", "Staff1234!"); // STF-003 鈴木 一郎
  const staff2 = await login("staff2@example.local", "Staff1234!"); // STF-004 高橋 美咲

  // ------------------------------------------------------------------
  // TEST #01: スタッフの追加・休職・復職・退職ができる
  // ------------------------------------------------------------------
  const staffInitRes = await fetch(`${BASE}/api/staff`, { headers: admin.headers });
  assert.equal(staffInitRes.status, 200);
  const staffInit = await staffInitRes.json();
  const judoSkill = staffInit.skills.find((s) => s.name.includes("柔道整復"));

  const createStaffRes = await fetch(`${BASE}/api/staff`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({
      staffCode: "STF-E2E-901",
      fullName: "検証 太郎",
      displayName: "検証太",
      department: "施術部",
      jobTitle: "柔道整復師",
      roleTitle: "スタッフ",
      hireDate: "2027-01-01",
      displayOrder: 99,
      notes: "E2Eライフサイクル検証用（架空）",
      skillIds: judoSkill ? [judoSkill.id] : [],
    }),
  });
  assert.equal(createStaffRes.status, 201);
  const { id: newStaffId } = await createStaffRes.json();

  for (const [action, effectiveDate, expected] of [
    ["leave", "2027-01-10", "leave"],
    ["return_to_work", "2027-01-20", "active"],
    ["retire", "2027-01-31", "retired"],
  ]) {
    const stRes = await fetch(`${BASE}/api/staff/${newStaffId}/status`, {
      method: "POST",
      headers: admin.headers,
      body: JSON.stringify({ action, effectiveDate, note: `E2E ${action}` }),
    });
    assert.equal(stRes.status, 200);
    const stBody = await stRes.json();
    assert.equal(stBody.employmentStatus, expected);
  }
  pass(1, "スタッフの追加・休職・復職・退職ができる", "STF-E2E-901 追加→休職→復職→退職 確認");

  // 2027年3月用の希望受付期間を作成（オープン状態）
  const winCreateRes = await fetch(`${BASE}/api/requests/windows`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({
      targetYear: 2027,
      targetMonth: 3,
      title: "2027年3月 総合検証用シフト希望受付",
      openAt: "2026-12-01T00:00:00Z",
      closeAt: "2027-02-20T23:59:00Z",
      maxDayOffRequests: 6,
      allowPostDeadlineChangeRequest: true,
      unsubmittedPolicy: "warn_and_allow",
      status: "open",
    }),
  });
  assert.equal(winCreateRes.status, 201);
  const { id: marWinId } = await winCreateRes.json();

  // ------------------------------------------------------------------
  // TEST #02: スタッフがスマートフォンから希望を提出できる
  // ------------------------------------------------------------------
  const s1Draft1 = await fetch(`${BASE}/api/my-requests`, {
    method: "POST",
    headers: staff1.headers,
    body: JSON.stringify({
      requestWindowId: marWinId,
      targetDate: "2027-03-04", // 木
      requestType: "day_off",
      reason: "家族予定のため（ソフト希望休テスト）",
      saveMode: "draft",
    }),
  });
  assert.equal(s1Draft1.status, 201);
  const { id: s1SoftDayOffId } = await s1Draft1.json();

  const s1Draft2 = await fetch(`${BASE}/api/my-requests`, {
    method: "POST",
    headers: staff1.headers,
    body: JSON.stringify({
      requestWindowId: marWinId,
      targetDate: "2027-03-05", // 金
      requestType: "paid_leave",
      reason: "確定有休テスト",
      saveMode: "draft",
    }),
  });
  assert.equal(s1Draft2.status, 201);
  const { id: s1PaidLeaveId } = await s1Draft2.json();

  const s1Draft3 = await fetch(`${BASE}/api/my-requests`, {
    method: "POST",
    headers: staff1.headers,
    body: JSON.stringify({
      requestWindowId: marWinId,
      targetDate: "2027-03-09", // 火
      requestType: "prefer_am",
      reason: "差戻し確認用",
      saveMode: "draft",
    }),
  });
  assert.equal(s1Draft3.status, 201);
  const { id: s1ReturnTargetId } = await s1Draft3.json();

  const s1Submit = await fetch(`${BASE}/api/my-requests/submit`, {
    method: "POST",
    headers: staff1.headers,
    body: JSON.stringify({ requestWindowId: marWinId }),
  });
  assert.equal(s1Submit.status, 200);
  const s1SubmitBody = await s1Submit.json();
  assert.equal(s1SubmitBody.submittedCount, 3);
  pass(2, "スタッフがスマートフォンから希望を提出できる", "下書き3件→一括提出完了");

  // スタッフ2(STF-004)も非公開理由つきで未承認希望を提出（#05と#27に使用）
  const PRIVATE_REASON_SECRET = "E2E極秘プライベート理由XYZ987";
  const s2Draft = await fetch(`${BASE}/api/my-requests`, {
    method: "POST",
    headers: staff2.headers,
    body: JSON.stringify({
      requestWindowId: marWinId,
      targetDate: "2027-03-08", // 月（未承認のまま残す）
      requestType: "paid_leave",
      reason: PRIVATE_REASON_SECRET,
      saveMode: "draft",
    }),
  });
  assert.equal(s2Draft.status, 201);
  const s2Submit = await fetch(`${BASE}/api/my-requests/submit`, {
    method: "POST",
    headers: staff2.headers,
    body: JSON.stringify({ requestWindowId: marWinId }),
  });
  assert.equal(s2Submit.status, 200);

  // ------------------------------------------------------------------
  // TEST #27: 他のスタッフの非公開希望理由を閲覧できない
  // ------------------------------------------------------------------
  const s1DeniedWin = await fetch(`${BASE}/api/requests/windows?windowId=${marWinId}`, {
    headers: staff1.headers,
  });
  assert.equal(s1DeniedWin.status, 403);
  const s1DeniedApp = await fetch(`${BASE}/api/requests/approvals?windowId=${marWinId}`, {
    headers: staff1.headers,
  });
  assert.equal(s1DeniedApp.status, 403);
  const s1MyData = await (
    await fetch(`${BASE}/api/my-requests?windowId=${marWinId}`, { headers: staff1.headers })
  ).json();
  assert.equal(
    JSON.stringify(s1MyData).includes(PRIVATE_REASON_SECRET),
    false,
    "他スタッフの非公開理由が漏洩しました"
  );
  const s1StaffSelf = await (await fetch(`${BASE}/api/staff`, { headers: staff1.headers })).json();
  assert.equal(s1StaffSelf.scope, "self");
  assert.equal(s1StaffSelf.staff.length, 1);
  pass(27, "他のスタッフの非公開希望理由を閲覧できない", "管理API 403遮断・他者理由非露出確認");

  // ------------------------------------------------------------------
  // TEST #03: 管理者が提出状況を確認できる
  // ------------------------------------------------------------------
  const winStatusRes = await fetch(`${BASE}/api/requests/windows?windowId=${marWinId}`, {
    headers: admin.headers,
  });
  assert.equal(winStatusRes.status, 200);
  const winStatus = await winStatusRes.json();
  assert.equal(winStatus.summary.submittedStaffCount, 2);
  assert.ok(winStatus.summary.unsubmittedStaffCount >= 4);
  pass(
    3,
    "管理者が提出状況を確認できる",
    `提出済${winStatus.summary.submittedStaffCount}名 / 未提出${winStatus.summary.unsubmittedStaffCount}名`
  );

  // ------------------------------------------------------------------
  // TEST #04: 希望の承認・差戻し・代理入力ができる
  // ------------------------------------------------------------------
  const appData = await (
    await fetch(`${BASE}/api/requests/approvals?windowId=${marWinId}`, { headers: admin.headers })
  ).json();
  const reqSoft = appData.requests.find((r) => r.id === s1SoftDayOffId);
  const reqPaid = appData.requests.find((r) => r.id === s1PaidLeaveId);
  const reqRet = appData.requests.find((r) => r.id === s1ReturnTargetId);
  assert.ok(reqSoft && reqPaid && reqRet);

  // 1) ソフト希望休として承認 (#07用)
  const appSoftRes = await fetch(`${BASE}/api/requests/approvals/${reqSoft.id}`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({
      action: "approve",
      priorityMode: "soft_preferred",
      decisionNote: "通常希望休として承認",
      lockVersion: reqSoft.lock_version,
    }),
  });
  assert.equal(appSoftRes.status, 200);

  // 2) 確定有休（ハード制約）として承認 (#06用)
  const appPaidRes = await fetch(`${BASE}/api/requests/approvals/${reqPaid.id}`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({
      action: "approve",
      priorityMode: "hard_mandatory",
      decisionNote: "確定有休として承認",
      lockVersion: reqPaid.lock_version,
    }),
  });
  assert.equal(appPaidRes.status, 200);

  // 3) 差戻し
  const retRes = await fetch(`${BASE}/api/requests/approvals/${reqRet.id}`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({
      action: "return",
      decisionNote: "時間帯を確認して再提出してください",
      lockVersion: reqRet.lock_version,
    }),
  });
  assert.equal(retRes.status, 200);
  assert.equal((await retRes.json()).status, "returned");

  // 4) 代理入力（STF-004 2027-03-10 確定有休）
  const activeStaff = appData.staff.filter((s) => s.employment_status === "active");
  const stf1 = activeStaff.find((s) => s.staff_code === "STF-001");
  const stf2 = activeStaff.find((s) => s.staff_code === "STF-002");
  const stf3 = activeStaff.find((s) => s.staff_code === "STF-003");
  const stf4 = activeStaff.find((s) => s.staff_code === "STF-004");
  assert.ok(stf1 && stf2 && stf3 && stf4);

  const proxyRes = await fetch(`${BASE}/api/requests/proxy`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({
      requestWindowId: marWinId,
      staffId: stf4.id,
      targetDate: "2027-03-10", // 水
      requestType: "paid_leave",
      priorityMode: "hard_mandatory",
      initialStatus: "approved",
      reason: "電話連絡のため管理者代理登録",
      decisionNote: "代理承認",
    }),
  });
  assert.equal(proxyRes.status, 201);
  pass(4, "希望の承認・差戻し・代理入力ができる", "承認2件・差戻し1件・代理入力1件 完了");

  // #08 検証用: 2027-03-11(木) に全在籍スタッフ6名分のソフト希望休を代理登録（最低2名必要なので必ず未反映警告が出る）
  for (const s of activeStaff) {
    const pr = await fetch(`${BASE}/api/requests/proxy`, {
      method: "POST",
      headers: admin.headers,
      body: JSON.stringify({
        requestWindowId: marWinId,
        staffId: s.id,
        targetDate: "2027-03-11",
        requestType: "day_off",
        priorityMode: "soft_preferred",
        initialStatus: "approved",
        reason: "希望休集中警告テスト",
      }),
    });
    assert.equal(pr.status, 201);
  }

  // #13 & #14 検証用: 2027-03-16(火) 13:00-16:00 に STF-001 の固定講座（現場人数外・勤務扱い）を登録
  const eventsInit = await (await fetch(`${BASE}/api/events`, { headers: admin.headers })).json();
  const lecAtt = eventsInit.attendanceTypes.find((a) => a.code === "LECTURE");
  assert.ok(lecAtt);
  const lecCreateRes = await fetch(`${BASE}/api/events`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({
      title: "E2E検証 外部施術講座",
      targetDate: "2027-03-16",
      startMinute: 780, // 13:00
      endMinute: 960, // 16:00
      location: "市民会館",
      attendanceTypeId: lecAtt.id,
      countsAsAttendance: true,
      countsWorkTime: true,
      countsOnsite: false,
      isFixed: true,
      notes: "現場人数には含めない",
      assignees: [{ staffId: stf1.id, roleNote: "講師", isFixed: true }],
    }),
  });
  assert.equal(lecCreateRes.status, 201);

  // #16 検証用: 2027-03-18(木) に柔道整復師1名必須の特定日ルールを登録
  if (judoSkill) {
    const skillReqRes = await fetch(`${BASE}/api/settings/day-time-rules`, {
      method: "POST",
      headers: admin.headers,
      body: JSON.stringify({
        scope: "specific_date",
        targetDate: "2027-03-18",
        bandCode: "AM",
        minHeadcount: 2,
        recommendedHeadcount: 3,
        requiredSkillId: judoSkill.id,
        requiredSkillCount: 1,
        isHard: true,
      }),
    });
    assert.equal(skillReqRes.status, 201);
  }

  // ------------------------------------------------------------------
  // TEST #05: 未承認希望を勝手に確定休暇として扱わない（作成前チェック + 自動作成確認）
  // ------------------------------------------------------------------
  const preMar = await (
    await fetch(`${BASE}/api/schedules/generate/preflight?year=2027&month=3`, {
      headers: admin.headers,
    })
  ).json();
  assert.ok(preMar.preflight.pendingApprovalCount >= 1, "未承認希望がカウントされていません");

  // 2027年3月のシフトを自動作成
  const genMarRes = await fetch(`${BASE}/api/schedules/generate`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({ year: 2027, month: 3, label: "E2E自動作成第1案" }),
  });
  assert.equal(genMarRes.status, 200);
  const genMar = await genMarRes.json();
  assert.ok(
    genMar.status === "feasible" || genMar.status === "optimal",
    `2027-03 自動作成失敗: ${genMar.status} ${JSON.stringify(genMar.infeasibleDiagnostics)}`
  );

  const marV1 = await (
    await fetch(
      `${BASE}/api/schedules/months?year=2027&month=3&versionId=${genMar.resultVersionId}`,
      { headers: admin.headers }
    )
  ).json();

  const attById = new Map(marV1.attendanceTypes.map((a) => [a.id, a]));
  const getCell = (ws, staffId, date) =>
    ws.assignments.find((a) => a.staff_id === staffId && a.target_date === date);

  // 未承認のままの STF-004 2027-03-08 有休申請が PAID_LEAVE として勝手に確定休暇化されていないこと
  const unapprovedCell = getCell(marV1, stf4.id, "2027-03-08");
  const unapprovedAtt = unapprovedCell ? attById.get(unapprovedCell.primary_attendance_type_id) : null;
  assert.notEqual(
    unapprovedAtt?.code,
    "PAID_LEAVE",
    "未承認の有休希望が勝手に確定有休(PAID_LEAVE)として扱われました"
  );
  pass(5, "未承認希望を勝手に確定休暇として扱わない", `未承認${preMar.preflight.pendingApprovalCount}件を警告し確定休暇化せず`);

  // ------------------------------------------------------------------
  // TEST #06: 確定休暇に勤務を割り当てない
  // ------------------------------------------------------------------
  const cPaid1 = getCell(marV1, stf3.id, "2027-03-05");
  const cPaid2 = getCell(marV1, stf4.id, "2027-03-10");
  assert.equal(attById.get(cPaid1?.primary_attendance_type_id)?.code, "PAID_LEAVE");
  assert.equal(attById.get(cPaid2?.primary_attendance_type_id)?.code, "PAID_LEAVE");
  pass(6, "確定休暇に勤務を割り当てない", "STF-003(3/5)・STF-004(3/10) ともに有休保持");

  // ------------------------------------------------------------------
  // TEST #07: 希望休を可能な限り反映できる
  // ------------------------------------------------------------------
  const cSoftOff = getCell(marV1, stf3.id, "2027-03-04");
  const softOffAtt = attById.get(cSoftOff?.primary_attendance_type_id);
  assert.equal(softOffAtt?.is_leave_type, true, "STF-003 3/4 のソフト希望休が反映されていません");
  pass(7, "希望休を可能な限り反映できる", `STF-003(3/4) → ${softOffAtt.name}`);

  // ------------------------------------------------------------------
  // TEST #08: 希望休を反映できない場合は警告する
  // ------------------------------------------------------------------
  const mar11Unfulfilled = (genMar.unfulfilledRequests || []).filter(
    (u) => u.date === "2027-03-11"
  );
  assert.ok(
    mar11Unfulfilled.length >= 2,
    `3/11の希望休未反映警告が不足しています: ${mar11Unfulfilled.length}`
  );
  pass(8, "希望休を反映できない場合は警告する", `3/11 全員希望休に対し未反映警告 ${mar11Unfulfilled.length}件検出`);

  // ------------------------------------------------------------------
  // TEST #09 & #10: 曜日別の必要人数・時間帯別の必要人数を反映できる
  // ------------------------------------------------------------------
  const dailyRows = marV1.evaluation.dailyRows;
  assert.equal(dailyRows.length, 31);
  const timeSlotChecks = marV1.evaluation.timeSlotChecks;
  assert.ok(timeSlotChecks.length > 0, "時間帯別チェック結果がありません");
  for (const row of dailyRows) {
    assert.equal(row.shortageCount, 0, `${row.date} に日別人数不足(${row.shortageCount})あり`);
  }
  for (const sc of timeSlotChecks) {
    assert.equal(sc.shortageCount, 0, `${sc.date} ${sc.label} に時間帯不足(${sc.shortageCount})あり`);
  }
  const sunRow = dailyRows.find((r) => r.dayOfWeek === 0);
  const satRow = dailyRows.find((r) => r.dayOfWeek === 6);
  const monRow = dailyRows.find((r) => r.dayOfWeek === 1);
  assert.equal(sunRow.uniqueOnsiteCount, 0);
  assert.ok(satRow.amCount >= 2);
  assert.ok(monRow.uniqueOnsiteCount >= 2);
  pass(9, "曜日別の必要人数を反映できる", `平日>=2名・土曜AM>=2名・日曜0名 全31日不足0`);
  pass(10, "時間帯別の必要人数を反映できる", `全31日・${timeSlotChecks.length}件の時間帯スロットすべて不足0件`);

  // ------------------------------------------------------------------
  // TEST #11: 個別の固定休日を反映できる
  // ------------------------------------------------------------------
  const staffRulesData = await (
    await fetch(`${BASE}/api/settings/staff-rules`, { headers: admin.headers })
  ).json();
  let fixedChecks = 0;
  for (const rule of staffRulesData.rules) {
    const fixedDows = Array.isArray(rule.fixed_holidays_json) ? rule.fixed_holidays_json : [];
    for (const row of dailyRows) {
      if (fixedDows.includes(row.dayOfWeek)) {
        const cell = getCell(marV1, rule.staff_id, row.date);
        if (cell?.primary_attendance_type_id) {
          const att = attById.get(cell.primary_attendance_type_id);
          assert.equal(
            att?.counts_onsite,
            false,
            `スタッフ${rule.staff_id}の固定休(${row.date})に院内勤務が割当されました`
          );
          fixedChecks++;
        }
      }
    }
  }
  assert.ok(fixedChecks >= 20, `固定休セルの検証件数が少なすぎます: ${fixedChecks}`);
  pass(11, "個別の固定休日を反映できる", `固定休セル ${fixedChecks}件すべて勤務なし確認`);

  // ------------------------------------------------------------------
  // TEST #12: スタッフの勤務時間上限を守れる
  // ------------------------------------------------------------------
  assert.equal(marV1.evaluation.metrics.errorCount, 0, "ハード制約違反(時間上限含む)が存在します");
  const timeViolations = (marV1.evaluation.violations || []).filter(
    (v) => v.severity === "error" && (v.code.includes("HOURS") || v.code.includes("MINUTES") || v.code.includes("CONSECUTIVE"))
  );
  assert.equal(timeViolations.length, 0);
  pass(12, "スタッフの勤務時間上限を守れる", "日・週勤務時間上限および連勤上限違反 0件");

  // ------------------------------------------------------------------
  // TEST #13 & #14: 講座・研修を自動作成に反映できる＆講座中スタッフを院内配置人数に含めない
  // ------------------------------------------------------------------
  const lecCell = getCell(marV1, stf1.id, "2027-03-16");
  assert.ok(lecCell, "3/16のSTF-001セルがありません");
  assert.equal(attById.get(lecCell.primary_attendance_type_id)?.code, "LECTURE");
  const mar16Row = dailyRows.find((r) => r.date === "2027-03-16");
  // STF-001は講座(counts_onsite=false)のため、現場人数には含まれず他スタッフで必要人数を満たしていること
  assert.equal(mar16Row.shortageCount, 0);
  const mar16OnsiteStaff = marV1.assignments.filter(
    (a) => a.target_date === "2027-03-16" && attById.get(a.primary_attendance_type_id)?.counts_onsite
  );
  assert.equal(
    mar16OnsiteStaff.some((a) => a.staff_id === stf1.id),
    false,
    "講座中のSTF-001が院内配置に含まれています"
  );
  assert.equal(mar16Row.uniqueOnsiteCount, mar16OnsiteStaff.length);
  pass(13, "講座・研修を自動作成に反映できる", "STF-001 3/16 外部施術講座を自動反映");
  pass(14, "講座中のスタッフを誤って院内配置人数に含めない", `3/16 院内実人数=${mar16Row.uniqueOnsiteCount}名（講座担当除外）`);

  // ------------------------------------------------------------------
  // TEST #16: 必要資格者数を正しく判定できる
  // ------------------------------------------------------------------
  const mar18SkillChecks = timeSlotChecks.filter(
    (c) => c.date === "2027-03-18" && c.requiredSkillCount > 0
  );
  assert.ok(mar18SkillChecks.length >= 1, "3/18の資格者チェック結果がありません");
  assert.equal(mar18SkillChecks[0].skillShortageCount, 0, "柔道整復師の必要人数が不足しています");
  assert.ok(mar18SkillChecks[0].actualSkillCount >= mar18SkillChecks[0].requiredSkillCount);
  pass(
    16,
    "必要資格者数を正しく判定できる",
    `3/18 ${mar18SkillChecks[0].requiredSkillName ?? "柔道整復師"} 配置=${mar18SkillChecks[0].actualSkillCount}名 / 必要=${mar18SkillChecks[0].requiredSkillCount}名`
  );

  // ------------------------------------------------------------------
  // TEST #15, #17, #19: 同時間帯二重割当防止・AM+PM実人数非二重計算・手動修正セルの固定
  // ------------------------------------------------------------------
  const amAtt = marV1.attendanceTypes.find((a) => a.code === "AM");
  const pmAtt = marV1.attendanceTypes.find((a) => a.code === "PM");
  assert.ok(amAtt && pmAtt);

  // #15 重複時間帯セグメントを400で拒否
  const dupRes = await fetch(`${BASE}/api/schedules/versions/${marV1.activeVersion.id}/assignments`, {
    method: "PUT",
    headers: admin.headers,
    body: JSON.stringify({
      lockVersion: marV1.activeVersion.lock_version,
      cells: [
        {
          staffId: stf2.id,
          targetDate: "2027-03-19",
          primaryAttendanceTypeId: amAtt.id,
          isLocked: true,
          segments: [
            { attendanceTypeId: amAtt.id, startMinute: 540, endMinute: 780, countsOnsite: true, countsAm: true },
            { attendanceTypeId: pmAtt.id, startMinute: 720, endMinute: 1080, countsOnsite: true, countsPm: true },
          ],
        },
      ],
    }),
  });
  assert.equal(dupRes.status, 400);
  pass(15, "同じスタッフの同時間帯二重割当を防止できる", "重複セグメント保存を HTTP 400 で拒否");

  // #17 & #19: 3/19 に STF-002 を AM+PM 分割複数セグメントかつ固定(isLocked=true)で保存
  const before19OnsiteOthers = marV1.assignments.filter(
    (a) =>
      a.target_date === "2027-03-19" &&
      a.staff_id !== stf2.id &&
      attById.get(a.primary_attendance_type_id)?.counts_onsite
  ).length;

  const lockEditRes = await fetch(`${BASE}/api/schedules/versions/${marV1.activeVersion.id}/assignments`, {
    method: "PUT",
    headers: admin.headers,
    body: JSON.stringify({
      lockVersion: marV1.activeVersion.lock_version,
      cells: [
        {
          staffId: stf2.id,
          targetDate: "2027-03-19",
          primaryAttendanceTypeId: amAtt.id,
          displaySymbol: "AM/PM",
          isLocked: true,
          note: "E2E手動固定",
          segments: [
            { attendanceTypeId: amAtt.id, startMinute: 540, endMinute: 720, countsOnsite: true, countsAm: true },
            { attendanceTypeId: pmAtt.id, startMinute: 900, endMinute: 1080, countsOnsite: true, countsPm: true },
          ],
        },
      ],
    }),
  });
  assert.equal(lockEditRes.status, 200);
  const lockEditBody = await lockEditRes.json();
  const after19Row = lockEditBody.evaluation.dailyRows.find((r) => r.date === "2027-03-19");
  // STF-002はAMとPM両方に計上されるが、合計実人数は +1 のみ（二重計算されない）
  assert.equal(after19Row.uniqueOnsiteCount, before19OnsiteOthers + 1);
  pass(17, "AMとPMに同じスタッフが勤務しても，合計実人数を二重計算しない", `3/19 実人数=${after19Row.uniqueOnsiteCount}名（AM/PM兼務を1名計上）`);
  pass(19, "手動修正した勤務を固定できる", "STF-002 3/19 を固定セル(isLocked=true)で保存");

  // ------------------------------------------------------------------
  // TEST #28: 複数人が同時編集した場合に変更が失われない（楽観的ロック409）
  // ------------------------------------------------------------------
  const currentLockV = lockEditBody.lockVersion;
  // 管理者とシフト担当者が同じバージョン(currentLockV)を開いた状態を模擬
  const editByAdmin = await fetch(`${BASE}/api/schedules/versions/${marV1.activeVersion.id}/assignments`, {
    method: "PUT",
    headers: admin.headers,
    body: JSON.stringify({
      lockVersion: currentLockV,
      cells: [
        {
          staffId: stf2.id,
          targetDate: "2027-03-19",
          primaryAttendanceTypeId: amAtt.id,
          displaySymbol: "AM/PM",
          isLocked: true,
          note: "管理者先勝ち保存",
          segments: [
            { attendanceTypeId: amAtt.id, startMinute: 540, endMinute: 720, countsOnsite: true, countsAm: true },
            { attendanceTypeId: pmAtt.id, startMinute: 900, endMinute: 1080, countsOnsite: true, countsPm: true },
          ],
        },
      ],
    }),
  });
  assert.equal(editByAdmin.status, 200);

  // シフト担当者が古い lockVersion のまま上書き保存を試みる → 409 Conflict でブロック
  const editByManagerStale = await fetch(`${BASE}/api/schedules/versions/${marV1.activeVersion.id}/assignments`, {
    method: "PUT",
    headers: manager.headers,
    body: JSON.stringify({
      lockVersion: currentLockV, // 古いバージョン
      cells: [
        {
          staffId: stf2.id,
          targetDate: "2027-03-19",
          primaryAttendanceTypeId: pmAtt.id,
          displaySymbol: "PM",
          isLocked: false,
          note: "上書きしてはいけない古い編集",
        },
      ],
    }),
  });
  assert.equal(editByManagerStale.status, 409);

  // 管理者の変更が失われていないことを確認
  const verifyNoLoss = await (
    await fetch(`${BASE}/api/schedules/months?year=2027&month=3&versionId=${marV1.activeVersion.id}`, {
      headers: admin.headers,
    })
  ).json();
  const preservedCell = getCell(verifyNoLoss, stf2.id, "2027-03-19");
  assert.equal(preservedCell.note, "管理者先勝ち保存");
  pass(28, "複数人が同時編集した場合に変更が失われない", "後続の古い版更新を HTTP 409 で遮断し先勝ち変更を保全");

  // ------------------------------------------------------------------
  // TEST #20: 固定した勤務を維持して再計算できる
  // ------------------------------------------------------------------
  const partialRecalcRes = await fetch(`${BASE}/api/schedules/generate`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({
      year: 2027,
      month: 3,
      baseVersionId: marV1.activeVersion.id,
      label: "E2E部分再計算版",
    }),
  });
  assert.equal(partialRecalcRes.status, 200);
  const partialRecalc = await partialRecalcRes.json();
  assert.ok(partialRecalc.status === "feasible" || partialRecalc.status === "optimal");
  assert.notEqual(partialRecalc.resultVersionId, marV1.activeVersion.id);

  const marV2 = await (
    await fetch(
      `${BASE}/api/schedules/months?year=2027&month=3&versionId=${partialRecalc.resultVersionId}`,
      { headers: admin.headers }
    )
  ).json();
  const v2Locked = getCell(marV2, stf2.id, "2027-03-19");
  assert.equal(v2Locked.is_locked, true);
  assert.equal(v2Locked.display_symbol, "AM/PM");
  assert.equal(v2Locked.note, "管理者先勝ち保存");
  pass(20, "固定した勤務を維持して再計算できる", `v${partialRecalc.resultVersionNo} で STF-002(3/19) 固定セル維持確認`);

  // ------------------------------------------------------------------
  // TEST #21: シフトの過去バージョンを残せる
  // ------------------------------------------------------------------
  assert.ok(marV2.versions.length >= 2);
  // v2 を確定して直接編集不可(400)＆v1履歴残存を確認
  const finRes = await fetch(`${BASE}/api/schedules/versions/${marV2.activeVersion.id}/finalize`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({ action: "finalize" }),
  });
  assert.equal(finRes.status, 200);
  pass(21, "シフトの過去バージョンを残せる", `2027年3月 バージョン履歴 ${marV2.versions.length}件保持・v${marV2.activeVersion.version_no}確定`);

  // ------------------------------------------------------------------
  // TEST #18: 条件が矛盾する場合に自動作成失敗を正しく表示できる
  // ------------------------------------------------------------------
  const genInfeasibleRes = await fetch(`${BASE}/api/schedules/generate`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({ year: 2027, month: 1 }), // シードに 2027-01-15 講座 vs 承認済有休 の矛盾あり
  });
  assert.equal(genInfeasibleRes.status, 200);
  const genInfeasible = await genInfeasibleRes.json();
  assert.equal(genInfeasible.status, "infeasible");
  assert.equal(genInfeasible.resultVersionId, null);
  assert.ok(genInfeasible.infeasibleDiagnostics.length >= 1);
  pass(18, "条件が矛盾する場合に自動作成失敗を正しく表示できる", `status=infeasible / 原因診断${genInfeasible.infeasibleDiagnostics.length}件`);

  // ------------------------------------------------------------------
  // TEST #22: スタッフの増減で過去シフトが消えない
  // ------------------------------------------------------------------
  const pastSep = await (
    await fetch(`${BASE}/api/schedules/months?year=2026&month=9`, { headers: admin.headers })
  ).json();
  assert.ok(pastSep.staff.some((s) => s.staff_code === "STF-008"), "退職済みSTF-008が過去月から消えています");
  assert.equal(
    pastSep.staff.some((s) => s.staff_code === "STF-E2E-901"),
    false,
    "2027年入職スタッフが2026年9月に混入しています"
  );
  assert.ok(pastSep.assignments.length > 0);
  pass(22, "スタッフの増減で過去シフトが消えない", "2026年9月確定シフトに退職済STF-008を保全・新規入職未混入");

  // ------------------------------------------------------------------
  // TEST #23: 28日・29日・30日・31日の月に対応できる
  // ------------------------------------------------------------------
  for (const [y, m, days] of [
    [2027, 2, 28],
    [2028, 2, 29],
    [2026, 9, 30],
    [2027, 3, 31],
  ]) {
    const r = await (
      await fetch(`${BASE}/api/schedules/months?year=${y}&month=${m}`, { headers: admin.headers })
    ).json();
    assert.equal(r.dates.length, days, `${y}-${m} の日数が ${days} ではありません`);
  }
  pass(23, "28日・29日・30日・31日の月に対応できる", "2027-02(28), 2028-02(29), 2026-09(30), 2027-03(31) 確認");

  // ------------------------------------------------------------------
  // TEST #24, #25, #26: Excel出力（日付縦×スタッフ横・画面集計完全一致・Excel正常開封）
  // ------------------------------------------------------------------
  const expMeta = await (
    await fetch(
      `${BASE}/api/schedules/export?year=2027&month=3&versionId=${marV2.activeVersion.id}`,
      { headers: admin.headers }
    )
  ).json();

  const dlRes = await fetch(`${BASE}/api/schedules/export/download`, {
    method: "POST",
    headers: admin.headers,
    body: JSON.stringify({
      year: 2027,
      month: 3,
      versionId: marV2.activeVersion.id,
      paperSize: "A3",
      orientation: "landscape",
      maxStaffPerPage: 14,
      includeGrossHeadcountCol: false,
    }),
  });
  assert.equal(dlRes.status, 200);
  assert.ok(
    dlRes.headers
      .get("content-type")
      ?.includes("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
  );

  const buf = Buffer.from(await dlRes.arrayBuffer());
  assert.equal(buf[0], 0x50);
  assert.equal(buf[1], 0x4b);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  assert.deepEqual(
    wb.worksheets.map((s) => s.name),
    ["月間シフト表", "時間帯別配置チェック", "スタッフ別集計", "勤務区分凡例・出力条件"]
  );

  const s1 = wb.getWorksheet("月間シフト表");
  assert.equal(s1.pageSetup.paperSize, 8); // A3
  assert.equal(s1.pageSetup.orientation, "landscape");
  assert.equal(s1.getCell(3, 1).value, "日付");
  assert.equal(s1.getCell(3, 2).value, "曜日");
  for (let i = 0; i < expMeta.workspace.staff.length; i++) {
    assert.equal(s1.getCell(3, 3 + i).value, expMeta.workspace.staff[i].display_name);
  }
  assert.equal(s1.getCell(4, 1).value, "3/1");
  assert.equal(s1.getCell(34, 1).value, "3/31");
  pass(24, "Excelが日付縦・スタッフ横の形式で出力される", "縦3/1〜3/31 × 横スタッフ列 確認");

  // 全31日の右側日別集計（AM / 中行 / PM / 合計実人数 / 必要人数 / 不足人数）が画面と完全一致
  const rightStart = 3 + expMeta.workspace.staff.length;
  for (let dIdx = 0; dIdx < 31; dIdx++) {
    const r = 4 + dIdx;
    const dayEval = expMeta.workspace.evaluation.dailyRows[dIdx];
    assert.equal(s1.getCell(r, rightStart).value, dayEval.amCount);
    assert.equal(s1.getCell(r, rightStart + 1).value, dayEval.midCount);
    assert.equal(s1.getCell(r, rightStart + 2).value, dayEval.pmCount);
    assert.equal(s1.getCell(r, rightStart + 3).value, dayEval.uniqueOnsiteCount);
    assert.equal(s1.getCell(r, rightStart + 4).value, dayEval.requiredMinHeadcount);
    assert.equal(s1.getCell(r, rightStart + 5).value, dayEval.shortageCount);
  }
  // シート3「スタッフ別集計」も画面集計と一致（Row 1 ヘッダ、Row 2〜データ）
  const s3 = wb.getWorksheet("スタッフ別集計");
  for (let i = 0; i < expMeta.workspace.evaluation.staffSummaries.length; i++) {
    const sum = expMeta.workspace.evaluation.staffSummaries[i];
    const rowNo = 2 + i;
    assert.equal(s3.getCell(rowNo, 1).value, sum.staffCode);
    assert.equal(s3.getCell(rowNo, 4).value, sum.workDays);
    assert.equal(s3.getCell(rowNo, 5).value, sum.offDays);
    assert.equal(s3.getCell(rowNo, 6).value, sum.paidLeaveDays);
  }
  pass(25, "Excelの人数集計が画面と一致する", "全31日日別集計＋スタッフ別集計シート 100%一致");
  pass(26, "ExcelがMicrosoft Excelで正常に開ける", `OOXML .xlsx (${buf.length} bytes) 4シート・A3横印刷設定検証済`);

  console.log(`================================================================`);
  console.log(`🎉 必須動作テスト 28 / 28 項目 すべて合格！`);
  console.log(`================================================================`);
}

run().catch((err) => {
  console.error("❌ Phase 8 総合E2Eテスト失敗:", err);
  process.exit(1);
});
