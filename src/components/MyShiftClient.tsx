"use client";

import React, { useState } from "react";
import { CalendarDays, Clock } from "lucide-react";
import { formatMinute } from "@/lib/rules/validators";

export interface PublishedMonthItem {
  month_id: string;
  year: number;
  month: number;
  version_id: string;
  version_no: number;
  label: string;
  finalized_at: string | null;
}

export interface MyShiftAssignmentRow {
  id: string;
  target_date: string;
  display_symbol: string;
  note: string;
  primary_type_name: string | null;
  bg_color: string | null;
  text_color: string | null;
  is_leave_type: boolean | null;
  segments: {
    typeName: string;
    symbol: string;
    startMinute: number;
    endMinute: number;
    breakMinutes: number;
    countsOnsite: boolean;
  }[];
}

interface Props {
  staffLinked: boolean;
  initialMonths: PublishedMonthItem[];
  initialActive: PublishedMonthItem | null;
  initialAssignments: MyShiftAssignmentRow[];
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

export function MyShiftClient({
  staffLinked,
  initialMonths,
  initialActive,
  initialAssignments,
}: Props) {
  const [months] = useState(initialMonths);
  const [active, setActive] = useState(initialActive);
  const [assignments, setAssignments] = useState(initialAssignments);

  if (!staffLinked) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm text-amber-900">
        このアカウントはスタッフ情報に紐付けられていません。
      </div>
    );
  }

  if (!active) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-sm text-slate-600 max-w-xl mx-auto">
        現在公開されているシフトはありません。管理者がシフトを確定・公開するとこちらに表示されます。
      </div>
    );
  }

  async function switchMonth(year: number, month: number) {
    const res = await fetch(`/api/my-shift?year=${year}&month=${month}`);
    if (res.ok) {
      const data = await res.json();
      setActive(data.activeVersion);
      setAssignments(data.assignments || []);
    }
  }

  const totalWorkMinutes = assignments.reduce(
    (sum, a) =>
      sum +
      a.segments.reduce(
        (s, seg) => s + Math.max(0, seg.endMinute - seg.startMinute - seg.breakMinutes),
        0
      ),
    0
  );
  const workDayCount = assignments.filter(
    (a) => !a.is_leave_type && (a.segments.length > 0 || a.display_symbol)
  ).length;

  return (
    <div className="space-y-4 max-w-2xl mx-auto">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-indigo-600" />
            <select
              value={`${active.year}-${active.month}`}
              onChange={(e) => {
                const [y, m] = e.target.value.split("-").map(Number);
                switchMonth(y, m);
              }}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
            >
              {months.map((m) => (
                <option key={m.version_id} value={`${m.year}-${m.month}`}>
                  {m.year}年{m.month}月（v{m.version_no}: {m.label}）
                </option>
              ))}
            </select>
          </div>
          <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
            公開済み確定シフト
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-slate-500">出勤予定日数</div>
            <div className="text-lg font-bold text-slate-900 mt-0.5">{workDayCount} 日</div>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-slate-500">月間予定勤務時間</div>
            <div className="text-lg font-bold text-indigo-700 mt-0.5">
              {(totalWorkMinutes / 60).toFixed(1)} 時間
            </div>
          </div>
        </div>
      </div>

      {/* 日別シフト一覧（スマホで読みやすいカード形式） */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm divide-y divide-slate-100">
        {assignments.map((a) => {
          const [y, m, d] = a.target_date.split("-").map(Number);
          const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
          return (
            <div key={a.id} className="p-3.5 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-14 shrink-0 text-center rounded-xl bg-slate-50 border border-slate-200 py-1.5">
                  <div className="text-sm font-bold font-mono text-slate-900">
                    {m}/{d}
                  </div>
                  <div
                    className={`text-[11px] font-bold ${
                      dow === 0
                        ? "text-rose-600"
                        : dow === 6
                          ? "text-sky-600"
                          : "text-slate-500"
                    }`}
                  >
                    {WEEKDAYS[dow]}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="rounded border border-slate-300 px-2.5 py-0.5 text-xs font-bold"
                      style={{
                        backgroundColor: a.bg_color || "#F8FAFC",
                        color: a.text_color || "#0F172A",
                      }}
                    >
                      {a.display_symbol || a.primary_type_name}
                    </span>
                    {a.primary_type_name && (
                      <span className="text-xs font-semibold text-slate-800">
                        {a.primary_type_name}
                      </span>
                    )}
                  </div>
                  {a.segments.length > 0 && (
                    <div className="space-y-0.5">
                      {a.segments.map((seg, i) => (
                        <div
                          key={i}
                          className="text-xs text-slate-600 flex items-center gap-1.5 font-mono"
                        >
                          <Clock className="h-3 w-3 text-slate-400" />
                          <span>
                            {formatMinute(seg.startMinute)}〜{formatMinute(seg.endMinute)}
                          </span>
                          <span className="font-sans text-slate-700">{seg.typeName}</span>
                          {!seg.countsOnsite && (
                            <span className="font-sans rounded bg-orange-100 px-1.5 py-0.5 text-[10px] text-orange-800">
                              院外
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {a.note && <div className="text-xs text-slate-500">{a.note}</div>}
                </div>
              </div>
            </div>
          );
        })}
        {assignments.length === 0 && (
          <div className="p-6 text-center text-sm text-slate-500">
            この月のあなたのシフト割当データはまだ登録されていません。
          </div>
        )}
      </div>
    </div>
  );
}
