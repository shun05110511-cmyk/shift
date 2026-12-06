/**
 * 実起動Next.jsサーバーに対する Phase 1 HTTP統合テスト
 * 使い方: node tests/verify-http.mjs http://127.0.0.1:3000
 */
import assert from "node:assert/strict";

const BASE = process.argv[2] || "http://127.0.0.1:3000";

function extractCookie(res) {
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) return "";
  return setCookie.split(";")[0];
}

async function login(email, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json();
  return { status: res.status, cookie: extractCookie(res), body };
}

async function run() {
  console.log(`=== HTTP統合テスト開始 (${BASE}) ===`);

  // 1. Health check
  const healthRes = await fetch(`${BASE}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.status, "ok");
  assert.equal(health.tableCount, 29);
  assert.ok(health.staffCount >= 8);
  console.log("✔ [1] /api/health OK (29テーブル・DB稼働確認)");

  // 2. 未ログイン状態での保護確認
  const unauthMe = await fetch(`${BASE}/api/auth/me`);
  assert.equal(unauthMe.status, 401);
  const unauthHome = await fetch(`${BASE}/`, { redirect: "manual" });
  assert.equal(unauthHome.status, 307);
  assert.ok(unauthHome.headers.get("location")?.includes("/login"));
  console.log("✔ [2] 未認証アクセス遮断 (/api/auth/me=401, /=307->/login)");

  // 3. 誤パスワード拒否
  const badLogin = await login("admin@example.local", "WrongPassword!");
  assert.equal(badLogin.status, 401);
  console.log("✔ [3] 誤パスワードログイン拒否 (401)");

  // 4. 管理者ログイン & 主要画面レンダリング確認
  const adminLogin = await login("admin@example.local", "Admin1234!");
  assert.equal(adminLogin.status, 200);
  assert.ok(adminLogin.cookie.startsWith("shift_manager_session="));
  const adminHeaders = { Cookie: adminLogin.cookie };

  for (const path of [
    "/",
    "/staff",
    "/admin/roles",
    "/settings/attendance-types",
    "/settings/templates",
    "/settings/common-rules",
    "/settings/day-time-rules",
    "/settings/staff-rules",
    "/requests/windows",
    "/my-requests",
    "/requests/approvals",
    "/events",
    "/schedules/generate",
    "/schedules/editor",
    "/schedules/staffing-check",
    "/schedules/history",
    "/schedules/export",
    "/my-shift",
  ]) {
    const pageRes = await fetch(`${BASE}${path}`, { headers: adminHeaders });
    assert.equal(pageRes.status, 200, `画面 ${path} がHTTP 200になりませんでした`);
    const html = await pageRes.text();
    assert.ok(html.includes("シフト"), `画面 ${path} に期待テキストがありません`);
  }
  console.log("✔ [4] 管理者で全18保護画面が正常レンダリング (HTTP 200)");

  // 5. 管理者による架空スタッフ新規登録 & 重複ID 409確認
  const uniqueCode = `STF-T${Date.now().toString().slice(-4)}`;
  const createRes = await fetch(`${BASE}/api/staff`, {
    method: "POST",
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      staffCode: uniqueCode,
      fullName: "テスト 太郎",
      displayName: "テスト",
      department: "施術部",
      jobTitle: "柔道整復師",
      roleTitle: "検証用スタッフ",
      hireDate: "2026-12-01",
      displayOrder: 99,
      notes: "HTTP自動テスト登録",
    }),
  });
  assert.equal(createRes.status, 201);

  const dupRes = await fetch(`${BASE}/api/staff`, {
    method: "POST",
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      staffCode: uniqueCode,
      fullName: "重複 テスト",
      displayName: "重複",
      hireDate: "2026-12-01",
    }),
  });
  assert.equal(dupRes.status, 409);
  console.log("✔ [5] スタッフ新規登録 (201) & 重複スタッフID検知 (409)");

  // 6. スタッフアカウントでの権限分離 & 他者情報非公開テスト
  const staffLogin = await login("staff1@example.local", "Staff1234!");
  assert.equal(staffLogin.status, 200);
  const staffHeaders = { Cookie: staffLogin.cookie };

  const staffOwnRes = await fetch(`${BASE}/api/staff`, { headers: staffHeaders });
  assert.equal(staffOwnRes.status, 200);
  const staffOwnData = await staffOwnRes.json();
  assert.equal(staffOwnData.scope, "self");
  assert.equal(staffOwnData.staff.length, 1);
  assert.equal(staffOwnData.staff[0].staff_code, "STF-003");

  const staffCreateDenied = await fetch(`${BASE}/api/staff`, {
    method: "POST",
    headers: { ...staffHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      staffCode: "STF-NG",
      fullName: "不正",
      displayName: "不正",
      hireDate: "2026-12-01",
    }),
  });
  assert.equal(staffCreateDenied.status, 403);

  const staffRolesDenied = await fetch(`${BASE}/api/admin/roles`, {
    headers: staffHeaders,
  });
  assert.equal(staffRolesDenied.status, 403);

  const staffRolesPage = await fetch(`${BASE}/admin/roles`, {
    headers: staffHeaders,
  });
  const staffRolesHtml = await staffRolesPage.text();
  assert.ok(staffRolesHtml.includes("アクセス権限がありません"));
  console.log("✔ [6] スタッフ権限分離確認 (本人データのみ・API 403・管理画面拒否)");

  // 7. シフト担当者ログイン & 管理者による権限変更即時反映テスト
  const mgrLogin = await login("manager@example.local", "Manager1234!");
  assert.equal(mgrLogin.status, 200);
  const mgrHeaders = { Cookie: mgrLogin.cookie };

  const mgrRolesDenied = await fetch(`${BASE}/api/admin/roles`, {
    headers: mgrHeaders,
  });
  assert.equal(mgrRolesDenied.status, 403);

  const rolesListRes = await fetch(`${BASE}/api/admin/roles`, {
    headers: adminHeaders,
  });
  assert.equal(rolesListRes.status, 200);
  const rolesData = await rolesListRes.json();
  const mgrRole = rolesData.roles.find((r) => r.code === "shift_manager");
  assert.ok(mgrRole);
  const origPerms = mgrRole.permissions;

  // シフト担当者に staff:write を一時付与 → 即時 /api/auth/me に反映されることを確認 → 元に戻す
  const updatedPerms = Array.from(new Set([...origPerms, "staff:write"]));
  const patchRes = await fetch(`${BASE}/api/admin/roles/${mgrRole.id}`, {
    method: "PATCH",
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ permissions: updatedPerms }),
  });
  assert.equal(patchRes.status, 200);

  const mgrMeRes = await fetch(`${BASE}/api/auth/me`, { headers: mgrHeaders });
  const mgrMe = await mgrMeRes.json();
  assert.ok(mgrMe.user.permissions.includes("staff:write"));

  // 元に戻す
  const revertRes = await fetch(`${BASE}/api/admin/roles/${mgrRole.id}`, {
    method: "PATCH",
    headers: { ...adminHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ permissions: origPerms }),
  });
  assert.equal(revertRes.status, 200);
  console.log("✔ [7] シフト担当者権限の動的変更・即時反映・復元テスト OK");

  // 8. ログアウト検証
  const logoutRes = await fetch(`${BASE}/api/auth/logout`, {
    method: "POST",
    headers: adminHeaders,
  });
  assert.equal(logoutRes.status, 200);
  console.log("✔ [8] ログアウト確認 OK");

  console.log("=== 全HTTP統合テスト合格 ===");
}

run().catch((err) => {
  console.error("HTTP統合テスト失敗:", err);
  process.exit(1);
});
