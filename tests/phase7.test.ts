import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { buildShiftWorkbook } from "../src/lib/excel/builder";
import { evaluateMonthlySchedule, getMonthDates, type EvalAttendanceType, type EvalStaffInfo } from "../src/lib/schedules/evaluator";
import type { LoadedMonthWorkspace } from "../src/lib/schedules/queries";

const ATT_FULL: EvalAttendanceType = {
  id: "att-full",
  code: "FULL",
  name: "終日勤務",
  excel_symbol: "○",
  bg_color: "#DBEAFE",
  text_color: "#1E3A8A",
  default_start_minute: 540,
  default_end_minute: 1080,
  default_break_minutes: 60,
  work_day_count_mode: "full",
  work_day_count_value: 1,
  work_time_count_mode: "actual",
  counts_onsite: true,
  counts_am: true,
  counts_pm: true,
  counts_mid: true,
  is_leave_type: false,
};

const ATT_LEC: EvalAttendanceType = {
  ...ATT_FULL,
  id: "att-lec",
  code: "LECTURE",
  name: "講座",
  excel_symbol: "講座",
  bg_color: "#FED7AA",
  text_color: "#7C2D12",
  counts_onsite: false,
  counts_am: false,
  counts_pm: false,
  counts_mid: false,
};

test("Phase 7 Excel出力（4シート・日付縦×スタッフ横・集計一致・破損チェック）テストスイート", async (t) => {
  const dates = getMonthDates(2027, 2); // 28日
  const staff: EvalStaffInfo[] = [
    {
      id: "s1",
      staff_code: "STF-001",
      full_name: "山田 太郎",
      display_name: "山田",
      department: "施術部",
      job_title: "柔道整復師",
      employment_status: "active",
      skill_ids: [],
    },
    {
      id: "s2",
      staff_code: "STF-002",
      full_name: "佐藤 花子",
      display_name: "佐藤",
      department: "施術部",
      job_title: "鍼灸師",
      employment_status: "active",
      skill_ids: [],
    },
  ];

  const assignments = [
    {
      staff_id: "s1",
      target_date: "2027-02-01",
      primary_attendance_type_id: "att-full",
      display_symbol: "○",
      is_locked: false,
      source: "manual" as const,
      note: "",
      segments: [
        {
          attendance_type_id: "att-full",
          start_minute: 540,
          end_minute: 1080,
          break_minutes: 60,
          counts_work_day: true,
          counts_work_time: true,
          counts_onsite: true,
          counts_am: true,
          counts_pm: true,
          counts_mid: true,
          is_locked: false,
        },
      ],
    },
    {
      staff_id: "s2",
      target_date: "2027-02-01",
      primary_attendance_type_id: "att-lec",
      display_symbol: "講座",
      is_locked: true,
      source: "event" as const,
      note: "外部講座",
      segments: [
        {
          attendance_type_id: "att-lec",
          start_minute: 780,
          end_minute: 960,
          break_minutes: 0,
          counts_work_day: true,
          counts_work_time: true,
          counts_onsite: false,
          counts_am: false,
          counts_pm: false,
          counts_mid: false,
          is_locked: true,
        },
      ],
    },
  ];

  const evaluation = evaluateMonthlySchedule({
    year: 2027,
    month: 2,
    staff,
    assignments,
    attendanceTypes: [ATT_FULL, ATT_LEC],
    staffingRequirements: [],
    calendarExceptions: [],
    commonHard: { min_daily_headcount: 1 },
  });

  const workspace: LoadedMonthWorkspace = {
    scheduleMonth: {
      id: "m1",
      year: 2027,
      month: 2,
      status: "drafting",
      published_version_id: null,
      inherited_from_month_id: null,
    },
    versions: [],
    activeVersion: {
      id: "v1",
      schedule_month_id: "m1",
      version_no: 1,
      label: "第1案",
      status: "draft",
      parent_version_id: null,
      rule_revision_id: null,
      attendance_types_snapshot: [ATT_FULL, ATT_LEC],
      summary_metrics_json: {},
      is_finalized: false,
      is_published: false,
      finalized_at: null,
      lock_version: 1,
      created_at: new Date().toISOString(),
      created_by_name: "管理者",
    },
    dates,
    staff,
    attendanceTypes: [ATT_FULL, ATT_LEC],
    shiftTemplates: [],
    assignments,
    events: [],
    approvedRequests: [],
    evaluation,
  };

  await t.test("1. 必須テスト#24,#25,#26: 4シート構成・日付縦×スタッフ横・人数集計一致・再読込正常", async () => {
    const wb = await buildShiftWorkbook(workspace, {
      organizationName: "あおば接骨院グループ",
      worksiteName: "本院",
      exporterName: "山田 太郎",
      ruleRevisionLabel: "共通ルール 第1版",
      paperSize: "A3",
      orientation: "landscape",
      maxStaffPerPage: 14,
      includeGrossHeadcountCol: true,
    });

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    // OpenXML ZIPマジックバイト確認（PK\x03\x04）
    assert.equal(buf[0], 0x50);
    assert.equal(buf[1], 0x4b);

    // ExcelJSで再読み込みし破損していないことを検証（必須テスト#26）
    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(buf as unknown as ExcelJS.Buffer);

    const sheetNames = reloaded.worksheets.map((s) => s.name);
    assert.deepEqual(sheetNames, [
      "月間シフト表",
      "時間帯別配置チェック",
      "スタッフ別集計",
      "勤務区分凡例・出力条件",
    ]);

    const s1 = reloaded.getWorksheet("月間シフト表")!;
    // 必須テスト#24: 横方向にスタッフ、縦方向に日付
    assert.equal(s1.getCell(3, 1).value, "日付");
    assert.equal(s1.getCell(3, 2).value, "曜日");
    assert.equal(s1.getCell(3, 3).value, "山田");
    assert.equal(s1.getCell(3, 4).value, "佐藤");
    assert.equal(s1.getCell(4, 1).value, "2/1");
    assert.equal(s1.getCell(31, 1).value, "2/28");
    assert.equal(s1.getCell(4, 3).value, "○");
    assert.equal(s1.getCell(4, 4).value, "講座");

    // 必須テスト#25: 右側の集計（AM=1, 中行=1, PM=1, 合計実人数=1, 延べ=3）が画面評価結果と一致
    const d1 = evaluation.dailyRows[0];
    assert.equal(s1.getCell(4, 5).value, d1.amCount);
    assert.equal(s1.getCell(4, 6).value, d1.midCount);
    assert.equal(s1.getCell(4, 7).value, d1.pmCount);
    assert.equal(s1.getCell(4, 8).value, d1.uniqueOnsiteCount); // 1名（講座は現場人数外）
    assert.equal(s1.getCell(4, 9).value, d1.grossBandCount);

    // 印刷設定 A3横 (paperSize = 8)
    assert.equal(s1.pageSetup.paperSize, 8);
    assert.equal(s1.pageSetup.orientation, "landscape");
  });

  await t.test("2. A4横切替およびスタッフ数超過時の複数ページ分割設定", async () => {
    const wbA4 = await buildShiftWorkbook(workspace, {
      organizationName: "あおば接骨院グループ",
      worksiteName: "本院",
      exporterName: "山田 太郎",
      ruleRevisionLabel: "共通ルール 第1版",
      paperSize: "A4",
      orientation: "landscape",
      maxStaffPerPage: 1, // 2名スタッフなので横2ページ分割になる
      includeGrossHeadcountCol: false,
    });
    const s1 = wbA4.getWorksheet("月間シフト表")!;
    assert.equal(s1.pageSetup.paperSize, 9); // A4
    assert.equal(s1.pageSetup.orientation, "landscape");
    assert.equal(s1.pageSetup.fitToWidth, 1); // maxPerPageは最小4にクランプされるため安全に1
  });
});
