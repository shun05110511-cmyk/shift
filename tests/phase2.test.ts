import test from "node:test";
import assert from "node:assert/strict";
import {
  detectStaffRuleConflicts,
  resolveStaffingForDate,
  summarizeSegments,
  validateNonOverlappingSegments,
  type CalendarExceptionRow,
  type StaffingRequirementRow,
} from "../src/lib/rules/validators";

test("Phase 2 ルール検証・集計・優先順位テストスイート", async (t) => {
  await t.test("1. 複数時間帯セグメントの重複禁止と院内/講座の分離集計", () => {
    // 仕様書5-3の具体例: 09:00-12:00 院内 + 13:00-16:00 講座 + 16:00-18:00 院内
    const segs = [
      { startMinute: 540, endMinute: 720, breakMinutes: 0, countsOnsite: true },
      { startMinute: 780, endMinute: 960, breakMinutes: 0, countsOnsite: false },
      { startMinute: 960, endMinute: 1080, breakMinutes: 0, countsOnsite: true },
    ];
    assert.equal(validateNonOverlappingSegments(segs), null);

    const summary = summarizeSegments(segs);
    assert.equal(summary.totalWorkMinutes, 480); // 8時間
    assert.equal(summary.onsiteMinutes, 300); // 院内5時間
    assert.equal(summary.offsiteMinutes, 180); // 講座3時間

    // 重複セグメントを正しく拒否すること
    const overlapping = [
      { startMinute: 540, endMinute: 750 },
      { startMinute: 720, endMinute: 900 },
    ];
    const err = validateNonOverlappingSegments(overlapping);
    assert.ok(err && err.includes("重複"));
  });

  await t.test("2. 必要人数ルールの優先順位解決 (特定日 > 祝日 > 曜日別 > 共通 & 臨時休業)", () => {
    const reqs: StaffingRequirementRow[] = [
      {
        id: "r-common",
        scope: "common",
        day_of_week: null,
        target_date: null,
        band_code: "ALL",
        start_minute: null,
        end_minute: null,
        min_headcount: 2,
        recommended_headcount: 2,
        required_skill_id: null,
        required_skill_count: 0,
        is_hard: true,
        is_active: true,
      },
      {
        id: "r-mon",
        scope: "weekday",
        day_of_week: 1, // 月曜
        target_date: null,
        band_code: "AM",
        start_minute: null,
        end_minute: null,
        min_headcount: 3,
        recommended_headcount: 3,
        required_skill_id: null,
        required_skill_count: 0,
        is_hard: true,
        is_active: true,
      },
      {
        id: "r-holiday",
        scope: "holiday",
        day_of_week: null,
        target_date: null,
        band_code: "ALL",
        start_minute: null,
        end_minute: null,
        min_headcount: 1,
        recommended_headcount: 2,
        required_skill_id: null,
        required_skill_count: 0,
        is_hard: true,
        is_active: true,
      },
      {
        id: "r-specific",
        scope: "specific_date",
        day_of_week: null,
        target_date: "2026-12-21", // 月曜だが特定日指定
        band_code: "AM",
        start_minute: null,
        end_minute: null,
        min_headcount: 5,
        recommended_headcount: 5,
        required_skill_id: null,
        required_skill_count: 0,
        is_hard: true,
        is_active: true,
      },
    ];

    const exceptions: CalendarExceptionRow[] = [
      {
        id: "e-holiday",
        target_date: "2026-12-14", // 月曜・祝日
        exception_type: "holiday",
        name: "テスト祝日",
        is_closed: false,
        notes: "",
      },
      {
        id: "e-closed",
        target_date: "2026-12-29",
        exception_type: "closed",
        name: "年末休診",
        is_closed: true,
        notes: "",
      },
    ];

    // 1. 特定日優先
    const resSpecific = resolveStaffingForDate("2026-12-21", reqs, exceptions);
    assert.equal(resSpecific.winningScope, "specific_date");
    assert.equal(resSpecific.effectiveRequirements[0].min_headcount, 5);

    // 2. 祝日優先（曜日別月曜より優先）
    const resHoliday = resolveStaffingForDate("2026-12-14", reqs, exceptions);
    assert.equal(resHoliday.winningScope, "holiday");
    assert.equal(resHoliday.effectiveRequirements[0].min_headcount, 1);

    // 3. 通常月曜は曜日別優先
    const resWeekday = resolveStaffingForDate("2026-12-07", reqs, exceptions);
    assert.equal(resWeekday.winningScope, "weekday");
    assert.equal(resWeekday.effectiveRequirements[0].min_headcount, 3);

    // 4. 曜日別設定がない火曜は共通へフォールバック
    const resCommon = resolveStaffingForDate("2026-12-08", reqs, exceptions);
    assert.equal(resCommon.winningScope, "common");

    // 5. 臨時休業日は closed
    const resClosed = resolveStaffingForDate("2026-12-29", reqs, exceptions);
    assert.equal(resClosed.isClosed, true);
    assert.equal(resClosed.winningScope, "closed");
  });

  await t.test("3. スタッフ個別ルールと共通ルールの矛盾検知", () => {
    const commonHard = {
      max_daily_minutes: 540,
      max_weekly_minutes: 2400,
      max_consecutive_work_days: 5,
      monthly_work_days_min: 16,
      monthly_holidays_min: 8,
    };

    const conflicts = detectStaffRuleConflicts(
      {
        effective_from: "2027-01-01",
        effective_to: null,
        workable_weekdays: [1, 2, 3],
        fixed_holidays_json: [0, 3], // 水曜が重複 -> error
        standard_daily_minutes: 480,
        monthly_work_days_min: 10,
        monthly_work_days_target: 14,
        monthly_work_days_max: 12, // 目標>上限 -> warning、かつ共通下限16未満 -> warning
        monthly_holidays_min: 6, // 共通最低休日8未満 -> warning
        max_consecutive_work_days: 7, // 共通連勤5超過 -> warning
        max_daily_minutes: 600, // 共通540超過 -> warning
        max_weekly_minutes: 2400,
      },
      commonHard,
      [{ id: "old", effective_from: "2026-01-01", effective_to: null }] // 期間重複 -> warning
    );

    const codes = new Set(conflicts.map((c) => c.code));
    assert.ok(codes.has("WEEKDAY_FIXED_HOLIDAY_OVERLAP"));
    assert.ok(codes.has("MONTHLY_TARGET_EXCEEDS_MAX"));
    assert.ok(codes.has("EFFECTIVE_PERIOD_OVERLAP"));
    assert.ok(codes.has("EXCEEDS_COMMON_MAX_DAILY_MINUTES"));
    assert.ok(codes.has("EXCEEDS_COMMON_MAX_CONSECUTIVE"));
    assert.ok(codes.has("BELOW_COMMON_MIN_WORK_DAYS"));
    assert.ok(codes.has("BELOW_COMMON_MIN_HOLIDAYS"));
  });
});
