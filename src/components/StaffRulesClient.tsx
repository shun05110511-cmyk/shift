"use client";

import React, { useState } from "react";
import { AlertTriangle, Edit3, Plus, Save, Trash2, X } from "lucide-react";
import type {
  CommonHardConstraints,
  RuleConflictWarning,
} from "@/lib/rules/validators";

export interface StaffBasicItem {
  id: string;
  staff_code: string;
  full_name: string;
  display_name: string;
  department: string;
  job_title: string;
  employment_status: string;
}

export interface StaffContractRuleItem {
  id: string;
  staff_id: string;
  effective_from: string;
  effective_to: string | null;
  workable_weekdays: number[];
  workable_time_windows_json: Record<
    string,
    { mode: "all" | "am_only" | "pm_only" | "custom"; start_minute?: number; end_minute?: number }
  >;
  fixed_holidays_json: number[];
  standard_daily_minutes: number;
  monthly_work_days_min: number | null;
  monthly_work_days_target: number | null;
  monthly_work_days_max: number | null;
  monthly_holidays_min: number | null;
  max_consecutive_work_days: number | null;
  max_daily_minutes: number | null;
  max_weekly_minutes: number | null;
  allowed_attendance_type_ids: string[];
  notes: string;
  lock_version: number;
  conflicts: RuleConflictWarning[];
}

export interface AttendanceSimple {
  id: string;
  code: string;
  name: string;
  excel_symbol: string;
}

interface Props {
  staff: StaffBasicItem[];
  initialRules: StaffContractRuleItem[];
  attendanceTypes: AttendanceSimple[];
  commonHard: CommonHardConstraints | null;
  initialSelectedStaffId?: string;
  canWrite: boolean;
}

const WEEKDAYS = [
  { idx: 0, label: "日" },
  { idx: 1, label: "月" },
  { idx: 2, label: "火" },
  { idx: 3, label: "水" },
  { idx: 4, label: "木" },
  { idx: 5, label: "金" },
  { idx: 6, label: "土" },
];

const MODE_LABEL: Record<string, string> = {
  all: "終日可",
  am_only: "AMのみ",
  pm_only: "PMのみ",
};

export function StaffRulesClient({
  staff,
  initialRules,
  attendanceTypes,
  commonHard,
  initialSelectedStaffId,
  canWrite,
}: Props) {
  const [selectedStaffId, setSelectedStaffId] = useState(
    initialSelectedStaffId && staff.some((s) => s.id === initialSelectedStaffId)
      ? initialSelectedStaffId
      : (staff[0]?.id ?? "")
  );
  const [rules, setRules] = useState<StaffContractRuleItem[]>(initialRules);
  const [editingRuleId, setEditingRuleId] = useState<string | "new" | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    effectiveFrom: "2027-01-01",
    effectiveTo: "",
    workableWeekdays: [1, 2, 3, 4, 5, 6] as number[],
    fixedHolidays: [0] as number[],
    workableTimeWindows: {} as Record<string, { mode: "all" | "am_only" | "pm_only" }>,
    standardDailyMinutes: 480,
    monthlyWorkDaysMin: "",
    monthlyWorkDaysTarget: "20",
    monthlyWorkDaysMax: "22",
    monthlyHolidaysMin: "8",
    maxConsecutiveWorkDays: "5",
    maxDailyMinutes: "540",
    maxWeeklyMinutes: "2400",
    allowedAttendanceTypeIds: [] as string[],
    notes: "",
    lockVersion: 1,
  });

  const selectedStaff = staff.find((s) => s.id === selectedStaffId);
  const staffRules = rules.filter((r) => r.staff_id === selectedStaffId);

  async function reload() {
    const res = await fetch("/api/settings/staff-rules");
    if (res.ok) {
      const data = await res.json();
      setRules(data.rules || []);
    }
  }

  function openNew() {
    setMsg(null);
    setForm({
      effectiveFrom: "2027-01-01",
      effectiveTo: "",
      workableWeekdays: [1, 2, 3, 4, 5],
      fixedHolidays: [0, 6],
      workableTimeWindows: {},
      standardDailyMinutes: 480,
      monthlyWorkDaysMin: "",
      monthlyWorkDaysTarget: "18",
      monthlyWorkDaysMax: "20",
      monthlyHolidaysMin: "8",
      maxConsecutiveWorkDays: "5",
      maxDailyMinutes: String(commonHard?.max_daily_minutes ?? 540),
      maxWeeklyMinutes: String(commonHard?.max_weekly_minutes ?? 2400),
      allowedAttendanceTypeIds: [],
      notes: "",
      lockVersion: 1,
    });
    setEditingRuleId("new");
  }

  function openEdit(r: StaffContractRuleItem) {
    setMsg(null);
    const tw: Record<string, { mode: "all" | "am_only" | "pm_only" }> = {};
    for (const [k, v] of Object.entries(r.workable_time_windows_json || {})) {
      if (v.mode === "am_only" || v.mode === "pm_only") {
        tw[k] = { mode: v.mode };
      }
    }
    setForm({
      effectiveFrom: r.effective_from,
      effectiveTo: r.effective_to || "",
      workableWeekdays: Array.isArray(r.workable_weekdays) ? r.workable_weekdays : [],
      fixedHolidays: Array.isArray(r.fixed_holidays_json) ? r.fixed_holidays_json : [],
      workableTimeWindows: tw,
      standardDailyMinutes: r.standard_daily_minutes,
      monthlyWorkDaysMin:
        r.monthly_work_days_min !== null ? String(r.monthly_work_days_min) : "",
      monthlyWorkDaysTarget:
        r.monthly_work_days_target !== null ? String(r.monthly_work_days_target) : "",
      monthlyWorkDaysMax:
        r.monthly_work_days_max !== null ? String(r.monthly_work_days_max) : "",
      monthlyHolidaysMin:
        r.monthly_holidays_min !== null ? String(r.monthly_holidays_min) : "",
      maxConsecutiveWorkDays:
        r.max_consecutive_work_days !== null ? String(r.max_consecutive_work_days) : "",
      maxDailyMinutes:
        r.max_daily_minutes !== null ? String(r.max_daily_minutes) : "",
      maxWeeklyMinutes:
        r.max_weekly_minutes !== null ? String(r.max_weekly_minutes) : "",
      allowedAttendanceTypeIds: Array.isArray(r.allowed_attendance_type_ids)
        ? r.allowed_attendance_type_ids
        : [],
      notes: r.notes || "",
      lockVersion: r.lock_version,
    });
    setEditingRuleId(r.id);
  }

  function toNumOrNull(v: string): number | null {
    if (!v.trim()) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSaving(true);
    try {
      const payload = {
        staffId: selectedStaffId,
        effectiveFrom: form.effectiveFrom,
        effectiveTo: form.effectiveTo || null,
        workableWeekdays: form.workableWeekdays,
        fixedHolidays: form.fixedHolidays,
        workableTimeWindows: form.workableTimeWindows,
        standardDailyMinutes: Number(form.standardDailyMinutes),
        monthlyWorkDaysMin: toNumOrNull(form.monthlyWorkDaysMin),
        monthlyWorkDaysTarget: toNumOrNull(form.monthlyWorkDaysTarget),
        monthlyWorkDaysMax: toNumOrNull(form.monthlyWorkDaysMax),
        monthlyHolidaysMin: toNumOrNull(form.monthlyHolidaysMin),
        maxConsecutiveWorkDays: toNumOrNull(form.maxConsecutiveWorkDays),
        maxDailyMinutes: toNumOrNull(form.maxDailyMinutes),
        maxWeeklyMinutes: toNumOrNull(form.maxWeeklyMinutes),
        allowedAttendanceTypeIds: form.allowedAttendanceTypeIds,
        notes: form.notes,
        lockVersion: form.lockVersion,
      };

      const url =
        editingRuleId === "new"
          ? "/api/settings/staff-rules"
          : `/api/settings/staff-rules/${editingRuleId}`;
      const method = editingRuleId === "new" ? "POST" : "PATCH";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "保存に失敗しました。" });
        return;
      }
      setEditingRuleId(null);
      const warnCount = (data.conflicts || []).length;
      setMsg({
        type: "ok",
        text:
          warnCount > 0
            ? `個別条件を保存しました（共通ルール等との注意・矛盾警告が ${warnCount} 件あります）。`
            : "個別条件を保存しました。",
      });
      await reload();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/settings/staff-rules/${id}`, { method: "DELETE" });
    if (res.ok) {
      setMsg({ type: "ok", text: "個別条件を削除しました。" });
      await reload();
    }
  }

  return (
    <div className="space-y-5">
      {msg && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            msg.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* スタッフ一覧サイドパネル */}
        <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 font-bold text-xs text-slate-700 bg-slate-50">
            対象スタッフを選択
          </div>
          <ul className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {staff.map((st) => {
              const stRules = rules.filter((r) => r.staff_id === st.id);
              const warnCnt = stRules.reduce((acc, r) => acc + r.conflicts.length, 0);
              const active = st.id === selectedStaffId;
              return (
                <li key={st.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedStaffId(st.id)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      active ? "bg-indigo-50 border-l-4 border-indigo-600" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-slate-900">
                        {st.full_name}
                      </span>
                      {warnCnt > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          <AlertTriangle className="h-3 w-3" />
                          警告 {warnCnt}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {st.staff_code} / {st.job_title}（条件 {stRules.length}件）
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* 選択スタッフの個別条件一覧 */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {selectedStaff
                  ? `${selectedStaff.full_name}（${selectedStaff.staff_code}）の個別勤務条件`
                  : "スタッフを選択してください"}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                適用開始日・終了日を指定して翌月から新条件へ切り替えられます（過去のシフトには影響しません）。
              </p>
            </div>
            {canWrite && selectedStaff && (
              <button
                type="button"
                onClick={openNew}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 shrink-0 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                適用期間付き条件を追加
              </button>
            )}
          </div>

          {staffRules.map((r) => (
            <div
              key={r.id}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="font-mono text-xs font-bold text-indigo-700">
                  適用期間: {r.effective_from} 〜 {r.effective_to ?? "終了日なし（継続）"}
                </div>
                {canWrite && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEdit(r)}
                      className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs text-indigo-700 cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      編集
                    </button>
                    {staffRules.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDelete(r.id)}
                        className="inline-flex items-center gap-1 rounded border border-rose-200 px-2 py-1 text-xs text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        削除
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* 共通ルールとの矛盾・警告表示 */}
              {r.conflicts.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1">
                  <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    共通ルール・期間との矛盾／注意警告
                  </div>
                  {r.conflicts.map((c, idx) => (
                    <div key={idx} className="text-xs text-amber-900">
                      ・{c.message}
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500">勤務可能曜日:</span>{" "}
                  <strong className="text-slate-900">
                    {r.workable_weekdays.map((d) => WEEKDAYS[d]?.label).join("・") || "なし"}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">固定休日:</span>{" "}
                  <strong className="text-rose-700">
                    {r.fixed_holidays_json.map((d) => WEEKDAYS[d]?.label).join("・") || "なし"}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">月間勤務日数（下限/目標/上限）:</span>{" "}
                  <strong className="text-slate-900">
                    {r.monthly_work_days_min ?? "—"} / {r.monthly_work_days_target ?? "—"} /{" "}
                    {r.monthly_work_days_max ?? "—"} 日
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">連勤上限 / 最低休日:</span>{" "}
                  <strong className="text-slate-900">
                    {r.max_consecutive_work_days ?? "共通"}日 / {r.monthly_holidays_min ?? "共通"}日
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">標準 / 1日最大 / 週最大時間:</span>{" "}
                  <strong className="text-slate-900">
                    {r.standard_daily_minutes}分 / {r.max_daily_minutes ?? "共通"}分 /{" "}
                    {r.max_weekly_minutes ?? "共通"}分
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">曜日別時間帯制限:</span>{" "}
                  <strong className="text-slate-900">
                    {Object.keys(r.workable_time_windows_json || {}).length === 0
                      ? "特になし"
                      : Object.entries(r.workable_time_windows_json)
                          .map(
                            ([d, cfg]) =>
                              `${WEEKDAYS[Number(d)]?.label}:${MODE_LABEL[cfg.mode] || cfg.mode}`
                          )
                          .join(" / ")}
                  </strong>
                </div>
              </div>
              {r.notes && <div className="text-xs text-slate-500">備考: {r.notes}</div>}
            </div>
          ))}
        </div>
      </div>

      {/* 追加・編集モーダル */}
      {editingRuleId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-bold text-slate-900">
                {editingRuleId === "new" ? "個別勤務条件を追加" : "個別勤務条件を編集"}
              </h3>
              <button
                type="button"
                onClick={() => setEditingRuleId(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    適用開始日（必須）
                  </label>
                  <input
                    type="date"
                    required
                    value={form.effectiveFrom}
                    onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    適用終了日（任意）
                  </label>
                  <input
                    type="date"
                    value={form.effectiveTo}
                    onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    勤務可能曜日
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((w) => {
                      const on = form.workableWeekdays.includes(w.idx);
                      return (
                        <button
                          key={w.idx}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              workableWeekdays: on
                                ? prev.workableWeekdays.filter((x) => x !== w.idx)
                                : [...prev.workableWeekdays, w.idx].sort(),
                            }))
                          }
                          className={`rounded-lg border px-2.5 py-1 font-medium cursor-pointer ${
                            on
                              ? "bg-indigo-600 text-white border-indigo-600"
                              : "bg-white text-slate-600 border-slate-300"
                          }`}
                        >
                          {w.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    固定休日
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((w) => {
                      const on = form.fixedHolidays.includes(w.idx);
                      return (
                        <button
                          key={w.idx}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              fixedHolidays: on
                                ? prev.fixedHolidays.filter((x) => x !== w.idx)
                                : [...prev.fixedHolidays, w.idx].sort(),
                            }))
                          }
                          className={`rounded-lg border px-2.5 py-1 font-medium cursor-pointer ${
                            on
                              ? "bg-rose-600 text-white border-rose-600"
                              : "bg-white text-slate-600 border-slate-300"
                          }`}
                        >
                          {w.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 曜日別AM/PM限定設定 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="font-semibold text-slate-800">
                  曜日別の勤務可能時間帯制限（例：水曜はAMのみ、金曜はPMのみ）
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {WEEKDAYS.filter((w) => form.workableWeekdays.includes(w.idx)).map((w) => {
                    const currentMode =
                      form.workableTimeWindows[String(w.idx)]?.mode ?? "all";
                    return (
                      <div key={w.idx} className="flex items-center gap-1.5">
                        <span className="font-semibold w-5">{w.label}:</span>
                        <select
                          value={currentMode}
                          onChange={(e) => {
                            const val = e.target.value as "all" | "am_only" | "pm_only";
                            setForm((prev) => {
                              const next = { ...prev.workableTimeWindows };
                              if (val === "all") delete next[String(w.idx)];
                              else next[String(w.idx)] = { mode: val };
                              return { ...prev, workableTimeWindows: next };
                            });
                          }}
                          className="flex-1 rounded border border-slate-300 px-1.5 py-1 bg-white"
                        >
                          <option value="all">終日可</option>
                          <option value="am_only">AMのみ</option>
                          <option value="pm_only">PMのみ</option>
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    月間勤務 下限
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={31}
                    value={form.monthlyWorkDaysMin}
                    onChange={(e) =>
                      setForm({ ...form, monthlyWorkDaysMin: e.target.value })
                    }
                    placeholder="任意"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    月間勤務 目標
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={31}
                    value={form.monthlyWorkDaysTarget}
                    onChange={(e) =>
                      setForm({ ...form, monthlyWorkDaysTarget: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    月間勤務 上限
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={31}
                    value={form.monthlyWorkDaysMax}
                    onChange={(e) =>
                      setForm({ ...form, monthlyWorkDaysMax: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    連続勤務上限
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={form.maxConsecutiveWorkDays}
                    onChange={(e) =>
                      setForm({ ...form, maxConsecutiveWorkDays: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    最低休日数
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={31}
                    value={form.monthlyHolidaysMin}
                    onChange={(e) =>
                      setForm({ ...form, monthlyHolidaysMin: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    標準勤務(分)
                  </label>
                  <input
                    type="number"
                    min={60}
                    max={1440}
                    value={form.standardDailyMinutes}
                    onChange={(e) =>
                      setForm({ ...form, standardDailyMinutes: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    1日最大(分)
                  </label>
                  <input
                    type="number"
                    min={60}
                    max={1440}
                    value={form.maxDailyMinutes}
                    onChange={(e) =>
                      setForm({ ...form, maxDailyMinutes: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    週最大(分)
                  </label>
                  <input
                    type="number"
                    min={60}
                    max={10080}
                    value={form.maxWeeklyMinutes}
                    onChange={(e) =>
                      setForm({ ...form, maxWeeklyMinutes: e.target.value })
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  担当可能な勤務区分（未選択時はすべて許可）
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {attendanceTypes.map((a) => {
                    const checked = form.allowedAttendanceTypeIds.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            allowedAttendanceTypeIds: checked
                              ? prev.allowedAttendanceTypeIds.filter((x) => x !== a.id)
                              : [...prev.allowedAttendanceTypeIds, a.id],
                          }))
                        }
                        className={`rounded-full border px-2.5 py-0.5 cursor-pointer ${
                          checked
                            ? "bg-indigo-600 text-white border-indigo-600"
                            : "bg-white text-slate-600 border-slate-300"
                        }`}
                      >
                        {a.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  備考・特別な制限
                </label>
                <input
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingRuleId(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  <Save className="h-4 w-4" />
                  {saving ? "保存中..." : "保存する"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
