import test from "node:test";
import assert from "node:assert/strict";
import { detectEventConflicts, type StaffRulePeer } from "../src/lib/events/conflicts";

test("Phase 4 特別予定（講座・研修・出勤扱い）競合検知テストスイート", async (t) => {
  const staffById = new Map<string, StaffRulePeer>([
    [
      "s1",
      {
        staff_id: "s1",
        staff_name: "山田 太郎",
        employment_status: "active",
        workable_weekdays: [1, 2, 3, 4, 5, 6],
        fixed_holidays_json: [0],
      },
    ],
    [
      "s3",
      {
        staff_id: "s3",
        staff_name: "鈴木 一郎",
        employment_status: "active",
        workable_weekdays: [1, 2, 4, 5, 6],
        fixed_holidays_json: [0, 3], // 水曜固定休
      },
    ],
  ]);

  await t.test("1. 承認済み有休・同時間帯の別予定重複をエラーとして検知する", () => {
    const conflicts = detectEventConflicts(
      {
        id: "ev-new",
        title: "午後講座",
        target_date: "2027-01-15", // 金曜
        start_minute: 780, // 13:00
        end_minute: 960, // 16:00
        staffIds: ["s1", "s3"],
      },
      {
        otherEvents: [
          {
            id: "ev-other",
            title: "院内会議",
            target_date: "2027-01-15",
            start_minute: 900, // 15:00-16:30 重複
            end_minute: 990,
            staff_id: "s1",
          },
        ],
        requests: [
          {
            id: "req-1",
            staff_id: "s3",
            target_date: "2027-01-15",
            request_type: "paid_leave",
            start_minute: null,
            end_minute: null,
            priority_mode: "hard_mandatory",
            status: "approved",
          },
        ],
        staffById,
      }
    );

    const codes = new Set(conflicts.map((c) => c.code));
    assert.ok(codes.has("EVENT_TIME_OVERLAP"), "別イベント重複が検知されていません");
    assert.ok(codes.has("APPROVED_LEAVE_CONFLICT"), "承認済み有休との競合が検知されていません");
    assert.equal(conflicts.filter((c) => c.severity === "error").length, 2);
  });

  await t.test("2. 午前不可と午後講座など非重複時間帯は誤検知しない", () => {
    const conflicts = detectEventConflicts(
      {
        id: "ev-pm",
        title: "午後講座",
        target_date: "2027-01-15",
        start_minute: 780, // 13:00
        end_minute: 960, // 16:00
        staffIds: ["s1"],
      },
      {
        otherEvents: [
          {
            id: "ev-am",
            title: "朝ミーティング",
            target_date: "2027-01-15",
            start_minute: 540, // 09:00-11:00 非重複
            end_minute: 660,
            staff_id: "s1",
          },
        ],
        requests: [
          {
            id: "req-am-unavail",
            staff_id: "s1",
            target_date: "2027-01-15",
            request_type: "unavailable_am",
            start_minute: null,
            end_minute: null,
            priority_mode: "hard_mandatory",
            status: "approved",
          },
        ],
        staffById,
        amEndMinute: 720,
      }
    );
    assert.equal(conflicts.length, 0);
  });

  await t.test("3. 固定休・申請中希望休・臨時休業日を警告として検知する", () => {
    // 2027-01-13 は水曜（鈴木の固定休）
    const conflicts = detectEventConflicts(
      {
        title: "水曜特別研修",
        target_date: "2027-01-13",
        start_minute: 600,
        end_minute: 900,
        staffIds: ["s3"],
      },
      {
        otherEvents: [],
        requests: [
          {
            id: "req-soft",
            staff_id: "s3",
            target_date: "2027-01-13",
            request_type: "day_off",
            start_minute: null,
            end_minute: null,
            priority_mode: "soft_preferred",
            status: "submitted",
          },
        ],
        staffById,
        closedExceptions: [
          { target_date: "2027-01-13", name: "臨時休診", is_closed: true },
        ],
      }
    );

    const codes = new Set(conflicts.map((c) => c.code));
    assert.ok(codes.has("STAFF_CONTRACT_CONFLICT"));
    assert.ok(codes.has("REQUEST_CONFLICT"));
    assert.ok(codes.has("CLOSED_DAY_NOTICE"));
  });
});
