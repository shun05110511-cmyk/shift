"use client";

import React, { useState } from "react";
import { Calendar, Clock, Plus, Save, Search, Trash2 } from "lucide-react";
import {
  formatMinute,
  parseTimeToMinute,
  resolveStaffingForDate,
  type CalendarExceptionRow,
  type StaffingRequirementRow,
} from "@/lib/rules/validators";

export interface WorksiteSettings {
  id: string;
  name: string;
  slot_interval_minutes: 15 | 30 | 60;
  settings_json: {
    bands?: {
      AM?: { label: string; start_minute: number; end_minute: number };
      MID?: { label: string; start_minute: number; end_minute: number };
      PM?: { label: string; start_minute: number; end_minute: number };
    };
  };
}

export interface SkillItem {
  id: string;
  category: string;
  name: string;
}

interface Props {
  initialWorksite: WorksiteSettings | null;
  initialRequirements: StaffingRequirementRow[];
  initialExceptions: CalendarExceptionRow[];
  skills: SkillItem[];
  canWrite: boolean;
}

const WEEKDAY_NAMES = ["日", "月", "火", "水", "木", "金", "土"];
const SCOPE_LABEL: Record<StaffingRequirementRow["scope"], string> = {
  specific_date: "1. 特定日設定",
  holiday: "2. 祝日・特別営業日",
  weekday: "3. 曜日別設定",
  common: "4. 共通設定",
  time_slot: "時間帯別設定",
};
const EXCEPTION_LABEL: Record<CalendarExceptionRow["exception_type"], string> = {
  holiday: "祝日",
  closed: "臨時休業",
  special_open: "特別営業日",
  lecture_day: "講座開催日",
  school_event: "学内行事",
  custom_staffing: "特定日の必要人数変更",
};

export function DayTimeRulesClient({
  initialWorksite,
  initialRequirements,
  initialExceptions,
  skills,
  canWrite,
}: Props) {
  const [requirements, setRequirements] =
    useState<StaffingRequirementRow[]>(initialRequirements);
  const [exceptions, setExceptions] =
    useState<CalendarExceptionRow[]>(initialExceptions);

  // 拠点の時間帯判定間隔＆帯定義
  const [slotInterval, setSlotInterval] = useState<15 | 30 | 60>(
    initialWorksite?.slot_interval_minutes ?? 30
  );
  const bandsInit = initialWorksite?.settings_json?.bands;
  const [amStart, setAmStart] = useState(formatMinute(bandsInit?.AM?.start_minute ?? 540));
  const [amEnd, setAmEnd] = useState(formatMinute(bandsInit?.AM?.end_minute ?? 720));
  const [midStart, setMidStart] = useState(formatMinute(bandsInit?.MID?.start_minute ?? 720));
  const [midEnd, setMidEnd] = useState(formatMinute(bandsInit?.MID?.end_minute ?? 900));
  const [pmStart, setPmStart] = useState(formatMinute(bandsInit?.PM?.start_minute ?? 900));
  const [pmEnd, setPmEnd] = useState(formatMinute(bandsInit?.PM?.end_minute ?? 1080));

  // 新規必要人数ルールフォーム
  const [reqScope, setReqScope] = useState<StaffingRequirementRow["scope"]>("weekday");
  const [reqDayOfWeek, setReqDayOfWeek] = useState<number>(1);
  const [reqTargetDate, setReqTargetDate] = useState("2026-12-23");
  const [reqBandCode, setReqBandCode] =
    useState<StaffingRequirementRow["band_code"]>("AM");
  const [reqStartTime, setReqStartTime] = useState("09:00");
  const [reqEndTime, setReqEndTime] = useState("12:00");
  const [reqMin, setReqMin] = useState(2);
  const [reqRec, setReqRec] = useState(3);
  const [reqSkillId, setReqSkillId] = useState("");
  const [reqSkillCount, setReqSkillCount] = useState(1);
  const [reqIsHard, setReqIsHard] = useState(true);

  // 新規カレンダー例外フォーム
  const [excDate, setExcDate] = useState("2026-12-29");
  const [excType, setExcType] =
    useState<CalendarExceptionRow["exception_type"]>("closed");
  const [excName, setExcName] = useState("");
  const [excIsClosed, setExcIsClosed] = useState(true);
  const [excNotes, setExcNotes] = useState("");

  // 優先順位プレビュー日付
  const [previewDate, setPreviewDate] = useState("2026-12-23");

  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function reloadAll() {
    const res = await fetch("/api/settings/day-time-rules");
    if (res.ok) {
      const data = await res.json();
      setRequirements(data.requirements || []);
      setExceptions(data.exceptions || []);
    }
  }

  async function saveWorksiteSettings(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch("/api/settings/worksite", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slotIntervalMinutes: slotInterval,
          bands: {
            AM: {
              label: "AM",
              start_minute: parseTimeToMinute(amStart) ?? 540,
              end_minute: parseTimeToMinute(amEnd) ?? 720,
            },
            MID: {
              label: "中行",
              start_minute: parseTimeToMinute(midStart) ?? 720,
              end_minute: parseTimeToMinute(midEnd) ?? 900,
            },
            PM: {
              label: "PM",
              start_minute: parseTimeToMinute(pmStart) ?? 900,
              end_minute: parseTimeToMinute(pmEnd) ?? 1080,
            },
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "拠点設定の保存に失敗しました。" });
        return;
      }
      setMsg({
        type: "ok",
        text: `判定間隔（${slotInterval}分）とAM/中行/PM時間区分を保存しました。`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddRequirement(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch("/api/settings/day-time-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: reqScope,
          dayOfWeek:
            reqScope === "weekday" || reqScope === "time_slot" ? reqDayOfWeek : null,
          targetDate: reqScope === "specific_date" ? reqTargetDate : null,
          bandCode: reqScope === "time_slot" ? "CUSTOM" : reqBandCode,
          startMinute:
            reqScope === "time_slot" ? parseTimeToMinute(reqStartTime) : null,
          endMinute:
            reqScope === "time_slot" ? parseTimeToMinute(reqEndTime) : null,
          minHeadcount: Number(reqMin),
          recommendedHeadcount: Number(reqRec),
          requiredSkillId: reqSkillId || null,
          requiredSkillCount: reqSkillId ? Number(reqSkillCount) : 0,
          isHard: reqIsHard,
          isActive: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "追加に失敗しました。" });
        return;
      }
      setMsg({ type: "ok", text: "必要人数ルールを追加しました。" });
      await reloadAll();
    } finally {
      setBusy(false);
    }
  }

  async function deleteRequirement(id: string) {
    const res = await fetch(`/api/settings/day-time-rules/${id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setMsg({ type: "ok", text: "必要人数ルールを削除しました。" });
      await reloadAll();
    }
  }

  async function handleAddException(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch("/api/settings/calendar-exceptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetDate: excDate,
          exceptionType: excType,
          name: excName,
          isClosed: excType === "closed" ? true : excIsClosed,
          notes: excNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "例外登録に失敗しました。" });
        return;
      }
      setExcName("");
      setExcNotes("");
      setMsg({ type: "ok", text: `例外日「${excDate} ${excName}」を登録しました。` });
      await reloadAll();
    } finally {
      setBusy(false);
    }
  }

  async function deleteException(id: string) {
    const res = await fetch(`/api/settings/calendar-exceptions/${id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setMsg({ type: "ok", text: "カレンダー例外を削除しました。" });
      await reloadAll();
    }
  }

  const resolvedPreview = resolveStaffingForDate(
    previewDate,
    requirements,
    exceptions
  );

  return (
    <div className="space-y-6">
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

      {/* 1. 判定間隔・時間帯区分設定 */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 mb-3">
          <Clock className="h-4 w-4 text-indigo-600" />
          1. 時間帯判定間隔（30分初期・15分変更可）と AM／中行／PM 境界設定
        </h2>
        <form onSubmit={saveWorksiteSettings} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                同時配置判定間隔
              </label>
              <select
                disabled={!canWrite}
                value={slotInterval}
                onChange={(e) => setSlotInterval(Number(e.target.value) as 15 | 30 | 60)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value={30}>30分単位（初期推奨）</option>
                <option value={15}>15分単位（精密判定）</option>
                <option value={60}>60分単位</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">AM 時間帯</label>
              <div className="flex items-center gap-1">
                <input
                  type="time"
                  disabled={!canWrite}
                  value={amStart}
                  onChange={(e) => setAmStart(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                />
                <span>〜</span>
                <input
                  type="time"
                  disabled={!canWrite}
                  value={amEnd}
                  onChange={(e) => setAmEnd(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">中行 時間帯</label>
              <div className="flex items-center gap-1">
                <input
                  type="time"
                  disabled={!canWrite}
                  value={midStart}
                  onChange={(e) => setMidStart(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                />
                <span>〜</span>
                <input
                  type="time"
                  disabled={!canWrite}
                  value={midEnd}
                  onChange={(e) => setMidEnd(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">PM 時間帯</label>
              <div className="flex items-center gap-1">
                <input
                  type="time"
                  disabled={!canWrite}
                  value={pmStart}
                  onChange={(e) => setPmStart(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                />
                <span>〜</span>
                <input
                  type="time"
                  disabled={!canWrite}
                  value={pmEnd}
                  onChange={(e) => setPmEnd(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                />
              </div>
            </div>
          </div>
          {canWrite && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                判定間隔・帯設定を保存
              </button>
            </div>
          )}
        </form>
      </section>

      {/* 2. 必要人数ルール（曜日別・時間帯別・祝日・特定日・共通） */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            2. 必要人数・必要資格者数ルール（優先順位: 特定日 ＞ 祝日 ＞ 曜日別 ＞ 共通）
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            曜日別（AM/中行/PM）と自由な時間帯ブロック（例: 09:00〜12:00 3名）を管理画面から追加・削除できます。
          </p>
        </div>

        {canWrite && (
          <form
            onSubmit={handleAddRequirement}
            className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs"
          >
            <div className="font-bold text-slate-800">新規必要人数ルールを追加</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">適用スコープ</label>
                <select
                  value={reqScope}
                  onChange={(e) =>
                    setReqScope(e.target.value as StaffingRequirementRow["scope"])
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
                >
                  <option value="weekday">曜日別設定</option>
                  <option value="time_slot">時間帯別設定</option>
                  <option value="specific_date">特定日設定（最優先）</option>
                  <option value="holiday">祝日・特別営業日設定</option>
                  <option value="common">共通設定</option>
                </select>
              </div>

              {(reqScope === "weekday" || reqScope === "time_slot") && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">対象曜日</label>
                  <select
                    value={reqDayOfWeek}
                    onChange={(e) => setReqDayOfWeek(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
                  >
                    {WEEKDAY_NAMES.map((w, idx) => (
                      <option key={idx} value={idx}>
                        {w}曜日
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {reqScope === "specific_date" && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">対象日付</label>
                  <input
                    type="date"
                    required
                    value={reqTargetDate}
                    onChange={(e) => setReqTargetDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
                  />
                </div>
              )}

              {reqScope !== "time_slot" ? (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">対象区分</label>
                  <select
                    value={reqBandCode}
                    onChange={(e) =>
                      setReqBandCode(e.target.value as StaffingRequirementRow["band_code"])
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
                  >
                    <option value="AM">AM</option>
                    <option value="MID">中行</option>
                    <option value="PM">PM</option>
                    <option value="ALL">終日</option>
                  </select>
                </div>
              ) : (
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">時間帯</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={reqStartTime}
                      onChange={(e) => setReqStartTime(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
                    />
                    <span>〜</span>
                    <input
                      type="time"
                      value={reqEndTime}
                      onChange={(e) => setReqEndTime(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">最低人数</label>
                <input
                  type="number"
                  min={0}
                  value={reqMin}
                  onChange={(e) => setReqMin(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">推奨人数</label>
                <input
                  type="number"
                  min={0}
                  value={reqRec}
                  onChange={(e) => setReqRec(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  必要資格・役割（任意）
                </label>
                <select
                  value={reqSkillId}
                  onChange={(e) => setReqSkillId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
                >
                  <option value="">指定なし</option>
                  {skills.map((sk) => (
                    <option key={sk.id} value={sk.id}>
                      {sk.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  必要資格者数
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={!reqSkillId}
                  value={reqSkillCount}
                  onChange={(e) => setReqSkillCount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white disabled:bg-slate-100"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reqIsHard}
                    onChange={(e) => setReqIsHard(e.target.checked)}
                  />
                  必須条件
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  追加
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold">
              <tr>
                <th className="px-3 py-2 text-left">スコープ</th>
                <th className="px-3 py-2 text-left">対象曜日 / 日付</th>
                <th className="px-3 py-2 text-left">区分 / 時間帯</th>
                <th className="px-3 py-2 text-center">最低 / 推奨人数</th>
                <th className="px-3 py-2 text-left">必要資格者</th>
                <th className="px-3 py-2 text-center">制約種別</th>
                {canWrite && <th className="px-3 py-2 text-right">削除</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requirements.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-medium text-slate-900">
                    {SCOPE_LABEL[r.scope]}
                  </td>
                  <td className="px-3 py-2 font-mono">
                    {r.target_date
                      ? r.target_date
                      : r.day_of_week !== null
                        ? `${WEEKDAY_NAMES[r.day_of_week]}曜日`
                        : "全日共通"}
                  </td>
                  <td className="px-3 py-2 font-mono">
                    {r.scope === "time_slot"
                      ? `${formatMinute(r.start_minute)}〜${formatMinute(r.end_minute)}`
                      : r.band_code}
                  </td>
                  <td className="px-3 py-2 text-center font-mono">
                    最低 <strong>{r.min_headcount}</strong>名 / 推奨 {r.recommended_headcount}名
                  </td>
                  <td className="px-3 py-2">
                    {r.required_skill_name
                      ? `${r.required_skill_name} ${r.required_skill_count}名以上`
                      : "—"}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <span
                      className={`rounded-full px-2 py-0.5 font-medium ${
                        r.is_hard
                          ? "bg-rose-100 text-rose-800"
                          : "bg-sky-100 text-sky-800"
                      }`}
                    >
                      {r.is_hard ? "必須(ハード)" : "目標(ソフト)"}
                    </span>
                  </td>
                  {canWrite && (
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => deleteRequirement(r.id)}
                        className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {requirements.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                    まだ必要人数ルールが登録されていません。上のフォームから曜日別・時間帯別ルールを登録してください。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. カレンダー例外 & 適用優先順位プレビュー */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Calendar className="h-4 w-4 text-indigo-600" />
            3. 祝日・臨時休業・特別営業日・特定日例外
          </h2>

          {canWrite && (
            <form onSubmit={handleAddException} className="space-y-3 text-xs bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">日付</label>
                  <input
                    type="date"
                    required
                    value={excDate}
                    onChange={(e) => setExcDate(e.target.value)}
                    className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">例外種別</label>
                  <select
                    value={excType}
                    onChange={(e) => {
                      const v = e.target.value as CalendarExceptionRow["exception_type"];
                      setExcType(v);
                      setExcIsClosed(v === "closed");
                    }}
                    className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                  >
                    {Object.entries(EXCEPTION_LABEL).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 items-center">
                <input
                  required
                  value={excName}
                  onChange={(e) => setExcName(e.target.value)}
                  placeholder="例: 年末休診 / 祝日診療"
                  className="rounded border border-slate-300 px-2.5 py-1.5 bg-white"
                />
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excType === "closed" ? true : excIsClosed}
                    disabled={excType === "closed"}
                    onChange={(e) => setExcIsClosed(e.target.checked)}
                  />
                  休診・休業日として扱う
                </label>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  例外日を登録
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-100 text-xs">
            {exceptions.map((ex) => (
              <div key={ex.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-slate-800">
                    {ex.target_date}
                  </span>
                  <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                    {EXCEPTION_LABEL[ex.exception_type]}
                  </span>
                  <span className="ml-2 font-medium text-slate-900">{ex.name}</span>
                  {ex.is_closed && (
                    <span className="ml-1.5 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] text-rose-700">
                      休業
                    </span>
                  )}
                </div>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => deleteException(ex.id)}
                    className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
            {exceptions.length === 0 && (
              <div className="py-4 text-center text-slate-400">
                登録されたカレンダー例外はありません。
              </div>
            )}
          </div>
        </section>

        {/* 優先順位解決シミュレータ */}
        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Search className="h-4 w-4 text-indigo-600" />
            4. 適用ルール優先順位プレビュー
          </h2>
          <p className="text-xs text-slate-500">
            任意の日付を選ぶと「1.特定日 ＞ 2.祝日・特別営業日 ＞ 3.曜日別 ＞ 4.共通」の優先順位で実際に適用される必要人数を確認できます（スタッフ本人の確定勤務不可などの必須条件は上書きされません）。
          </p>
          <div className="flex items-center gap-3 text-xs">
            <label className="font-semibold text-slate-700">確認日:</label>
            <input
              type="date"
              value={previewDate}
              onChange={(e) => setPreviewDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5"
            />
            <span className="font-medium text-slate-600">
              （{WEEKDAY_NAMES[resolvedPreview.dayOfWeek]}曜日）
            </span>
          </div>

          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700">採用された優先レイヤ:</span>
              <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-white font-semibold">
                {resolvedPreview.winningScope === "closed"
                  ? "臨時休業・休診"
                  : resolvedPreview.winningScope === "none"
                    ? "必要人数未設定"
                    : SCOPE_LABEL[resolvedPreview.winningScope]}
              </span>
            </div>

            {resolvedPreview.exceptions.length > 0 && (
              <div className="text-slate-700">
                該当例外:{" "}
                {resolvedPreview.exceptions
                  .map((e) => `${e.name}(${EXCEPTION_LABEL[e.exception_type]})`)
                  .join(" / ")}
              </div>
            )}

            {resolvedPreview.effectiveRequirements.length > 0 && (
              <div className="pt-2 border-t border-indigo-200 space-y-1">
                <div className="font-semibold text-indigo-900">適用される必要人数:</div>
                {resolvedPreview.effectiveRequirements.map((r) => (
                  <div key={r.id} className="font-mono text-slate-800">
                    ・{r.band_code}: 最低 {r.min_headcount}名 / 推奨 {r.recommended_headcount}名
                    {r.required_skill_name
                      ? `（資格: ${r.required_skill_name} ${r.required_skill_count}名）`
                      : ""}
                  </div>
                ))}
              </div>
            )}

            {resolvedPreview.timeSlotRequirements.length > 0 && (
              <div className="pt-2 border-t border-indigo-200 space-y-1">
                <div className="font-semibold text-indigo-900">併用される時間帯別ルール:</div>
                {resolvedPreview.timeSlotRequirements.map((r) => (
                  <div key={r.id} className="font-mono text-slate-800">
                    ・{formatMinute(r.start_minute)}〜{formatMinute(r.end_minute)}: 最低{" "}
                    {r.min_headcount}名 / 推奨 {r.recommended_headcount}名
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
