/**
 * Phase 4 HTTP統合テスト（講座・研修・学会・出勤扱い登録、複数スタッフ、固定予定、競合検知＆無断削除禁止）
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
  console.log(`=== Phase 4 HTTP統合テスト開始 (${BASE}) ===`);
  const admin = await login("admin@example.local", "Admin1234!");
  const staff1 = await login("staff1@example.local", "Staff1234!");
  assert.equal(admin.status, 200);
  assert.equal(staff1.status, 200);

  const adminHeaders = { Cookie: admin.cookie, "Content-Type": "application/json" };
  const staff1Headers = { Cookie: staff1.cookie, "Content-Type": "application/json" };

  // 1. スタッフ権限は /api/events へアクセス不可 (403)
  const denied = await fetch(`${BASE}/api/events`, { headers: staff1Headers });
  assert.equal(denied.status, 403);
  console.log("✔ [1] スタッフ権限からの特別予定APIアクセス遮断 (403) OK");

  // 2. 初期シードの特別予定一覧取得 & 承認済み有休との競合検知（無断削除されないこと）
  const initRes = await fetch(`${BASE}/api/events`, { headers: adminHeaders });
  assert.equal(initRes.status, 200);
  const initData = await initRes.json();
  assert.ok(initData.events.length >= 2);
  const seededLecture = initData.events.find((e) => e.target_date === "2027-01-15");
  assert.ok(seededLecture);
  assert.equal(seededLecture.counts_onsite, false);
  assert.equal(seededLecture.counts_as_attendance, true);
  assert.equal(seededLecture.assignees.length, 2);
  assert.ok(
    seededLecture.conflicts.some((c) => c.code === "APPROVED_LEAVE_CONFLICT"),
    "承認済み有休との競合が検知されていません"
  );
  console.log("✔ [2] シード講座の複数担当・現場人数外設定・承認済み有休との競合検知 OK");

  // 3. 学会（複数スタッフ・出勤扱い・現場人数外・固定）を新規登録し、同時間帯重複競合を検知
  const confType = initData.attendanceTypes.find((a) => a.code === "CONFERENCE");
  const stf1 = initData.staff.find((s) => s.staff_code === "STF-001");
  const stf2 = initData.staff.find((s) => s.staff_code === "STF-002");
  assert.ok(confType && stf1 && stf2);

  const createRes = await fetch(`${BASE}/api/events`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      title: "日本柔道整復学会（テスト）",
      targetDate: "2027-01-15", // 既存の13:00-16:00講座とSTF-001が重複する時間帯
      startMinute: 840, // 14:00
      endMinute: 1020, // 17:00
      location: "幕張メッセ",
      attendanceTypeId: confType.id,
      countsAsAttendance: true,
      countsWorkTime: true,
      countsOnsite: false,
      isFixed: true,
      notes: "学会発表",
      assignees: [
        { staffId: stf1.id, roleNote: "発表者", isFixed: true },
        { staffId: stf2.id, roleNote: "共同発表", isFixed: true },
      ],
    }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.ok(
    created.conflicts.some((c) => c.code === "EVENT_TIME_OVERLAP"),
    "同一スタッフの同時間帯別予定重複が検知されていません"
  );
  console.log("✔ [3] 学会新規登録 & 同一スタッフ同時間帯重複競合検知 OK");

  // 4. 予定更新（別日に移動して競合解消）+ 楽観的ロック409検証
  const updateRes = await fetch(`${BASE}/api/events/${created.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({
      title: "日本柔道整復学会（日程変更済）",
      targetDate: "2027-01-25",
      startMinute: 600,
      endMinute: 960,
      location: "幕張メッセ",
      attendanceTypeId: confType.id,
      countsAsAttendance: true,
      countsWorkTime: true,
      countsOnsite: false,
      isFixed: true,
      notes: "日程移動",
      assignees: [{ staffId: stf1.id, roleNote: "発表者", isFixed: true }],
      lockVersion: 1,
    }),
  });
  assert.equal(updateRes.status, 200);
  const updated = await updateRes.json();
  assert.equal(updated.lockVersion, 2);
  assert.equal(updated.conflicts.length, 0);

  // 古いlockVersion=1で再更新 -> 409 Conflict
  const staleRes = await fetch(`${BASE}/api/events/${created.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({
      title: "古い更新",
      targetDate: "2027-01-25",
      startMinute: 600,
      endMinute: 960,
      location: "",
      attendanceTypeId: confType.id,
      countsAsAttendance: true,
      countsWorkTime: true,
      countsOnsite: false,
      isFixed: true,
      notes: "",
      assignees: [{ staffId: stf1.id, roleNote: "", isFixed: true }],
      lockVersion: 1,
    }),
  });
  assert.equal(staleRes.status, 409);
  console.log("✔ [4] 予定編集による競合解消 & 楽観的ロック(409) OK");

  // 5. 予定削除
  const delRes = await fetch(`${BASE}/api/events/${created.id}`, {
    method: "DELETE",
    headers: adminHeaders,
  });
  assert.equal(delRes.status, 200);
  console.log("✔ [5] 特別予定削除 OK");

  console.log("=== Phase 4 全HTTP統合テスト合格 ===");
}

run().catch((err) => {
  console.error("Phase 4 HTTP統合テスト失敗:", err);
  process.exit(1);
});
