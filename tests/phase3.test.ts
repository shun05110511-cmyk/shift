import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyRequestForScheduling,
  computeDailyConcentration,
  detectRequestConditionConflicts,
} from "../src/lib/requests/constants";

test("Phase 3 希望申請・承認・強制力・矛盾検知テストスイート", async (t) => {
  await t.test("1. 未承認希望を絶対に確定休暇として扱わない（必須テスト#5）", () => {
    for (const st of ["draft", "submitted", "returned", "rejected"] as const) {
      assert.equal(
        classifyRequestForScheduling({
          status: st,
          requestType: "paid_leave",
          priorityMode: "hard_mandatory",
        }),
        "ignored_unapproved",
        `ステータス ${st} は未承認として無視される必要があります`
      );
    }

    // 承認済み有休は常に必須
    assert.equal(
      classifyRequestForScheduling({
        status: "approved",
        requestType: "paid_leave",
        priorityMode: "soft_preferred",
      }),
      "hard_mandatory"
    );

    // 承認済み通常希望休は既定では soft_preferred、管理者設定ON時のみ hard_mandatory
    assert.equal(
      classifyRequestForScheduling({
        status: "approved",
        requestType: "day_off",
        priorityMode: "soft_preferred",
        treatRegularDayOffAsHard: false,
      }),
      "soft_preferred"
    );
    assert.equal(
      classifyRequestForScheduling({
        status: "approved",
        requestType: "day_off",
        priorityMode: "soft_preferred",
        treatRegularDayOffAsHard: true,
      }),
      "hard_mandatory"
    );
  });

  await t.test("2. 希望とスタッフ個別勤務条件の矛盾自動検出", () => {
    // 2027-01-06 は水曜(dow=3)
    const conflicts1 = detectRequestConditionConflicts({
      targetDate: "2027-01-06",
      requestType: "prefer_work",
      employmentStatus: "active",
      workableWeekdays: [1, 2, 4, 5],
      fixedHolidays: [0, 3],
    });
    assert.ok(conflicts1.some((c) => c.includes("固定休日")));

    // 2027-01-08 は金曜(dow=5)、AMのみ可能にPM希望
    const conflicts2 = detectRequestConditionConflicts({
      targetDate: "2027-01-08",
      requestType: "prefer_pm",
      employmentStatus: "active",
      workableWeekdays: [1, 2, 3, 4, 5],
      fixedHolidays: [0, 6],
      workableTimeWindows: { "5": { mode: "am_only" } },
    });
    assert.ok(conflicts2.some((c) => c.includes("AMのみ")));
  });

  await t.test("3. 日付別の希望休集中日集計（下書き・却下は除外）", () => {
    const daily = computeDailyConcentration(
      [
        { target_date: "2027-01-12", request_type: "day_off", status: "submitted", staff_name: "鈴木" },
        { target_date: "2027-01-12", request_type: "paid_leave", status: "approved", staff_name: "高橋" },
        { target_date: "2027-01-12", request_type: "day_off", status: "draft", staff_name: "田中" },
        { target_date: "2027-01-12", request_type: "day_off", status: "rejected", staff_name: "伊藤" },
        { target_date: "2027-01-13", request_type: "day_off", status: "submitted", staff_name: "鈴木" },
      ],
      6
    );
    const d12 = daily.find((d) => d.date === "2027-01-12");
    const d13 = daily.find((d) => d.date === "2027-01-13");
    assert.ok(d12 && d13);
    assert.equal(d12.offCount, 2);
    assert.equal(d12.isConcentrated, true);
    assert.equal(d13.offCount, 1);
    assert.equal(d13.isConcentrated, false);
  });
});
