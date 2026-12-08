import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateMonthlySchedule,
  getMonthDates,
  type EvalAttendanceType,
  type EvalStaffInfo,
} from "../src/lib/schedules/evaluator";

const ATT_AM: EvalAttendanceType = {
  id: "att-am",
  code: "AM",
  name: "AM勤務",
  excel_symbol: "AM",
  bg_color: "#BAE6FD",
  text_color: "#0C4A6E",
  default_start_minute: 540,
  default_end_minute: 720,
  default_break_minutes: 0,
  work_day_count_mode: "half",
  work_day_count_value: 0.5,
  work_time_count_mode: "actual",
  counts_onsite: true,
  counts_am: true,
  counts_pm: false,
  counts_mid: false,
  is_leave_type: false,
};

const ATT_PM: EvalAttendanceType = {
  ...ATT_AM,
  id: "att-pm",
  code: "PM",
  name: "PM勤務",
  excel_symbol: "PM",
  default_start_minute: 900,
  default_end_minute: 1080,
  counts_am: false,
  counts_pm: true,
};

const ATT_LECTURE: EvalAttendanceType = {
  ...ATT_AM,
  id: "att-lec",
  code: "LECTURE",
  name: "講座",
  excel_symbol: "講座",
  default_start_minute: 780,
  default_end_minute: 960,
  work_day_count_mode: "full",
  work_day_count_value: 1,
  counts_onsite: false,
  counts_am: false,
  counts_pm: false,
};

const STAFF: EvalStaffInfo[] = [
  {
    id: "s1",
    staff_code: "STF-001",
    full_name: "山田 太郎",
    display_name: "山田",
    department: "施術部",
    job_title: "柔道整復師",
    employment_status: "active",
    skill_ids: ["skill-judo"],
  },
  {
    id: "s2",
    staff_code: "STF-002",
    full_name: "鈴木 一郎",
    display_name: "鈴木",
    department: "施術部",
    job_title: "鍼灸師",
    employment_status: "active",
    skill_ids: ["skill-acu"],
  },
];

test("Phase 5 月間シフト評価・人数集計・資格・二重割当テストスイート", async (t) => {
  await t.test("1. 必須テスト#23: 28日・29日（閏年）・30日・31日の月日数を正確に生成する", () => {
    assert.equal(getMonthDates(2027, 2).length, 28);
    assert.equal(getMonthDates(2028, 2).length, 29);
    assert.equal(getMonthDates(2026, 9).length, 30);
    assert.equal(getMonthDates(2027, 1).length, 31);
  });

  await t.test("2. 必須テスト#14 & #17: AM+PM同一スタッフの実人数二重計算防止 & 講座の現場人数除外", () => {
    // 2027-01-04（月曜）: 山田がAM+PM両方勤務（実人数1名）、鈴木が講座のみ（現場人数0名）
    const res = evaluateMonthlySchedule({
      year: 2027,
      month: 1,
      staff: STAFF,
      attendanceTypes: [ATT_AM, ATT_PM, ATT_LECTURE],
      staffingRequirements: [
        {
          id: "req-1",
          scope: "weekday",
          day_of_week: 1,
          target_date: null,
          band_code: "AM",
          start_minute: null,
          end_minute: null,
          min_headcount: 2,
          recommended_headcount: 2,
          required_skill_id: "skill-judo",
          required_skill_name: "柔道整復師",
          required_skill_count: 1,
          is_hard: true,
          is_active: true,
        },
      ],
      calendarExceptions: [],
      commonHard: { max_consecutive_work_days: 5 },
      assignments: [
        {
          staff_id: "s1",
          target_date: "2027-01-04",
          primary_attendance_type_id: "att-am",
          display_symbol: "AM/PM",
          is_locked: false,
          source: "manual",
          note: "",
          segments: [
            {
              attendance_type_id: "att-am",
              start_minute: 540,
              end_minute: 720,
              break_minutes: 0,
              counts_work_day: true,
              counts_work_time: true,
              counts_onsite: true,
              counts_am: true,
              counts_pm: false,
              counts_mid: false,
              is_locked: false,
            },
            {
              attendance_type_id: "att-pm",
              start_minute: 900,
              end_minute: 1080,
              break_minutes: 0,
              counts_work_day: true,
              counts_work_time: true,
              counts_onsite: true,
              counts_am: false,
              counts_pm: true,
              counts_mid: false,
              is_locked: false,
            },
          ],
        },
        {
          staff_id: "s2",
          target_date: "2027-01-04",
          primary_attendance_type_id: "att-lec",
          display_symbol: "講座",
          is_locked: true,
          source: "event",
          note: "講座",
          segments: [
            {
              attendance_type_id: "att-lec",
              start_minute: 540,
              end_minute: 720,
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
      ],
    });

    const d4 = res.dailyRows.find((d) => d.date === "2027-01-04")!;
    assert.equal(d4.amCount, 1);
    assert.equal(d4.pmCount, 1);
    assert.equal(d4.uniqueOnsiteCount, 1, "AM+PM兼務でも実人数は1名でなければならない");
    assert.equal(d4.grossBandCount, 2, "延べ人数はAM1+PM1=2");

    // 鈴木の講座は勤務時間・講座回数には算入されるが、院内時間には含まれない
    const suzuki = res.staffSummaries.find((s) => s.staffId === "s2")!;
    assert.equal(suzuki.lectureCount, 1);
    assert.equal(suzuki.onsiteMinutes, 0);
    assert.equal(suzuki.offsiteMinutes, 180);
  });

  await t.test("3. 必須テスト#15 & #16: 同時間帯二重割当検知と必要資格者数不足検知", () => {
    const res = evaluateMonthlySchedule({
      year: 2027,
      month: 1,
      staff: STAFF,
      attendanceTypes: [ATT_AM, ATT_PM],
      staffingRequirements: [
        {
          id: "req-skill",
          scope: "specific_date",
          day_of_week: null,
          target_date: "2027-01-05",
          band_code: "AM",
          start_minute: null,
          end_minute: null,
          min_headcount: 1,
          recommended_headcount: 1,
          required_skill_id: "skill-judo",
          required_skill_name: "柔道整復師",
          required_skill_count: 1,
          is_hard: true,
          is_active: true,
        },
      ],
      calendarExceptions: [],
      commonHard: null,
      assignments: [
        {
          // s2（鍼灸師のみ、柔道整復師なし）を配置し、かつ同時間帯二重セグメントを入れる
          staff_id: "s2",
          target_date: "2027-01-05",
          primary_attendance_type_id: "att-am",
          display_symbol: "AM",
          is_locked: false,
          source: "manual",
          note: "",
          segments: [
            {
              attendance_type_id: "att-am",
              start_minute: 540,
              end_minute: 720,
              break_minutes: 0,
              counts_work_day: true,
              counts_work_time: true,
              counts_onsite: true,
              counts_am: true,
              counts_pm: false,
              counts_mid: false,
              is_locked: false,
            },
            {
              attendance_type_id: "att-pm",
              start_minute: 660, // 11:00 重複!
              end_minute: 900,
              break_minutes: 0,
              counts_work_day: true,
              counts_work_time: true,
              counts_onsite: true,
              counts_am: false,
              counts_pm: true,
              counts_mid: false,
              is_locked: false,
            },
          ],
        },
      ],
    });

    const codes = new Set(res.violations.map((v) => v.code));
    assert.ok(codes.has("SEGMENT_TIME_OVERLAP"), "同時間帯二重割当が検知されていません");
    assert.ok(codes.has("SKILL_SHORTAGE"), "必要資格者数不足が検知されていません");
  });
});
