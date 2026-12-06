"use client";

import React, { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Save,
  Send,
  Trash2,
  X,
} from "lucide-react";
import {
  REQUEST_STATUS_META,
  REQUEST_TYPE_CATALOG,
  REQUEST_TYPE_MAP,
  type PriorityMode,
  type RequestStatus,
  type RequestType,
} from "@/lib/requests/constants";
import { formatMinute, parseTimeToMinute } from "@/lib/rules/validators";

export interface MyWindowInfo {
  id: string;
  target_year: number;
  target_month: number;
  title: string;
  open_at: string;
  close_at: string;
  max_day_off_requests: number | null;
  allowed_request_types: RequestType[];
  allow_post_deadline_change_request: boolean;
  status: "draft" | "open" | "closed";
}

export interface MyRequestRow {
  id: string;
  request_window_id: string;
  target_date: string;
  request_type: RequestType;
  start_minute: number | null;
  end_minute: number | null;
  priority_mode: PriorityMode;
  status: RequestStatus;
  reason: string;
  is_post_deadline_change: boolean;
  submitted_at: string | null;
  latest_decision_note: string | null;
}

interface Props {
  initialWindows: MyWindowInfo[];
  initialActiveWindow: MyWindowInfo | null;
  initialRequests: MyRequestRow[];
  staffLinked: boolean;
}

function buildCalendarCells(year: number, month: number): (string | null)[] {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function MyRequestsClient({
  initialWindows,
  initialActiveWindow,
  initialRequests,
  staffLinked,
}: Props) {
  const [windows] = useState<MyWindowInfo[]>(initialWindows);
  const [activeWindow, setActiveWindow] = useState<MyWindowInfo | null>(
    initialActiveWindow
  );
  const [requests, setRequests] = useState<MyRequestRow[]>(initialRequests);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [requestType, setRequestType] = useState<RequestType>("day_off");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("15:00");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!staffLinked) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm text-amber-900">
        このアカウントはスタッフ情報に紐付けられていません。管理者にスタッフ紐付けを依頼してください。
      </div>
    );
  }

  if (!activeWindow) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-sm text-slate-600">
        現在、受付中のシフト希望期間はありません。管理者が受付期間を公開するとこちらから申請できます。
      </div>
    );
  }

  const isPastDeadline =
    activeWindow.status === "closed" || Date.now() > Date.parse(activeWindow.close_at);
  const canEdit = !isPastDeadline || activeWindow.allow_post_deadline_change_request;

  const allowedTypes =
    Array.isArray(activeWindow.allowed_request_types) &&
    activeWindow.allowed_request_types.length > 0
      ? activeWindow.allowed_request_types
      : REQUEST_TYPE_CATALOG.map((c) => c.code);

  const byDate = new Map(requests.map((r) => [r.target_date, r]));
  const draftOrReturnedCount = requests.filter(
    (r) => r.status === "draft" || r.status === "returned"
  ).length;
  const dayOffUsed = requests.filter(
    (r) =>
      r.status !== "rejected" &&
      (r.request_type === "day_off" || r.request_type === "unavailable_all_day")
  ).length;

  const cells = buildCalendarCells(activeWindow.target_year, activeWindow.target_month);

  async function loadWindow(winId: string) {
    const res = await fetch(`/api/my-requests?windowId=${encodeURIComponent(winId)}`);
    if (res.ok) {
      const data = await res.json();
      setActiveWindow(data.activeWindow);
      setRequests(data.requests || []);
    }
  }

  function openDaySheet(dateStr: string) {
    const existing = byDate.get(dateStr);
    setSelectedDate(dateStr);
    setRequestType(existing?.request_type ?? allowedTypes[0] ?? "day_off");
    setStartTime(formatMinute(existing?.start_minute) || "09:00");
    setEndTime(formatMinute(existing?.end_minute) || "15:00");
    setReason(existing?.reason ?? "");
  }

  async function saveDayRequest(saveMode: "draft" | "submit") {
    if (!selectedDate || !activeWindow) return;
    setMsg(null);
    setBusy(true);
    try {
      const meta = REQUEST_TYPE_MAP[requestType];
      const res = await fetch("/api/my-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestWindowId: activeWindow.id,
          targetDate: selectedDate,
          requestType,
          startMinute: meta.requiresTimeWindow ? parseTimeToMinute(startTime) : null,
          endMinute: meta.requiresTimeWindow ? parseTimeToMinute(endTime) : null,
          reason,
          saveMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "保存に失敗しました。" });
        return;
      }
      setSelectedDate(null);
      setMsg({
        type: "ok",
        text: data.isPostDeadlineChange
          ? `${selectedDate} の変更依頼を管理者へ送信しました。`
          : saveMode === "submit"
            ? `${selectedDate} の希望を提出しました。`
            : `${selectedDate} の希望を下書き保存しました。`,
      });
      await loadWindow(activeWindow.id);
    } finally {
      setBusy(false);
    }
  }

  async function deleteDayRequest(id: string) {
    if (!activeWindow) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/my-requests?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "削除に失敗しました。" });
        return;
      }
      setSelectedDate(null);
      setMsg({ type: "ok", text: "希望を取り消しました。" });
      await loadWindow(activeWindow.id);
    } finally {
      setBusy(false);
    }
  }

  async function handleBatchSubmit() {
    if (!activeWindow) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/my-requests/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestWindowId: activeWindow.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "提出に失敗しました。" });
        return;
      }
      setMsg({
        type: "ok",
        text: `${data.submittedCount} 件の希望を提出しました。管理者の承認結果はこちらの画面で確認できます。`,
      });
      await loadWindow(activeWindow.id);
    } finally {
      setBusy(false);
    }
  }

  const selectedExisting = selectedDate ? byDate.get(selectedDate) : undefined;

  return (
    <div className="space-y-4 max-w-3xl mx-auto">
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

      {/* 対象月・締切・提出アクションヘッダ（スマホ最適化） */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <select
            value={activeWindow.id}
            onChange={(e) => loadWindow(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
          >
            {windows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.target_year}年{w.target_month}月（{w.title}）
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2 text-xs">
            {isPastDeadline ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 font-semibold text-rose-800">
                <AlertCircle className="h-3.5 w-3.5" />
                締切済み（{activeWindow.allow_post_deadline_change_request ? "変更依頼のみ可" : "変更不可"}）
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-800">
                <Clock className="h-3.5 w-3.5" />
                締切:{" "}
                {new Date(activeWindow.close_at).toLocaleString("ja-JP", {
                  timeZone: "Asia/Tokyo",
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap gap-3 text-slate-600">
            <span>
              希望休・勤務不可:{" "}
              <strong className="text-slate-900">
                {dayOffUsed}
                {activeWindow.max_day_off_requests !== null
                  ? ` / ${activeWindow.max_day_off_requests}件`
                  : "件"}
              </strong>
            </span>
            <span>
              入力済み合計: <strong className="text-slate-900">{requests.length}日</strong>
            </span>
          </div>

          {draftOrReturnedCount > 0 && canEdit && (
            <button
              type="button"
              disabled={busy}
              onClick={handleBatchSubmit}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 shadow-sm cursor-pointer disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              下書き・差戻し {draftOrReturnedCount}件を提出する
            </button>
          )}
        </div>
      </div>

      {/* スマホ対応 月間カレンダー */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 shadow-sm">
        <div className="text-xs text-slate-500 mb-2.5">
          日付をタップして希望を入力・修正できます（他のスタッフには希望理由は非公開です）。
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold mb-1.5">
          {["日", "月", "火", "水", "木", "金", "土"].map((w, i) => (
            <div
              key={w}
              className={`py-1 ${
                i === 0 ? "text-rose-600" : i === 6 ? "text-sky-600" : "text-slate-600"
              }`}
            >
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {cells.map((dateStr, idx) => {
            if (!dateStr) {
              return <div key={idx} className="h-16 sm:h-20 rounded-xl bg-slate-50/50" />;
            }
            const dayNum = Number(dateStr.slice(-2));
            const dow = idx % 7;
            const entry = byDate.get(dateStr);
            const meta = entry ? REQUEST_TYPE_MAP[entry.request_type] : null;
            const stMeta = entry ? REQUEST_STATUS_META[entry.status] : null;
            return (
              <button
                key={dateStr}
                type="button"
                onClick={() => openDaySheet(dateStr)}
                className={`h-16 sm:h-20 rounded-xl border p-1 sm:p-1.5 flex flex-col justify-between text-left transition-all cursor-pointer active:scale-[0.98] ${
                  entry
                    ? "border-indigo-300 bg-indigo-50/30 hover:bg-indigo-50"
                    : "border-slate-200 bg-white hover:border-indigo-300"
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <span
                    className={`text-xs font-bold ${
                      dow === 0
                        ? "text-rose-600"
                        : dow === 6
                          ? "text-sky-600"
                          : "text-slate-800"
                    }`}
                  >
                    {dayNum}
                  </span>
                  {entry && (
                    <span
                      className={`h-2 w-2 rounded-full ${
                        entry.status === "approved" || entry.status === "partially_approved"
                          ? "bg-emerald-500"
                          : entry.status === "submitted"
                            ? "bg-amber-500"
                            : entry.status === "returned" || entry.status === "rejected"
                              ? "bg-rose-500"
                              : "bg-slate-400"
                      }`}
                    />
                  )}
                </div>
                {meta && stMeta ? (
                  <div className="space-y-0.5 w-full">
                    <div
                      className={`truncate rounded px-1 py-0.5 text-[10px] font-bold text-center border ${meta.badgeClass}`}
                    >
                      {meta.shortLabel}
                    </div>
                    <div className="hidden sm:block truncate text-[9px] text-slate-500 text-center">
                      {stMeta.label.replace("（承認待ち）", "")}
                    </div>
                  </div>
                ) : (
                  <div className="text-[10px] text-slate-300 text-center">+</div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 入力済み希望・承認状況リスト */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2.5">
        <h2 className="text-sm font-bold text-slate-900">
          あなたの入力済み希望・承認結果（{requests.length}件）
        </h2>
        {requests.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            まだ希望が入力されていません。カレンダーの日付をタップして登録してください。
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 text-xs">
            {requests.map((r) => {
              const meta = REQUEST_TYPE_MAP[r.request_type];
              const st = REQUEST_STATUS_META[r.status];
              return (
                <li
                  key={r.id}
                  onClick={() => openDaySheet(r.target_date)}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 cursor-pointer hover:bg-slate-50 px-2 rounded-lg"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-slate-800">
                      {r.target_date}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-semibold ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                    {r.start_minute !== null && r.end_minute !== null && (
                      <span className="font-mono text-slate-600">
                        ({formatMinute(r.start_minute)}〜{formatMinute(r.end_minute)})
                      </span>
                    )}
                    {r.is_post_deadline_change && (
                      <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-semibold text-purple-800">
                        締切後変更依頼
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 font-medium ${st.badgeClass}`}>
                      {st.label}
                    </span>
                  </div>
                  {r.latest_decision_note && (
                    <div className="w-full text-[11px] text-indigo-700 bg-indigo-50 rounded px-2 py-1">
                      管理者コメント: {r.latest_decision_note}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 日付タップ時のボトムシート／モーダル */}
      {selectedDate && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <div className="font-bold text-slate-900">{selectedDate} の希望入力</div>
                {selectedExisting && (
                  <div className="text-xs text-slate-500">
                    現在の状態: {REQUEST_STATUS_META[selectedExisting.status].label}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedDate(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-2">
                  希望区分を選択
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {REQUEST_TYPE_CATALOG.filter((c) => allowedTypes.includes(c.code)).map(
                    (item) => {
                      const active = requestType === item.code;
                      return (
                        <button
                          key={item.code}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => setRequestType(item.code)}
                          className={`rounded-xl border px-3 py-2.5 text-xs font-semibold text-left transition-all cursor-pointer ${
                            active
                              ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                              : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300"
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              {REQUEST_TYPE_MAP[requestType].requiresTimeWindow && (
                <div className="rounded-xl bg-purple-50 border border-purple-200 p-3 space-y-2">
                  <div className="text-xs font-bold text-purple-900">
                    勤務可能な時間帯を指定（必須）
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="flex-1 rounded-lg border border-purple-300 bg-white px-3 py-2 text-sm"
                    />
                    <span className="text-sm text-purple-800">〜</span>
                    <input
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="flex-1 rounded-lg border border-purple-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  備考（任意）
                </label>
                <textarea
                  rows={2}
                  disabled={!canEdit}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="勤務調整に必要な連絡事項があれば入力（健康状態などの不要な個人情報は記入不要です）"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {canEdit ? (
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  {isPastDeadline ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => saveDayRequest("submit")}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-purple-600 px-4 py-3 text-sm font-bold text-white hover:bg-purple-700 cursor-pointer"
                    >
                      <Send className="h-4 w-4" />
                      管理者へ締切後変更依頼を送信
                    </button>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => saveDayRequest("draft")}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-3 text-sm font-bold text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                      >
                        <Save className="h-4 w-4" />
                        下書き保存
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => saveDayRequest("submit")}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-3 text-sm font-bold text-white hover:bg-indigo-700 cursor-pointer"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        この日で提出
                      </button>
                    </div>
                  )}

                  {selectedExisting && !isPastDeadline && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => deleteDayRequest(selectedExisting.id)}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      この日の希望を取り消す
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-lg bg-slate-100 p-3 text-xs text-slate-600 text-center">
                  締切を過ぎているため変更できません。
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
