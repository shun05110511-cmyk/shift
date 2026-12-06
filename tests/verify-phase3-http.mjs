/**
 * Phase 3 HTTP統合テスト（受付期間・スマホ希望申請・提出・承認/差戻し/代理入力・プライバシー保護）
 * 必須動作テスト #2, #3, #4, #5, #27 を検証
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
  console.log(`=== Phase 3 HTTP統合テスト開始 (${BASE}) ===`);
  const admin = await login("admin@example.local", "Admin1234!");
  const staff1 = await login("staff1@example.local", "Staff1234!");
  assert.equal(admin.status, 200);
  assert.equal(staff1.status, 200);

  const adminHeaders = { Cookie: admin.cookie, "Content-Type": "application/json" };
  const staff1Headers = { Cookie: staff1.cookie, "Content-Type": "application/json" };

  // 1. テスト#27: スタッフは管理用希望一覧・承認APIへアクセス不可(403) & 本人APIに他者理由が含まれない
  const deniedWin = await fetch(`${BASE}/api/requests/windows`, { headers: staff1Headers });
  assert.equal(deniedWin.status, 403);
  const deniedApp = await fetch(`${BASE}/api/requests/approvals`, { headers: staff1Headers });
  assert.equal(deniedApp.status, 403);

  const myRes = await fetch(`${BASE}/api/my-requests`, { headers: staff1Headers });
  assert.equal(myRes.status, 200);
  const myData = await myRes.json();
  const rawText = JSON.stringify(myData);
  assert.equal(
    rawText.includes("他スタッフ非公開理由"),
    false,
    "他スタッフの非公開希望理由が漏洩しています！"
  );
  assert.ok(myData.activeWindow);
  const winId = myData.activeWindow.id;
  console.log("✔ [1] 必須テスト#27: 他スタッフの非公開希望理由遮断 & API 403 OK");

  // 2. テスト#2: スタッフ本人による下書き保存→一括提出（指定時間帯のみ可能含む）
  const draft1 = await fetch(`${BASE}/api/my-requests`, {
    method: "POST",
    headers: { ...staff1Headers },
    body: JSON.stringify({
      requestWindowId: winId,
      targetDate: "2027-01-20",
      requestType: "available_time_window_only",
      startMinute: 540,
      endMinute: 780,
      reason: "午後は外部用事のため",
      saveMode: "draft",
    }),
  });
  assert.equal(draft1.status, 201);
  const { id: myReqId } = await draft1.json();

  const submitRes = await fetch(`${BASE}/api/my-requests/submit`, {
    method: "POST",
    headers: staff1Headers,
    body: JSON.stringify({ requestWindowId: winId }),
  });
  assert.equal(submitRes.status, 200);
  const submitData = await submitRes.json();
  assert.ok(submitData.submittedCount >= 1);
  console.log("✔ [2] 必須テスト#2: スタッフ本人の希望下書き保存・提出 OK");

  // 3. テスト#3: 管理者による提出状況・未提出者・希望休集中日の確認
  const winRes = await fetch(`${BASE}/api/requests/windows?windowId=${winId}`, {
    headers: adminHeaders,
  });
  assert.equal(winRes.status, 200);
  const winData = await winRes.json();
  assert.ok(winData.summary.submittedStaffCount >= 2);
  assert.ok(winData.summary.unsubmittedStaffCount >= 1);
  assert.ok(
    winData.summary.concentratedDays.some((d) => d.date === "2027-01-12"),
    "2027-01-12 の希望休集中が検知されていません"
  );
  console.log("✔ [3] 必須テスト#3: 管理者の提出状況・未提出者・希望休集中日確認 OK");

  // 4. テスト#4: 希望の差戻し → 承認（強制力設定） → 楽観的ロック409 → 管理者代理登録
  const appList = await (
    await fetch(`${BASE}/api/requests/approvals?windowId=${winId}`, {
      headers: adminHeaders,
    })
  ).json();
  const targetReq = appList.requests.find((r) => r.id === myReqId);
  assert.ok(targetReq);
  assert.equal(targetReq.status, "submitted");

  // 差戻し
  const retRes = await fetch(`${BASE}/api/requests/approvals/${myReqId}`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      action: "return",
      decisionNote: "終了時刻を再確認してください",
      lockVersion: targetReq.lock_version,
    }),
  });
  assert.equal(retRes.status, 200);
  const retData = await retRes.json();
  assert.equal(retData.status, "returned");

  // 古いlockVersionで承認しようとすると409
  const staleRes = await fetch(`${BASE}/api/requests/approvals/${myReqId}`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      action: "approve",
      lockVersion: targetReq.lock_version,
    }),
  });
  assert.equal(staleRes.status, 409);

  // 最新lockVersionで承認（hard_mandatory指定）
  const appRes = await fetch(`${BASE}/api/requests/approvals/${myReqId}`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      action: "approve",
      priorityMode: "hard_mandatory",
      decisionNote: "時間指定で承認しました",
      lockVersion: retData.lockVersion,
    }),
  });
  assert.equal(appRes.status, 200);
  const appData = await appRes.json();
  assert.equal(appData.status, "approved");
  assert.equal(appData.priorityMode, "hard_mandatory");

  // 管理者代理入力
  const proxyStaff = appList.staff.find((s) => s.staff_code === "STF-005");
  const proxyRes = await fetch(`${BASE}/api/requests/proxy`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      requestWindowId: winId,
      staffId: proxyStaff.id,
      targetDate: "2027-01-22",
      requestType: "paid_leave",
      priorityMode: "hard_mandatory",
      initialStatus: "approved",
      reason: "電話連絡のため代理登録",
      decisionNote: "管理者代理承認",
    }),
  });
  assert.equal(proxyRes.status, 201);
  console.log("✔ [4] 必須テスト#4: 差戻し・楽観的ロック409・強制力付き承認・代理入力 OK");

  // 5. 新規受付期間作成 + 締切後の変更依頼フロー確認
  const newWinRes = await fetch(`${BASE}/api/requests/windows`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      targetYear: 2027,
      targetMonth: 2,
      title: "2027年2月 テスト受付",
      openAt: "2026-11-01T00:00:00Z",
      closeAt: "2026-11-15T15:00:00Z", // 過去の締切
      maxDayOffRequests: 3,
      allowPostDeadlineChangeRequest: true,
      unsubmittedPolicy: "warn_and_allow",
      status: "closed",
    }),
  });
  assert.equal(newWinRes.status, 201);
  const { id: closedWinId } = await newWinRes.json();

  const postChangeRes = await fetch(`${BASE}/api/my-requests`, {
    method: "POST",
    headers: staff1Headers,
    body: JSON.stringify({
      requestWindowId: closedWinId,
      targetDate: "2027-02-10",
      requestType: "day_off",
      reason: "締切後の急用",
      saveMode: "draft",
    }),
  });
  assert.equal(postChangeRes.status, 201);
  const postChangeBody = await postChangeRes.json();
  assert.equal(postChangeBody.isPostDeadlineChange, true);
  assert.equal(postChangeBody.status, "submitted");
  console.log("✔ [5] 新規受付期間作成 & 締切後変更依頼フラグ自動付与 OK");

  console.log("=== Phase 3 全HTTP統合テスト合格 ===");
}

run().catch((err) => {
  console.error("Phase 3 HTTP統合テスト失敗:", err);
  process.exit(1);
});
