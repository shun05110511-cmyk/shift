"use client";

import React, { useState } from "react";
import { Edit3, Plus, Power, Save, X } from "lucide-react";
import { formatMinute, parseTimeToMinute } from "@/lib/rules/validators";

export interface AttendanceTypeRow {
  id: string;
  code: string;
  name: string;
  excel_symbol: string;
  bg_color: string;
  text_color: string;
  default_start_minute: number | null;
  default_end_minute: number | null;
  default_break_minutes: number;
  work_day_count_mode: "full" | "half" | "none" | "custom";
  work_day_count_value: number;
  work_time_count_mode: "actual" | "standard" | "none";
  counts_onsite: boolean;
  counts_am: boolean;
  counts_pm: boolean;
  counts_mid: boolean;
  is_leave_type: boolean;
  display_priority: number;
  is_active: boolean;
}

interface Props {
  initialRows: AttendanceTypeRow[];
  canWrite: boolean;
}

const EMPTY_FORM = {
  code: "",
  name: "",
  excelSymbol: "",
  bgColor: "#E0F2FE",
  textColor: "#0C4A6E",
  startTime: "09:00",
  endTime: "18:00",
  breakMinutes: 60,
  workDayCountMode: "full" as AttendanceTypeRow["work_day_count_mode"],
  workDayCountValue: 1,
  workTimeCountMode: "actual" as AttendanceTypeRow["work_time_count_mode"],
  countsOnsite: true,
  countsAm: false,
  countsPm: false,
  countsMid: false,
  isLeaveType: false,
  displayPriority: 150,
  isActive: true,
};

export function AttendanceTypesClient({ initialRows, canWrite }: Props) {
  const [rows, setRows] = useState<AttendanceTypeRow[]>(initialRows);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function reload() {
    const res = await fetch("/api/settings/attendance-types");
    if (res.ok) {
      const data = await res.json();
      setRows(data.attendanceTypes || []);
    }
  }

  function openNew() {
    setError(null);
    setForm(EMPTY_FORM);
    setEditingId("new");
  }

  function openEdit(r: AttendanceTypeRow) {
    setError(null);
    setForm({
      code: r.code,
      name: r.name,
      excelSymbol: r.excel_symbol,
      bgColor: r.bg_color,
      textColor: r.text_color,
      startTime: formatMinute(r.default_start_minute),
      endTime: formatMinute(r.default_end_minute),
      breakMinutes: r.default_break_minutes,
      workDayCountMode: r.work_day_count_mode,
      workDayCountValue: Number(r.work_day_count_value),
      workTimeCountMode: r.work_time_count_mode,
      countsOnsite: r.counts_onsite,
      countsAm: r.counts_am,
      countsPm: r.counts_pm,
      countsMid: r.counts_mid,
      isLeaveType: r.is_leave_type,
      displayPriority: r.display_priority,
      isActive: r.is_active,
    });
    setEditingId(r.id);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const payload = {
        code: form.code,
        name: form.name,
        excelSymbol: form.excelSymbol,
        bgColor: form.bgColor,
        textColor: form.textColor,
        defaultStartMinute: parseTimeToMinute(form.startTime),
        defaultEndMinute: parseTimeToMinute(form.endTime),
        defaultBreakMinutes: Number(form.breakMinutes),
        workDayCountMode: form.workDayCountMode,
        workDayCountValue: Number(form.workDayCountValue),
        workTimeCountMode: form.workTimeCountMode,
        countsOnsite: form.countsOnsite,
        countsAm: form.countsAm,
        countsPm: form.countsPm,
        countsMid: form.countsMid,
        isLeaveType: form.isLeaveType,
        displayPriority: Number(form.displayPriority),
        isActive: form.isActive,
      };

      const url =
        editingId === "new"
          ? "/api/settings/attendance-types"
          : `/api/settings/attendance-types/${editingId}`;
      const method = editingId === "new" ? "POST" : "PATCH";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "保存に失敗しました。");
        return;
      }
      setEditingId(null);
      setToast(`勤務区分「${form.name}」を保存しました。`);
      await reload();
    } catch {
      setError("通信エラーが発生しました。");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(r: AttendanceTypeRow) {
    const res = await fetch(`/api/settings/attendance-types/${r.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: r.name,
        excelSymbol: r.excel_symbol,
        bgColor: r.bg_color,
        textColor: r.text_color,
        defaultStartMinute: r.default_start_minute,
        defaultEndMinute: r.default_end_minute,
        defaultBreakMinutes: r.default_break_minutes,
        workDayCountMode: r.work_day_count_mode,
        workDayCountValue: Number(r.work_day_count_value),
        workTimeCountMode: r.work_time_count_mode,
        countsOnsite: r.counts_onsite,
        countsAm: r.counts_am,
        countsPm: r.counts_pm,
        countsMid: r.counts_mid,
        isLeaveType: r.is_leave_type,
        displayPriority: r.display_priority,
        isActive: !r.is_active,
      }),
    });
    if (res.ok) {
      setToast(`「${r.name}」を${r.is_active ? "無効化" : "有効化"}しました。`);
      await reload();
    }
  }

  return (
    <div className="space-y-4">
      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center justify-between">
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs underline cursor-pointer"
          >
            閉じる
          </button>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="text-xs text-slate-600">
          すべての勤務区分・記号（○ / ● / × / AM / PM / 講座 等）・配色・勤務日数算入・現場人数算入を自由に編集できます。無効化しても過去確定シフトの表示は保全されます。
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            勤務区分を追加
          </button>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold">
              <tr>
                <th className="px-3 py-3 text-left">優先度 / コード</th>
                <th className="px-3 py-3 text-left">勤務区分名</th>
                <th className="px-3 py-3 text-center">Excel記号・配色</th>
                <th className="px-3 py-3 text-center">標準時刻(休憩)</th>
                <th className="px-3 py-3 text-center">勤務日数 / 時間</th>
                <th className="px-3 py-3 text-center">現場人数算入</th>
                <th className="px-3 py-3 text-center">AM / 中行 / PM</th>
                <th className="px-3 py-3 text-center">状態</th>
                {canWrite && <th className="px-3 py-3 text-right">操作</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id} className={!r.is_active ? "bg-slate-50 opacity-60" : ""}>
                  <td className="px-3 py-2.5 font-mono text-slate-500">
                    <div>#{r.display_priority}</div>
                    <div className="text-[11px]">{r.code}</div>
                  </td>
                  <td className="px-3 py-2.5 font-semibold text-slate-900">
                    {r.name}
                    {r.is_leave_type && (
                      <span className="ml-1.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-700 border border-rose-200">
                        休暇系
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <span
                      className="inline-block rounded border border-slate-300 px-3 py-0.5 font-bold"
                      style={{ backgroundColor: r.bg_color, color: r.text_color }}
                    >
                      {r.excel_symbol}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-center font-mono text-slate-600">
                    {r.default_start_minute !== null
                      ? `${formatMinute(r.default_start_minute)}〜${formatMinute(
                          r.default_end_minute
                        )} (${r.default_break_minutes}m)`
                      : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <div>
                      {Number(r.work_day_count_value) > 0
                        ? `${r.work_day_count_value}日 (${r.work_day_count_mode})`
                        : "算入なし"}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      時間: {r.work_time_count_mode}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${
                        r.counts_onsite
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {r.counts_onsite ? "現場に含める" : "現場外"}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-center font-mono">
                    {r.counts_am ? "AM " : ""}
                    {r.counts_mid ? "中行 " : ""}
                    {r.counts_pm ? "PM" : ""}
                    {!r.counts_am && !r.counts_mid && !r.counts_pm ? "—" : ""}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${
                        r.is_active
                          ? "bg-indigo-100 text-indigo-800"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {r.is_active ? "有効" : "無効"}
                    </span>
                  </td>
                  {canWrite && (
                    <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(r)}
                        className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                      >
                        <Edit3 className="h-3 w-3" />
                        編集
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleActive(r)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        <Power className="h-3 w-3" />
                        {r.is_active ? "無効化" : "有効化"}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 追加・編集モーダル */}
      {editingId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-bold text-slate-900">
                {editingId === "new" ? "勤務区分を新規追加" : "勤務区分を編集"}
              </h3>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4 text-sm">
              {error && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-rose-700">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    区分コード（半角英数）
                  </label>
                  <input
                    required
                    disabled={editingId !== "new"}
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value })}
                    placeholder="例: SEMINAR"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    勤務区分名
                  </label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="例: 外部セミナー"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Excel表示記号
                  </label>
                  <input
                    required
                    value={form.excelSymbol}
                    onChange={(e) => setForm({ ...form, excelSymbol: e.target.value })}
                    placeholder="例: セミ / ○"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    背景色
                  </label>
                  <input
                    type="color"
                    value={form.bgColor}
                    onChange={(e) => setForm({ ...form, bgColor: e.target.value })}
                    className="h-9 w-full rounded border border-slate-300 cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    文字色
                  </label>
                  <input
                    type="color"
                    value={form.textColor}
                    onChange={(e) => setForm({ ...form, textColor: e.target.value })}
                    className="h-9 w-full rounded border border-slate-300 cursor-pointer"
                  />
                </div>
                <div className="text-center pb-1">
                  <span
                    className="inline-block rounded border border-slate-300 px-4 py-1.5 text-xs font-bold"
                    style={{ backgroundColor: form.bgColor, color: form.textColor }}
                  >
                    プレビュー: {form.excelSymbol || "記号"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    標準開始時刻
                  </label>
                  <input
                    type="time"
                    value={form.startTime}
                    onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    標準終了時刻
                  </label>
                  <input
                    type="time"
                    value={form.endTime}
                    onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    休憩（分）
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={480}
                    value={form.breakMinutes}
                    onChange={(e) =>
                      setForm({ ...form, breakMinutes: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    勤務日数算入方法
                  </label>
                  <select
                    value={form.workDayCountMode}
                    onChange={(e) => {
                      const mode = e.target.value as AttendanceTypeRow["work_day_count_mode"];
                      const val =
                        mode === "full" ? 1 : mode === "half" ? 0.5 : mode === "none" ? 0 : form.workDayCountValue;
                      setForm({ ...form, workDayCountMode: mode, workDayCountValue: val });
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                  >
                    <option value="full">1日算入 (full)</option>
                    <option value="half">0.5日算入 (half)</option>
                    <option value="none">算入しない (none)</option>
                    <option value="custom">カスタム値</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    日数算入値
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min={0}
                    max={2}
                    value={form.workDayCountValue}
                    onChange={(e) =>
                      setForm({ ...form, workDayCountValue: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    勤務時間算入
                  </label>
                  <select
                    value={form.workTimeCountMode}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        workTimeCountMode: e.target.value as AttendanceTypeRow["work_time_count_mode"],
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                  >
                    <option value="actual">実勤務時間を算入</option>
                    <option value="standard">標準時間を算入</option>
                    <option value="none">算入しない</option>
                  </select>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <div className="text-xs font-bold text-slate-800">
                  現場配置人数・時間帯集計への算入（勤怠扱いと分離設定）
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.countsOnsite}
                      onChange={(e) =>
                        setForm({ ...form, countsOnsite: e.target.checked })
                      }
                    />
                    院内現場人数に含める
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.countsAm}
                      onChange={(e) => setForm({ ...form, countsAm: e.target.checked })}
                    />
                    AM人数に含める
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.countsMid}
                      onChange={(e) => setForm({ ...form, countsMid: e.target.checked })}
                    />
                    中行人数に含める
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.countsPm}
                      onChange={(e) => setForm({ ...form, countsPm: e.target.checked })}
                    />
                    PM人数に含める
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.isLeaveType}
                      onChange={(e) =>
                        setForm({ ...form, isLeaveType: e.target.checked })
                      }
                    />
                    休暇区分として扱う
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    表示優先順位（小さい順）
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={form.displayPriority}
                    onChange={(e) =>
                      setForm({ ...form, displayPriority: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  />
                  この勤務区分を有効にする
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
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
