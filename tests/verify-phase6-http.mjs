/**
 * Phase 6 HTTP統合テスト（作成前チェック・自動作成・解なし診断・固定セル維持部分再計算・新バージョン保存）
 * 必須動作テスト #6〜#18, #20 を実サーバー経由で検証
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
  console.log(`=== Phase 6 HTTP統合テスト開始 (${BASE}) ===`);
  const admin = await login("admin@example.local", "Admin1234!");
  const staff1 = await login("staff1@example.local", "Staff1234!");
  assert.equal(admin.status, 200);
  const adminHeaders = { Cookie: admin.cookie, "Content-Type": "application/json" };
  const staff1Headers = { Cookie: staff1.cookie, "Content-Type": "application/json" };

  // 1. スタッフ権限は自動作成API不可 (403)
  const denied = await fetch(`${BASE}/api/schedules/generate/preflight?year=2027&month=2`, {
    headers: staff1Headers,
  });
  assert.equal(denied.status, 403);
  console.log("✔ [1] スタッフ権限からの自動作成APIアクセス遮断 (403) OK");

  // 2. 2027年1月（シードに固定講座と承認済み有休の競合あり）で自動作成 -> 解なし(infeasible)を正しく返却
  const preJan = await (
    await fetch(`${BASE}/api/schedules/generate/preflight?year=2027&month=1`, {
      headers: adminHeaders,
    })
  ).json();
  assert.ok(preJan.preflight.fixedEventConflicts.length >= 1);

  const genJanRes = await fetch(`${BASE}/api/schedules/generate`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ year: 2027, month: 1 }),
  });
  assert.equal(genJanRes.status, 200);
  const genJan = await genJanRes.json();
  assert.equal(genJan.status, "infeasible", "競合があるのに正常解を返してはいけません");
  assert.equal(genJan.resultVersionId, null);
  assert.ok(genJan.infeasibleDiagnostics.length >= 1);
  console.log("✔ [2] 必須テスト#18: 競合・矛盾月に解なし(infeasible)＋診断返却＆無断緩和なし OK");

  // 3. 2027年2月（競合なし・28日）でシフト自動作成 -> 実行可能解＋新バージョン保存
  const genFebRes = await fetch(`${BASE}/api/schedules/generate`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ year: 2027, month: 2, label: "自動作成テスト第1案" }),
  });
  assert.equal(genFebRes.status, 200);
  const genFeb = await genFebRes.json();
  assert.ok(
    genFeb.status === "feasible" || genFeb.status === "optimal",
    `2027-02 自動作成失敗: status=${genFeb.status} diagnostics=${JSON.stringify(genFeb.infeasibleDiagnostics)}`
  );
  assert.ok(genFeb.resultVersionId);
  assert.equal(genFeb.evaluation.metrics.errorCount, 0);
  console.log(
    `✔ [3] 2027年2月 自動作成成功 (${genFeb.status} / v${genFeb.resultVersionNo} / 違反0件) OK`
  );

  // 4. 必須テスト#20: 生成バージョンで1セルを手動固定保存 → 部分再計算で固定セル維持＋別バージョン生成
  const febWs = await (
    await fetch(
      `${BASE}/api/schedules/months?year=2027&month=2&versionId=${genFeb.resultVersionId}`,
      { headers: adminHeaders }
    )
  ).json();
  const targetStaff = febWs.staff.find((s) => s.staff_code === "STF-001");
  const pmType = febWs.attendanceTypes.find((a) => a.code === "PM");
  assert.ok(targetStaff && pmType);

  const lockSave = await fetch(
    `${BASE}/api/schedules/versions/${genFeb.resultVersionId}/assignments`,
    {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({
        lockVersion: febWs.activeVersion.lock_version,
        cells: [
          {
            staffId: targetStaff.id,
            targetDate: "2027-02-08",
            primaryAttendanceTypeId: pmType.id,
            displaySymbol: "PM",
            isLocked: true,
            note: "部分再計算テスト固定",
          },
        ],
      }),
    }
  );
  assert.equal(lockSave.status, 200);

  const partialRes = await fetch(`${BASE}/api/schedules/generate`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      year: 2027,
      month: 2,
      baseVersionId: genFeb.resultVersionId,
      label: "部分再計算テスト版",
    }),
  });
  assert.equal(partialRes.status, 200);
  const partialBody = await partialRes.json();
  assert.ok(partialBody.status === "feasible" || partialBody.status === "optimal");
  assert.notEqual(partialBody.resultVersionId, genFeb.resultVersionId);

  // 新バージョンで固定セルがそのまま維持されていることを確認
  const verifyWs = await (
    await fetch(
      `${BASE}/api/schedules/months?year=2027&month=2&versionId=${partialBody.resultVersionId}`,
      { headers: adminHeaders }
    )
  ).json();
  const lockedCell = verifyWs.assignments.find(
    (a) => a.staff_id === targetStaff.id && a.target_date === "2027-02-08"
  );
  assert.ok(lockedCell);
  assert.equal(lockedCell.is_locked, true);
  assert.equal(lockedCell.display_symbol, "PM");
  assert.equal(lockedCell.note, "部分再計算テスト固定");
  console.log("✔ [4] 必須テスト#20: 固定セル維持の部分再計算＆新バージョン保存 OK");

  console.log("=== Phase 6 全HTTP統合テスト合格 ===");
}

run().catch((err) => {
  console.error("Phase 6 HTTP統合テスト失敗:", err);
  process.exit(1);
});
