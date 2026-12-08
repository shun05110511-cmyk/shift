/**
 * Phase 5 HTTP統合テスト（月間シフト手動編集・固定・履歴・確定・公開・同時編集409・過去月退職者保全・28/29/30/31日）
 * 必須動作テスト #14, #15, #17, #19, #21, #22, #23, #28 を検証
 */
import assert from "node:assert/strict";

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
  return { status: res.status, cookie: extractCookie(res) };
}

async function run() {
  console.log(`=== Phase 5 HTTP統合テスト開始 (${BASE}) ===`);
  const admin = await login("admin@example.local", "Admin1234!");
  const staff1 = await login("staff1@example.local", "Staff1234!");
  assert.equal(admin.status, 200);
  assert.equal(staff1.status, 200);

  const adminHeaders = { Cookie: admin.cookie, "Content-Type": "application/json" };
  const staff1Headers = { Cookie: staff1.cookie, "Content-Type": "application/json" };

  // 1. テスト#22: 過去月（2026年9月）に退職済みスタッフSTF-008が保持されていること
  const pastRes = await fetch(`${BASE}/api/schedules/months?year=2026&month=9`, {
    headers: adminHeaders,
  });
  assert.equal(pastRes.status, 200);
  const pastData = await pastRes.json();
  assert.equal(pastData.dates.length, 30);
  assert.ok(
    pastData.staff.some((s) => s.staff_code === "STF-008"),
    "退職済みスタッフ STF-008 が過去月(2026年9月)から消えています"
  );
  console.log("✔ [1] 必須テスト#22: 過去月(2026年9月)での退職済みスタッフ保全確認 OK");

  // 2. テスト#23: 28日(2027-02)・29日(2028-02)・31日(2027-01)の月に対応
  for (const [y, m, expectedDays] of [
    [2027, 2, 28],
    [2028, 2, 29],
    [2027, 1, 31],
  ]) {
    const r = await fetch(`${BASE}/api/schedules/months?year=${y}&month=${m}`, {
      headers: adminHeaders,
    });
    assert.equal(r.status, 200);
    const d = await r.json();
    assert.equal(d.dates.length, expectedDays);
  }
  console.log("✔ [2] 必須テスト#23: 28日/29日/30日/31日すべての月に対応 OK");

  // 3. 2027年1月のシフト手動編集・複数時間帯（AM+PM実人数1名 & 講座現場外）・固定・重複拒否(400)
  const janData = await (
    await fetch(`${BASE}/api/schedules/months?year=2027&month=1`, { headers: adminHeaders })
  ).json();
  const verId = janData.activeVersion.id;
  const lockV1 = janData.activeVersion.lock_version;
  const stf1 = janData.staff.find((s) => s.staff_code === "STF-001");
  const stf3 = janData.staff.find((s) => s.staff_code === "STF-003");
  const amType = janData.attendanceTypes.find((a) => a.code === "AM");
  const pmType = janData.attendanceTypes.find((a) => a.code === "PM");
  const lecType = janData.attendanceTypes.find((a) => a.code === "LECTURE");
  assert.ok(stf1 && stf3 && amType && pmType && lecType);

  // テスト#15: 重複時間帯セグメントは400で拒否
  const overlapSave = await fetch(`${BASE}/api/schedules/versions/${verId}/assignments`, {
    method: "PUT",
    headers: adminHeaders,
    body: JSON.stringify({
      lockVersion: lockV1,
      cells: [
        {
          staffId: stf1.id,
          targetDate: "2027-01-04",
          primaryAttendanceTypeId: amType.id,
          isLocked: true,
          segments: [
            {
              attendanceTypeId: amType.id,
              startMinute: 540,
              endMinute: 780,
              countsOnsite: true,
              countsAm: true,
            },
            {
              attendanceTypeId: pmType.id,
              startMinute: 720,
              endMinute: 1080,
              countsOnsite: true,
              countsPm: true,
            },
          ],
        },
      ],
    }),
  });
  assert.equal(overlapSave.status, 400);

  // 正常な複数時間帯保存（STF-001: AM+PM固定、STF-003: 講座［現場外］）
  const saveRes = await fetch(`${BASE}/api/schedules/versions/${verId}/assignments`, {
    method: "PUT",
    headers: adminHeaders,
    body: JSON.stringify({
      lockVersion: lockV1,
      cells: [
        {
          staffId: stf1.id,
          targetDate: "2027-01-04",
          primaryAttendanceTypeId: amType.id,
          displaySymbol: "AM/PM",
          isLocked: true,
          segments: [
            {
              attendanceTypeId: amType.id,
              startMinute: 540,
              endMinute: 720,
              countsOnsite: true,
              countsAm: true,
            },
            {
              attendanceTypeId: pmType.id,
              startMinute: 900,
              endMinute: 1080,
              countsOnsite: true,
              countsPm: true,
            },
          ],
        },
        {
          staffId: stf3.id,
          targetDate: "2027-01-04",
          primaryAttendanceTypeId: lecType.id,
          displaySymbol: "講座",
          isLocked: true,
          segments: [
            {
              attendanceTypeId: lecType.id,
              startMinute: 780,
              endMinute: 960,
              countsOnsite: false,
            },
          ],
        },
      ],
    }),
  });
  assert.equal(saveRes.status, 200);
  const saveBody = await saveRes.json();
  const d4 = saveBody.evaluation.dailyRows.find((d) => d.date === "2027-01-04");
  assert.equal(d4.amCount, 1);
  assert.equal(d4.pmCount, 1);
  assert.equal(d4.uniqueOnsiteCount, 1, "AM+PM兼務でも実人数1名、講座は現場人数外");
  console.log("✔ [3] 必須テスト#14,#15,#17,#19: 複数時間帯・重複拒否(400)・固定・実人数集計 OK");

  // 4. テスト#28: 同時編集競合（古いlockVersionで保存すると409 Conflict）
  const conflictSave = await fetch(`${BASE}/api/schedules/versions/${verId}/assignments`, {
    method: "PUT",
    headers: adminHeaders,
    body: JSON.stringify({
      lockVersion: lockV1, // 古いバージョン
      cells: [
        {
          staffId: stf1.id,
          targetDate: "2027-01-05",
          primaryAttendanceTypeId: amType.id,
          isLocked: false,
        },
      ],
    }),
  });
  assert.equal(conflictSave.status, 409);
  console.log("✔ [4] 必須テスト#28: 同時編集時の楽観的ロック競合検知 (409) OK");

  // 5. テスト#21: 確定・公開・確定後の直接編集禁止(400)・複製による新バージョン作成・スタッフ公開シフト確認
  const finRes = await fetch(`${BASE}/api/schedules/versions/${verId}/finalize`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ action: "finalize" }),
  });
  assert.equal(finRes.status, 200);

  const directEditFinalized = await fetch(`${BASE}/api/schedules/versions/${verId}/assignments`, {
    method: "PUT",
    headers: adminHeaders,
    body: JSON.stringify({
      lockVersion: saveBody.lockVersion + 1,
      cells: [{ staffId: stf1.id, targetDate: "2027-01-05", primaryAttendanceTypeId: amType.id }],
    }),
  });
  assert.equal(directEditFinalized.status, 400);

  const pubRes = await fetch(`${BASE}/api/schedules/versions/${verId}/finalize`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ action: "publish" }),
  });
  assert.equal(pubRes.status, 200);

  // スタッフ(STF-003)が /api/my-shift で公開された2027年1月の自分のシフトのみ取得できること
  const myShiftRes = await fetch(`${BASE}/api/my-shift?year=2027&month=1`, {
    headers: staff1Headers,
  });
  assert.equal(myShiftRes.status, 200);
  const myShift = await myShiftRes.json();
  assert.equal(myShift.activeVersion.year, 2027);
  assert.equal(myShift.activeVersion.month, 1);
  assert.equal(myShift.assignments.length, 1);
  assert.equal(myShift.assignments[0].display_symbol, "講座");

  // 確定版から新バージョン複製（履歴保全）
  const cloneRes = await fetch(`${BASE}/api/schedules/versions`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      action: "clone_version",
      year: 2027,
      month: 1,
      sourceVersionId: verId,
      label: "第2案（修正版）",
    }),
  });
  assert.equal(cloneRes.status, 201);
  const cloned = await cloneRes.json();
  assert.equal(cloned.versionNo, 2);
  console.log("✔ [5] 必須テスト#21: 確定・確定版保護・公開・スタッフ閲覧・新バージョン複製 OK");

  console.log("=== Phase 5 全HTTP統合テスト合格 ===");
}

run().catch((err) => {
  console.error("Phase 5 HTTP統合テスト失敗:", err);
  process.exit(1);
});
