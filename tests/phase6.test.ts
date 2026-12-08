import test from "node:test";
import assert from "node:assert/strict";
import { solveScheduleLocally } from "../src/lib/solver/local-engine";
import type { SolverPayload } from "../src/lib/solver/types";
import type { EvalAttendanceType } from "../src/lib/schedules/evaluator";

const ATT_TYPES: EvalAttendanceType[] = [
  {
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
  },
  {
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
  },
  {
    id: "att-pm",
    code: "PM",
    name: "PM勤務",
    excel_symbol: "PM",
    bg_color: "#FEF08A",
    text_color: "#713F12",
    default_start_minute: 900,
    default_end_minute: 1080,
    default_break_minutes: 0,
    work_day_count_mode: "half",
    work_day_count_value: 0.5,
    work_time_count_mode: "actual",
    counts_onsite: true,
    counts_am: false,
    counts_pm: true,
    counts_mid: false,
    is_leave_type: false,
  },
  {
    id: "att-off",
    code: "OFF",
    name: "休み",
    excel_symbol: "×",
    bg_color: "#FFFFFF",
    text_color: "#6B7280",
    default_start_minute: null,
    default_end_minute: null,
    default_break_minutes: 0,
    work_day_count_mode: "none",
    work_day_count_value: 0,
    work_time_count_mode: "none",
    counts_onsite: false,
    counts_am: false,
    counts_pm: false,
    counts_mid: false,
    is_leave_type: true,
  },
  {
    id: "att-req-off",
    code: "REQ_OFF",
    name: "希望休",
    excel_symbol: "希休",
    bg_color: "#FBCFE8",
    text_color: "#831843",
    default_start_minute: null,
    default_end_minute: null,
    default_break_minutes: 0,
    work_day_count_mode: "none",
    work_day_count_value: 0,
    work_time_count_mode: "none",
    counts_onsite: false,
    counts_am: false,
    counts_pm: false,
    counts_mid: false,
    is_leave_type: true,
  },
  {
    id: "att-paid",
    code: "PAID_LEAVE",
    name: "有給休暇",
    excel_symbol: "有休",
    bg_color: "#BBF7D0",
    text_color: "#14532D",
    default_start_minute: null,
    default_end_minute: null,
    default_break_minutes: 0,
    work_day_count_mode: "none",
    work_day_count_value: 0,
    work_time_count_mode: "none",
    counts_onsite: false,
    counts_am: false,
    counts_pm: false,
    counts_mid: false,
    is_leave_type: true,
  },
  {
    id: "att-lec",
    code: "LECTURE",
    name: "講座",
    excel_symbol: "講座",
    bg_color: "#FED7AA",
    text_color: "#7C2D12",
    default_start_minute: 780,
    default_end_minute: 960,
    default_break_minutes: 0,
    work_day_count_mode: "full",
    work_day_count_value: 1,
    work_time_count_mode: "actual",
    counts_onsite: false,
    counts_am: false,
    counts_pm: false,
    counts_mid: false,
    is_leave_type: false,
  },
];

function makeBasePayload(): SolverPayload {
  const dates = [
    "2027-02-01", // 月
    "2027-02-02", // 火
    "2027-02-03", // 水
    "2027-02-04", // 木
    "2027-02-05", // 金
  ];
  return {
    year: 2027,
    month: 2,
    dates,
    slot_interval_minutes: 30,
    bands: {
      AM: { start_minute: 540, end_minute: 720 },
      MID: { start_minute: 720, end_minute: 900 },
      PM: { start_minute: 900, end_minute: 1080 },
    },
    attendance_types: ATT_TYPES,
    staff: [
      {
        id: "s1",
        staff_code: "S1",
        full_name: "山田",
        display_name: "山田",
        skill_ids: ["skill-judo"],
        workable_weekdays: [1, 2, 3, 4, 5],
        fixed_holidays: [0, 6],
        workable_time_windows: {},
        standard_daily_minutes: 480,
        monthly_work_days_min: null,
        monthly_work_days_target: 4,
        monthly_work_days_max: 5,
        monthly_holidays_min: 0,
        max_consecutive_work_days: 5,
        max_daily_minutes: 480,
        max_weekly_minutes: 2400,
        allowed_attendance_type_ids: [],
        prev_month_consecutive_days: 0,
        active_dates: dates,
      },
      {
        id: "s2",
        staff_code: "S2",
        full_name: "佐藤",
        display_name: "佐藤",
        skill_ids: ["skill-judo"],
        workable_weekdays: [1, 2, 3, 4, 5],
        fixed_holidays: [0, 6, 3], // 水曜固定休
        workable_time_windows: {},
        standard_daily_minutes: 480,
        monthly_work_days_min: null,
        monthly_work_days_target: 4,
        monthly_work_days_max: 5,
        monthly_holidays_min: 0,
        max_consecutive_work_days: 5,
        max_daily_minutes: 480,
        max_weekly_minutes: 2400,
        allowed_attendance_type_ids: [],
        prev_month_consecutive_days: 0,
        active_dates: dates,
      },
      {
        id: "s3",
        staff_code: "S3",
        full_name: "鈴木",
        display_name: "鈴木",
        skill_ids: ["skill-acu"],
        workable_weekdays: [1, 2, 3, 4, 5],
        fixed_holidays: [0, 6],
        workable_time_windows: {},
        standard_daily_minutes: 480,
        monthly_work_days_min: null,
        monthly_work_days_target: 4,
        monthly_work_days_max: 5,
        monthly_holidays_min: 0,
        max_consecutive_work_days: 5,
        max_daily_minutes: 240, // 1日4時間上限（終日8hは不可、AM3h/PM3hのみ可）
        max_weekly_minutes: 1200,
        allowed_attendance_type_ids: [],
        prev_month_consecutive_days: 0,
        active_dates: dates,
      },
    ],
    staffing_requirements: [
      {
        id: "req-am",
        scope: "common",
        day_of_week: null,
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
      {
        id: "req-slot",
        scope: "time_slot",
        day_of_week: null,
        target_date: null,
        band_code: "CUSTOM",
        start_minute: 900,
        end_minute: 1080,
        min_headcount: 1,
        recommended_headcount: 1,
        required_skill_id: null,
        required_skill_count: 0,
        is_hard: true,
        is_active: true,
      },
    ],
    calendar_exceptions: [],
    common_hard: { max_consecutive_work_days: 5 },
    soft_weights: {
      day_off_request_penalty: 1000,
      work_preference_penalty: 400,
      recommended_headcount_shortage_penalty: 300,
      monthly_days_deviation_penalty: 200,
      weekend_fairness_penalty: 150,
      consecutive_work_penalty: 120,
      band_fairness_penalty: 100,
      workload_concentration_penalty: 80,
    },
    approved_requests: [
      {
        id: "r1",
        staff_id: "s1",
        staff_name: "山田",
        target_date: "2027-02-01",
        request_type: "paid_leave",
        start_minute: null,
        end_minute: null,
        priority_mode: "hard_mandatory",
        status: "approved",
      },
      {
        id: "r2",
        staff_id: "s2",
        staff_name: "佐藤",
        target_date: "2027-02-02",
        request_type: "day_off",
        start_minute: null,
        end_minute: null,
        priority_mode: "soft_preferred",
        status: "approved",
      },
    ],
    events: [
      {
        id: "ev1",
        title: "午後技術講座",
        target_date: "2027-02-04",
        start_minute: 780,
        end_minute: 960,
        attendance_type_id: "att-lec",
        counts_as_attendance: true,
        counts_work_time: true,
        counts_onsite: false,
        is_fixed: true,
        staff_ids: ["s1"],
      },
    ],
    locked_assignments: [],
  };
}

test("Phase 6 シフト自動作成エンジン制約充足テストスイート", async (t) => {
  await t.test("1. 必須テスト#6,#7,#9,#10,#11,#12,#13,#14,#16: 全必須条件＆希望休＆固定講座を正確に反映", () => {
    const payload = makeBasePayload();
    const res = solveScheduleLocally(payload);
    assert.equal(res.status, "feasible");

    const find = (sid: string, d: string) =>
      res.assignments.find((a) => a.staff_id === sid && a.target_date === d)!;

    // #6 確定有休(s1, 02-01)は勤務不可・有休固定
    assert.equal(find("s1", "2027-02-01").display_symbol, "有休");
    assert.equal(find("s1", "2027-02-01").segments.length, 0);

    // #7 希望休(s2, 02-02)は他2名でAM2名を満たせるため反映される
    assert.equal(find("s2", "2027-02-02").segments.length, 0);

    // #11 固定休(s2, 02-03 水曜)は必ず休み
    assert.equal(find("s2", "2027-02-03").segments.length, 0);

    // #12 勤務時間上限(s3は1日240分上限なので終日480分には絶対割り当てられない)
    for (const d of payload.dates) {
      const a = find("s3", d);
      const mins = a.segments.reduce(
        (acc, s) => acc + (s.end_minute - s.start_minute - s.break_minutes),
        0
      );
      assert.ok(mins <= 240, `s3の${d}勤務時間(${mins}分)が上限240分を超過`);
    }

    // #13, #14 講座(s1, 02-04)が反映され、講座セグメントは counts_onsite=false
    const lecAssign = find("s1", "2027-02-04");
    const lecSeg = lecAssign.segments.find((s) => s.event_id === "ev1");
    assert.ok(lecSeg, "固定講座が反映されていません");
    assert.equal(lecSeg.counts_onsite, false);
  });

  await t.test("2. 必須テスト#8: 希望休を反映できない場合は unfulfilledRequests に警告表示する", () => {
    const payload = makeBasePayload();
    // 02-03(水曜)はs2が固定休。さらにs1が通常希望休を出すとAM2名確保のためs1は出勤必須
    payload.approved_requests.push({
      id: "r-unfulfillable",
      staff_id: "s1",
      staff_name: "山田",
      target_date: "2027-02-03",
      request_type: "day_off",
      start_minute: null,
      end_minute: null,
      priority_mode: "soft_preferred",
      status: "approved",
    });

    const res = solveScheduleLocally(payload);
    assert.equal(res.status, "feasible");
    assert.ok(
      res.unfulfilledRequests.some(
        (u) => u.staffId === "s1" && u.date === "2027-02-03"
      ),
      "反映できなかった希望休が unfulfilledRequests に含まれていません"
    );
  });

  await t.test("3. 必須テスト#18: 条件が矛盾する場合は無断緩和せず infeasible と具体的不足原因を返す", () => {
    const payload = makeBasePayload();
    // 02-03(水曜)はs2固定休・残り2名しかいないのにAM必要人数を3名に設定
    payload.staffing_requirements.push({
      id: "req-impossible",
      scope: "specific_date",
      day_of_week: null,
      target_date: "2027-02-03",
      band_code: "AM",
      start_minute: null,
      end_minute: null,
      min_headcount: 3,
      recommended_headcount: 3,
      required_skill_id: null,
      required_skill_count: 0,
      is_hard: true,
      is_active: true,
    });

    const res = solveScheduleLocally(payload);
    assert.equal(res.status, "infeasible");
    assert.equal(res.assignments.length, 0);
    assert.ok(
      res.infeasibleDiagnostics.some(
        (d) => d.date === "2027-02-03" && d.shortageCount === 1
      ),
      "不足1名の診断メッセージが出力されていません"
    );
  });

  await t.test("4. 必須テスト#20: 固定セルを維持したまま残りを部分再計算できる", () => {
    const payload = makeBasePayload();
    // s3 の 2027-02-05 を PM勤務で手動固定
    payload.locked_assignments = [
      {
        staff_id: "s3",
        target_date: "2027-02-05",
        primary_attendance_type_id: "att-pm",
        display_symbol: "PM",
        is_locked: true,
        source: "manual",
        note: "手動固定セル",
        segments: [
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
            is_locked: true,
          },
        ],
      },
    ];

    const res = solveScheduleLocally(payload);
    assert.equal(res.status, "feasible");
    const kept = res.assignments.find(
      (a) => a.staff_id === "s3" && a.target_date === "2027-02-05"
    )!;
    assert.equal(kept.is_locked, true);
    assert.equal(kept.display_symbol, "PM");
    assert.equal(kept.note, "手動固定セル");
  });
});
