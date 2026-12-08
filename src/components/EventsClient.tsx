"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Clock,
  Edit3,
  GraduationCap,
  Lock,
  MapPin,
  Plus,
  Save,
  Trash2,
  Unlock,
  Users,
  X,
} from "lucide-react";
import type { EventListRow } from "@/lib/events/queries";
import { formatMinute, parseTimeToMinute } from "@/lib/rules/validators";

interface StaffOption {
  id: string;
  staff_code: string;
  full_name: string;
  display_name: string;
  job_title: string;
  employment_status: string;
}

interface AttendanceTypeOption {
  id: string;
  code: string;
  name: string;
  excel_symbol: string;
  bg_color: string;
  text_color: string;
  default_start_minute: number | null;
  default_end_minute: number | null;
  counts_onsite: boolean;
  work_day_count_value: number;
}

interface Props {
  initialEvents: EventListRow[];
  staff: StaffOption[];
  attendanceTypes: AttendanceTypeOption[];
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function weekdayOf(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? "";
}

export function EventsClient({ initialEvents, staff, attendanceTypes }: Props) {
  const [events, setEvents] = useState<EventListRow[]>(initialEvents);
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [onlyConflicts, setOnlyConflicts] = useState(false);
  const [onlyFixed, setOnlyFixed] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const defaultType =
    attendanceTypes.find((a) => a.code === "LECTURE") ?? attendanceTypes[0];

  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState({
    title: "",
    targetDate: "2027-01-20",
    startTime: "13:00",
    endTime: "16:00",
    location: "",
    attendanceTypeId: defaultType?.id ?? "",
    countsAsAttendance: true,
    countsWorkTime: true,
    countsOnsite: false,
    isFixed: true,
    notes: "",
    assignees: [] as { staffId: string; roleNote: string }[],
    lockVersion: 1,
  });

  async function reload(month?: string) {
    const m = month ?? monthFilter;
    const q = m && m !== "all" ? `?month=${encodeURIComponent(m)}` : "";
    const res = await fetch(`/api/events${q}`);
    if (res.ok) {
      const data = await res.json();
      setEvents(data.events || []);
    }
  }

  function openNew() {
    setMsg(null);
    const dt = defaultType;
    setForm({
      title: "",
      targetDate: "2027-01-20",
      startTime: formatMinute(dt?.default_start_minute) || "13:00",
      endTime: formatMinute(dt?.default_end_minute) || "16:00",
      location: "",
      attendanceTypeId: dt?.id ?? "",
      countsAsAttendance: (dt?.work_day_count_value ?? 1) > 0,
      countsWorkTime: true,
      countsOnsite: dt?.counts_onsite ?? false,
      isFixed: true,
      notes: "",
      assignees: staff[0] ? [{ staffId: staff[0].id, roleNote: "" }] : [],
      lockVersion: 1,
    });
    setEditingId("new");
  }

  function openEdit(ev: EventListRow) {
    setMsg(null);
    setForm({
      title: ev.title,
      targetDate: ev.target_date,
      startTime: formatMinute(ev.start_minute),
      endTime: formatMinute(ev.end_minute),
      location: ev.location,
      attendanceTypeId: ev.attendance_type_id,
      countsAsAttendance: ev.counts_as_attendance,
      countsWorkTime: ev.counts_work_time,
      countsOnsite: ev.counts_onsite,
      isFixed: ev.is_fixed,
      notes: ev.notes,
      assignees: ev.assignees.map((a) => ({
        staffId: a.staffId,
        roleNote: a.roleNote,
      })),
      lockVersion: ev.lock_version,
    });
    setEditingId(ev.id);
  }

  function handleAttendanceTypeChange(typeId: string) {
    const picked = attendanceTypes.find((a) => a.id === typeId);
    setForm((prev) => ({
      ...prev,
      attendanceTypeId: typeId,
      countsOnsite: picked ? picked.counts_onsite : prev.countsOnsite,
      countsAsAttendance: picked ? picked.work_day_count_value > 0 : prev.countsAsAttendance,
      startTime:
        editingId === "new" && picked?.default_start_minute !== null && picked?.default_start_minute !== undefined
          ? formatMinute(picked.default_start_minute)
          : prev.startTime,
      endTime:
        editingId === "new" && picked?.default_end_minute !== null && picked?.default_end_minute !== undefined
          ? formatMinute(picked.default_end_minute)
          : prev.endTime,
    }));
  }

  function toggleStaffAssignee(staffId: string) {
    setForm((prev) => {
      const exists = prev.assignees.some((a) => a.staffId === staffId);
      return {
        ...prev,
        assignees: exists
          ? prev.assignees.filter((a) => a.staffId !== staffId)
          : [...prev.assignees, { staffId, roleNote: "" }],
      };
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const startMinute = parseTimeToMinute(form.startTime);
    const endMinute = parseTimeToMinute(form.endTime);
    if (startMinute === null || endMinute === null || startMinute >= endMinute) {
      setMsg({ type: "err", text: "終了時刻は開始時刻より後に設定してください。" });
      return;
    }
    if (form.assignees.length === 0) {
      setMsg({ type: "err", text: "担当スタッフを1名以上選択してください。" });
      return;
    }

    setBusy(true);
    try {
      const payload = {
        title: form.title,
        targetDate: form.targetDate,
        startMinute,
        endMinute,
        location: form.location,
        attendanceTypeId: form.attendanceTypeId,
        countsAsAttendance: form.countsAsAttendance,
        countsWorkTime: form.countsWorkTime,
        countsOnsite: form.countsOnsite,
        isFixed: form.isFixed,
        notes: form.notes,
        assignees: form.assignees.map((a) => ({
          staffId: a.staffId,
          roleNote: a.roleNote,
          isFixed: form.isFixed,
        })),
        lockVersion: form.lockVersion,
      };

      const url = editingId === "new" ? "/api/events" : `/api/events/${editingId}`;
      const method = editingId === "new" ? "POST" : "PATCH";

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
      setEditingId(null);
      const conflictCnt = (data.conflicts || []).length;
      setMsg({
        type: "ok",
        text:
          conflictCnt > 0
            ? `特別予定「${form.title}」を保存しました（希望休・他予定との競合が ${conflictCnt} 件検知されました。競合表示を確認してください）。`
            : `特別予定「${form.title}」を保存しました。`,
      });
      await reload();
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(ev: EventListRow) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/events/${ev.id}`, { method: "DELETE" });
      if (res.ok) {
        setMsg({ type: "ok", text: `特別予定「${ev.title}」を削除しました。` });
        await reload();
      }
    } finally {
      setBusy(false);
    }
  }

  const filtered = events.filter((ev) => {
    if (typeFilter !== "all" && ev.attendance_type_id !== typeFilter) return false;
    if (onlyConflicts && ev.conflicts.length === 0) return false;
    if (onlyFixed && !ev.is_fixed) return false;
    return true;
  });

  const totalConflicts = events.reduce((acc, e) => acc + e.conflicts.length, 0);
  const fixedCount = events.filter((e) => e.is_fixed).length;
  const offsiteCount = events.filter((e) => !e.counts_onsite).length;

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

      {/* KPIサマリー */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500">登録済み特別予定</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {events.length}
            <span className="text-xs font-normal text-slate-500 ml-1">件</span>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500">固定予定（再計算保護）</div>
          <div className="mt-1 text-2xl font-bold text-indigo-700">
            {fixedCount}
            <span className="text-xs font-normal text-slate-500 ml-1">件</span>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500">現場人数外（講座・出勤扱い等）</div>
          <div className="mt-1 text-2xl font-bold text-orange-700">
            {offsiteCount}
            <span className="text-xs font-normal text-slate-500 ml-1">件</span>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500">競合・重複警告</div>
          <div
            className={`mt-1 text-2xl font-bold ${
              totalConflicts > 0 ? "text-rose-600" : "text-emerald-700"
            }`}
          >
            {totalConflicts}
            <span className="text-xs font-normal text-slate-500 ml-1">件</span>
          </div>
        </div>
      </div>

      {totalConflicts > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <strong>競合が検知されています（自動削除なし）：</strong>
            希望休・確定有休・他予定と重複する予定があります。システムが勝手に予定や希望を削除することはありませんので、各予定カードの警告を確認し、担当変更または希望調整を行ってください。
          </div>
        </div>
      )}

      {/* ツールバー */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-slate-400" />
            <select
              value={monthFilter}
              onChange={(e) => {
                setMonthFilter(e.target.value);
                reload(e.target.value);
              }}
              className="rounded-lg border border-slate-300 px-2.5 py-2 text-sm bg-white"
            >
              <option value="all">全期間を表示</option>
              <option value="2026-12">2026年12月</option>
              <option value="2027-01">2027年1月</option>
              <option value="2027-02">2027年2月</option>
              <option value="2027-03">2027年3月</option>
            </select>
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-2.5 py-2 text-sm bg-white"
          >
            <option value="all">すべての勤務区分</option>
            {attendanceTypes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}（{a.excel_symbol}）
              </option>
            ))}
          </select>

          <label className="inline-flex items-center gap-1.5 cursor-pointer px-2">
            <input
              type="checkbox"
              checked={onlyConflicts}
              onChange={(e) => setOnlyConflicts(e.target.checked)}
            />
            競合ありのみ
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer px-2">
            <input
              type="checkbox"
              checked={onlyFixed}
              onChange={(e) => setOnlyFixed(e.target.checked)}
            />
            固定予定のみ
          </label>
        </div>

        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer shrink-0"
        >
          <Plus className="h-4 w-4" />
          講座・特別予定を登録
        </button>
      </div>

      {/* 特別予定リスト */}
      <div className="space-y-3">
        {filtered.map((ev) => {
          const durationHours = ((ev.end_minute - ev.start_minute) / 60).toFixed(1);
          return (
            <div
              key={ev.id}
              className={`bg-white rounded-xl border p-5 shadow-sm space-y-3 ${
                ev.conflicts.some((c) => c.severity === "error")
                  ? "border-rose-300"
                  : ev.conflicts.length > 0
                    ? "border-amber-300"
                    : "border-slate-200"
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="rounded border border-slate-300 px-2.5 py-0.5 text-xs font-bold"
                      style={{ backgroundColor: ev.bg_color, color: ev.text_color }}
                    >
                      {ev.attendance_type_name}（{ev.excel_symbol}）
                    </span>
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {ev.target_date}（{weekdayOf(ev.target_date)}）
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-xs text-slate-600 bg-slate-100 rounded px-2 py-0.5">
                      <Clock className="h-3.5 w-3.5" />
                      {formatMinute(ev.start_minute)}〜{formatMinute(ev.end_minute)}（
                      {durationHours}h）
                    </span>
                    {ev.is_fixed ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-800">
                        <Lock className="h-3 w-3" />
                        固定予定
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-600">
                        <Unlock className="h-3 w-3" />
                        変動可
                      </span>
                    )}
                  </div>

                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <GraduationCap className="h-4 w-4 text-indigo-600 shrink-0" />
                    {ev.title}
                  </h3>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    {ev.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" />
                        {ev.location}
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${
                        ev.counts_as_attendance
                          ? "bg-sky-50 text-sky-800 border border-sky-200"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {ev.counts_as_attendance ? "出勤扱い: あり" : "出勤扱い: なし"}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${
                        ev.counts_work_time
                          ? "bg-sky-50 text-sky-800 border border-sky-200"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {ev.counts_work_time ? "勤務時間: 算入" : "勤務時間: 算入なし"}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold ${
                        ev.counts_onsite
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-orange-100 text-orange-800"
                      }`}
                    >
                      {ev.counts_onsite ? "院内現場人数: 含める" : "院内現場人数: 含めない"}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(ev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    編集
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDelete(ev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    削除
                  </button>
                </div>
              </div>

              {/* 担当スタッフ */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-600">
                  <Users className="h-3.5 w-3.5" />
                  担当（{ev.assignees.length}名）:
                </span>
                {ev.assignees.map((a) => (
                  <span
                    key={a.staffId}
                    className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-slate-800"
                  >
                    <strong>{a.staffName}</strong>
                    {a.roleNote && <span className="text-slate-500">({a.roleNote})</span>}
                  </span>
                ))}
              </div>

              {ev.notes && <p className="text-xs text-slate-500">備考: {ev.notes}</p>}

              {/* 競合表示 */}
              {ev.conflicts.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  {ev.conflicts.map((c, idx) => (
                    <div
                      key={idx}
                      className={`rounded-lg border px-3 py-2 text-xs flex items-start gap-2 ${
                        c.severity === "error"
                          ? "bg-rose-50 border-rose-200 text-rose-900"
                          : "bg-amber-50 border-amber-200 text-amber-900"
                      }`}
                    >
                      <AlertTriangle
                        className={`h-4 w-4 shrink-0 mt-0.5 ${
                          c.severity === "error" ? "text-rose-600" : "text-amber-600"
                        }`}
                      />
                      <span>
                        <strong>{c.severity === "error" ? "[競合エラー]" : "[注意]"}</strong>{" "}
                        {c.message}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            条件に一致する講座・特別予定がありません。
          </div>
        )}
      </div>

      {/* 追加・編集モーダル */}
      {editingId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-bold text-slate-900">
                {editingId === "new" ? "講座・特別予定を新規登録" : "講座・特別予定を編集"}
              </h3>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    予定名（必須）
                  </label>
                  <input
                    required
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="例: 地域向け運動療法講座 / 学会発表"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    勤務区分（講座・研修・学会・出勤扱い等）
                  </label>
                  <select
                    value={form.attendanceTypeId}
                    onChange={(e) => handleAttendanceTypeChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    {attendanceTypes.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}（{a.excel_symbol}）
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">日付</label>
                  <input
                    type="date"
                    required
                    value={form.targetDate}
                    onChange={(e) => setForm({ ...form, targetDate: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">開始時間</label>
                  <input
                    type="time"
                    required
                    value={form.startTime}
                    onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">終了時間</label>
                  <input
                    type="time"
                    required
                    value={form.endTime}
                    onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">場所</label>
                <input
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  placeholder="例: 地域交流センター2F / 院内ミーティングルーム / オンライン"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {/* 算入・固定設定 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 grid grid-cols-2 gap-2.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.countsAsAttendance}
                    onChange={(e) =>
                      setForm({ ...form, countsAsAttendance: e.target.checked })
                    }
                  />
                  出勤扱いとする（勤務日数へ反映）
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.countsWorkTime}
                    onChange={(e) =>
                      setForm({ ...form, countsWorkTime: e.target.checked })
                    }
                  />
                  勤務時間へ算入する
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.countsOnsite}
                    onChange={(e) => setForm({ ...form, countsOnsite: e.target.checked })}
                  />
                  <span>
                    <strong>院内現場人数へ含める</strong>（講座等は通常オフ）
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isFixed}
                    onChange={(e) => setForm({ ...form, isFixed: e.target.checked })}
                  />
                  <span>
                    <strong>固定予定</strong>（シフト再作成時も維持）
                  </span>
                </label>
              </div>

              {/* 複数担当スタッフ選択 */}
              <div className="space-y-2">
                <label className="block font-semibold text-slate-700">
                  担当スタッフを選択（複数選択可）
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {staff.map((st) => {
                    const selected = form.assignees.some((a) => a.staffId === st.id);
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => toggleStaffAssignee(st.id)}
                        className={`rounded-full border px-3 py-1 cursor-pointer transition-colors ${
                          selected
                            ? "bg-indigo-600 text-white border-indigo-600 font-semibold"
                            : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                        }`}
                      >
                        {st.full_name}
                        {st.employment_status !== "active" ? `(${st.employment_status})` : ""}
                      </button>
                    );
                  })}
                </div>

                {form.assignees.length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    {form.assignees.map((a) => {
                      const st = staff.find((s) => s.id === a.staffId);
                      return (
                        <div key={a.staffId} className="flex items-center gap-2">
                          <span className="w-28 font-semibold text-slate-700 truncate">
                            {st?.full_name}
                          </span>
                          <input
                            value={a.roleNote}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                assignees: prev.assignees.map((x) =>
                                  x.staffId === a.staffId
                                    ? { ...x, roleNote: e.target.value }
                                    : x
                                ),
                              }))
                            }
                            placeholder="役割メモ（任意：講師 / 補助 / 参加者 等）"
                            className="flex-1 rounded border border-slate-300 px-2.5 py-1"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">備考</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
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
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  <Save className="h-4 w-4" />
                  {busy ? "保存中..." : "保存する"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
