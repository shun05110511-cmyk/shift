/**
 * Phase 7 HTTP統合テスト（ExcelプレビューAPI・プロファイル保存・.xlsxバイナリダウンロード・ExcelJS再読込検証・出力履歴）
 * 必須動作テスト #24, #25, #26 を実サーバー経由で検証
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
  return { status: res.status, cookie: extractCookie(res) };
}

async function run() {
  console.log(`=== Phase 7 HTTP統合テスト開始 (${BASE}) ===`);
  const admin = await login("admin@example.local", "Admin1234!");
  const staff1 = await login("staff1@example.local", "Staff1234!");
  assert.equal(admin.status, 200);
  const adminHeaders = { Cookie: admin.cookie, "Content-Type": "application/json" };
  const staff1Headers = { Cookie: staff1.cookie, "Content-Type": "application/json" };

  // 1. スタッフ権限はExcel出力不可 (403)
  const denied = await fetch(`${BASE}/api/schedules/export?year=2027&month=2`, {
    headers: staff1Headers,
  });
  assert.equal(denied.status, 403);
  console.log("✔ [1] スタッフ権限からのExcel出力API遮断 (403) OK");

  // 2. プレビューデータ取得 & プロファイル追加
  const prevRes = await fetch(`${BASE}/api/schedules/export?year=2027&month=2`, {
    headers: adminHeaders,
  });
  assert.equal(prevRes.status, 200);
  const prevData = await prevRes.json();
  const ws = prevData.workspace;
  assert.ok(ws.staff.length >= 6);

  const profRes = await fetch(`${BASE}/api/schedules/export/profiles`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      name: "テストA4横プロファイル",
      paperSize: "A4",
      orientation: "landscape",
      maxStaffPerPage: 8,
      includeGrossHeadcountCol: true,
      isDefault: false,
    }),
  });
  assert.equal(profRes.status, 201);
  console.log("✔ [2] Excel出力前プレビュー取得 & カスタムプロファイル保存 OK");

  // 3. .xlsx ダウンロード → ExcelJSで再読み込みして必須テスト #24, #25, #26 を検証
  const dlRes = await fetch(`${BASE}/api/schedules/export/download`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({
      year: 2027,
      month: 2,
      versionId: ws.activeVersion.id,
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

  const arrayBuf = await dlRes.arrayBuffer();
  const buf = Buffer.from(arrayBuf);
  assert.equal(buf[0], 0x50); // 'P'
  assert.equal(buf[1], 0x4b); // 'K'

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  assert.deepEqual(
    wb.worksheets.map((s) => s.name),
    [
      "月間シフト表",
      "時間帯別配置チェック",
      "スタッフ別集計",
      "勤務区分凡例・出力条件",
    ]
  );

  const s1 = wb.getWorksheet("月間シフト表");
  assert.equal(s1.getCell(3, 1).value, "日付");
  assert.equal(s1.getCell(3, 2).value, "曜日");
  assert.equal(s1.getCell(3, 3).value, ws.staff[0].display_name);
  assert.equal(s1.getCell(4, 1).value, "2/1");

  // 画面集計値との一致確認（2/1 のAM/中行/PM/合計実人数）
  const d1 = ws.evaluation.dailyRows[0];
  const rightStartCol = 3 + ws.staff.length;
  assert.equal(s1.getCell(4, rightStartCol).value, d1.amCount);
  assert.equal(s1.getCell(4, rightStartCol + 1).value, d1.midCount);
  assert.equal(s1.getCell(4, rightStartCol + 2).value, d1.pmCount);
  assert.equal(s1.getCell(4, rightStartCol + 3).value, d1.uniqueOnsiteCount);
  console.log("✔ [3] 必須テスト#24,#25,#26: .xlsx正常生成・4シート・日付縦×スタッフ横・集計完全一致 OK");

  // 4. 出力履歴（export_history）記録確認
  const afterData = await (
    await fetch(`${BASE}/api/schedules/export?year=2027&month=2`, {
      headers: adminHeaders,
    })
  ).json();
  assert.ok(afterData.history.length >= 1);
  console.log("✔ [4] Excel出力履歴（export_history）保存確認 OK");

  console.log("=== Phase 7 全HTTP統合テスト合格 ===");
}

run().catch((err) => {
  console.error("Phase 7 HTTP統合テスト失敗:", err);
  process.exit(1);
});
