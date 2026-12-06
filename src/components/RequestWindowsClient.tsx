"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  Plus,
  Unlock,
  Users,
  X,
} from "lucide-react";
import {
  REQUEST_TYPE_CATALOG,
  REQUEST_TYPES,
  type DailyConcentrationSummary,
  type RequestType,
} from "@/lib/requests/constants";

export interface RequestWindowRow {
  id: string;
  target_year: number;
  target_month: number;
  title: string;
  open_at: string;
  close_at: string;
  target_staff_ids: string[];
  max_day_off_requests: number | null;
  allowed_request_types: RequestType[];
  allow_post_deadline_change_request: boolean;
  unsubmitted_policy: "warn_and_allow" | "block_generation";
  status: "draft" | "open" | "closed";
}

export interface WindowSummary {
  windowId: string;
  targetStaffCount: number;
  submittedStaffCount: number;
  draftStaffCount: number;
  unsubmittedStaffCount: number;
  pendingApprovalCount: number;
  postDeadlineChangeCount: number;
  staffStatuses: {
    staffId: string;
    staffCode: string;
    fullName: string;
    department: string;
    submissionState: "submitted" | "draft" | "unsubmitted";
    totalRequests: number;
    pendingCount: number;
    approvedCount: number;
  }[];
  dailyConcentration: DailyConcentrationSummary[];
  concentratedDays: DailyConcentrationSummary[];
}

interface Props {
  initialWindows: RequestWindowRow[];
  initialSummary: WindowSummary | null;
  canApprove: boolean;
}

const WIN_STATUS_META: Record<
  RequestWindowRow["status"],
  { label: string; cls: string }
> = {
  draft: { label: "準備中（非公開）", cls: "bg-slate-200 text-slate-700" },
  open: { label: "受付中", cls: "bg-emerald-100 text-emerald-800" },
  closed: { label: "締切済み", cls: "bg-rose-100 text-rose-800" },
};

export function RequestWindowsClient({
  initialWindows,
  initialSummary,
  canApprove,
}: Props) {
  const [windows, setWindows] = useState<RequestWindowRow[]>(initialWindows);
  const [selectedId, setSelectedId] = useState<string>(initialWindows[0]?.id ?? "");
  const [summary, setSummary] = useState<WindowSummary | null>(initialSummary);
  const [createOpen, setCreateOpen] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    targetYear: 2027,
    targetMonth: 2,
    title: "2027年2月 シフト希望受付",
    openAt: "2027-01-05T09:00",
    closeAt: "2027-01-20T18:00",
    maxDayOffRequests: "4",
    allowedRequestTypes: [...REQUEST_TYPES] as RequestType[],
    allowPostDeadlineChangeRequest: true,
    unsubmittedPolicy: "warn_and_allow" as "warn_and_allow" | "block_generation",
    status: "open" as "draft" | "open" | "closed",
  });

  const activeWindow = windows.find((w) => w.id === selectedId) ?? windows[0] ?? null;

  async function loadWindow(winId?: string) {
    const q = winId ? `?windowId=${encodeURIComponent(winId)}` : "";
    const res = await fetch(`/api/requests/windows${q}`);
    if (res.ok) {
      const data = await res.json();
      setWindows(data.windows || []);
      setSummary(data.summary || null);
      if (winId) setSelectedId(winId);
      else if (data.windows?.[0]) setSelectedId(data.windows[0].id);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch("/api/requests/windows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetYear: Number(form.targetYear),
          targetMonth: Number(form.targetMonth),
          title: form.title,
          openAt: new Date(form.openAt).toISOString(),
          closeAt: new Date(form.closeAt).toISOString(),
          maxDayOffRequests: form.maxDayOffRequests.trim()
            ? Number(form.maxDayOffRequests)
            : null,
          allowedRequestTypes: form.allowedRequestTypes,
          allowPostDeadlineChangeRequest: form.allowPostDeadlineChangeRequest,
          unsubmittedPolicy: form.unsubmittedPolicy,
          status: form.status,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "作成に失敗しました。" });
        return;
      }
      setCreateOpen(false);
      setMsg({ type: "ok", text: `希望受付期間「${form.title}」を作成しました。` });
      await loadWindow(data.id);
    } finally {
      setBusy(false);
    }
  }

  async function updateWindowStatus(
    win: RequestWindowRow,
    nextStatus: RequestWindowRow["status"]
  ) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/requests/windows/${win.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "状態変更に失敗しました。" });
        return;
      }
      setMsg({
        type: "ok",
        text: `受付状態を「${WIN_STATUS_META[nextStatus].label}」に変更しました。`,
      });
      await loadWindow(win.id);
    } finally {
      setBusy(false);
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

      {/* 受付期間選択＆作成バー */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Calendar className="h-5 w-5 text-indigo-600" />
          <select
            value={activeWindow?.id ?? ""}
            onChange={(e) => loadWindow(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white font-medium"
          >
            {windows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.target_year}年{w.target_month}月 — {w.title}（{WIN_STATUS_META[w.status].label}）
              </option>
            ))}
            {windows.length === 0 && <option value="">受付期間がありません</option>}
          </select>

          {activeWindow && (
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                WIN_STATUS_META[activeWindow.status].cls
              }`}
            >
              {WIN_STATUS_META[activeWindow.status].label}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canApprove && activeWindow && activeWindow.status !== "open" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => updateWindowStatus(activeWindow, "open")}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
            >
              <Unlock className="h-3.5 w-3.5" />
              受付開始にする
            </button>
          )}
          {canApprove && activeWindow && activeWindow.status === "open" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => updateWindowStatus(activeWindow, "closed")}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" />
              受付を締め切る
            </button>
          )}
          {canApprove && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              新規受付期間を作成
            </button>
          )}
        </div>
      </div>

      {activeWindow && summary && (
        <>
          {/* 受付条件メタ情報 */}
          <div className="bg-slate-50 rounded-xl border border-slate-200 px-4 py-3 text-xs text-slate-700 flex flex-wrap gap-x-6 gap-y-1.5">
            <span>
              受付期間:{" "}
              <strong className="font-mono">
                {new Date(activeWindow.open_at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })} 〜{" "}
                {new Date(activeWindow.close_at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}
              </strong>
            </span>
            <span>
              希望休上限:{" "}
              <strong>
                {activeWindow.max_day_off_requests !== null
                  ? `月 ${activeWindow.max_day_off_requests} 件まで`
                  : "上限なし"}
              </strong>
            </span>
            <span>
              締切後変更依頼:{" "}
              <strong>
                {activeWindow.allow_post_deadline_change_request ? "受付可（履歴記録）" : "不可"}
              </strong>
            </span>
            <span>
              未提出者扱い:{" "}
              <strong>
                {activeWindow.unsubmitted_policy === "block_generation"
                  ? "未提出者がいる場合は自動作成をブロック"
                  : "警告表示して続行可能"}
              </strong>
            </span>
          </div>

          {/* KPIカード */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">提出済みスタッフ</div>
              <div className="mt-1 text-2xl font-bold text-emerald-700">
                {summary.submittedStaffCount}
                <span className="text-xs font-normal text-slate-500 ml-1">
                  / {summary.targetStaffCount}名
                </span>
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">下書き保存中</div>
              <div className="mt-1 text-2xl font-bold text-slate-700">
                {summary.draftStaffCount}
                <span className="text-xs font-normal text-slate-500 ml-1">名</span>
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">未入力（未提出）</div>
              <div className="mt-1 text-2xl font-bold text-amber-600">
                {summary.unsubmittedStaffCount}
                <span className="text-xs font-normal text-slate-500 ml-1">名</span>
              </div>
            </div>
            <Link
              href={`/requests/approvals?windowId=${activeWindow.id}`}
              className="bg-white rounded-xl border border-indigo-200 p-4 shadow-sm hover:bg-indigo-50/40"
            >
              <div className="text-xs text-indigo-700 font-medium flex items-center justify-between">
                承認待ち件数
                <ArrowRight className="h-3.5 w-3.5" />
              </div>
              <div className="mt-1 text-2xl font-bold text-indigo-700">
                {summary.pendingApprovalCount}
                <span className="text-xs font-normal text-slate-500 ml-1">件</span>
              </div>
            </Link>
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="text-xs text-slate-500">希望休集中日</div>
              <div className="mt-1 text-2xl font-bold text-rose-600">
                {summary.concentratedDays.length}
                <span className="text-xs font-normal text-slate-500 ml-1">日</span>
              </div>
            </div>
          </div>

          {/* 希望休集中日の警告カード */}
          {summary.concentratedDays.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 space-y-2">
              <div className="text-sm font-bold text-rose-900 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                希望休・勤務不可が集中している日があります
              </div>
              <div className="flex flex-wrap gap-2">
                {summary.concentratedDays.map((d) => (
                  <div
                    key={d.date}
                    className="rounded-lg bg-white border border-rose-200 px-3 py-1.5 text-xs text-rose-900"
                  >
                    <strong className="font-mono">{d.date}</strong>：休み系{" "}
                    <strong>{d.offCount}名</strong>（{d.offStaffNames.join("・")}）
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* スタッフ別提出状況 */}
            <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Users className="h-4 w-4 text-indigo-600" />
                  スタッフ別 提出状況
                </h2>
                <Link
                  href={`/requests/approvals?windowId=${activeWindow.id}`}
                  className="text-xs text-indigo-600 hover:underline font-medium"
                >
                  希望承認画面へ →
                </Link>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-3 py-2.5 text-left">スタッフ</th>
                      <th className="px-3 py-2.5 text-center">提出状態</th>
                      <th className="px-3 py-2.5 text-center">申請件数</th>
                      <th className="px-3 py-2.5 text-center">承認待ち / 承認済</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.staffStatuses.map((st) => (
                      <tr key={st.staffId}>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-slate-900">{st.fullName}</div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            {st.staffCode} / {st.department}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-center">
                          {st.submissionState === "submitted" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800">
                              <CheckCircle2 className="h-3 w-3" />
                              提出済み
                            </span>
                          ) : st.submissionState === "draft" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2 py-0.5 font-medium text-slate-700">
                              <Clock className="h-3 w-3" />
                              下書き保存
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
                              未提出
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center font-mono">{st.totalRequests}件</td>
                        <td className="px-3 py-2 text-center font-mono">
                          <span className={st.pendingCount > 0 ? "text-amber-700 font-bold" : ""}>
                            {st.pendingCount}
                          </span>{" "}
                          / <span className="text-emerald-700">{st.approvedCount}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 日付別希望人数 */}
            <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200">
                <h2 className="text-sm font-bold text-slate-900">
                  日付別 希望人数一覧（下書き・却下除く）
                </h2>
              </div>
              <div className="overflow-x-auto max-h-[420px]">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-semibold sticky top-0">
                    <tr>
                      <th className="px-3 py-2.5 text-left">日付</th>
                      <th className="px-3 py-2.5 text-center">休み系</th>
                      <th className="px-3 py-2.5 text-center">出勤希望</th>
                      <th className="px-3 py-2.5 text-center">時間帯制限</th>
                      <th className="px-3 py-2.5 text-left">休み希望者</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.dailyConcentration.map((d) => (
                      <tr key={d.date} className={d.isConcentrated ? "bg-rose-50/70" : ""}>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                          {d.date}
                          {d.isConcentrated && (
                            <span className="ml-1.5 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] text-white">
                              集中
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-bold text-rose-700">
                          {d.offCount}
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-sky-700">
                          {d.workPreferCount}
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-orange-700">
                          {d.partialCount}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {d.offStaffNames.join("・") || "—"}
                        </td>
                      </tr>
                    ))}
                    {summary.dailyConcentration.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                          まだ提出された希望がありません。
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}

      {/* 新規受付期間作成モーダル */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-bold text-slate-900">希望受付期間を新規作成</h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">対象年</label>
                  <input
                    type="number"
                    min={2020}
                    max={2100}
                    required
                    value={form.targetYear}
                    onChange={(e) => setForm({ ...form, targetYear: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">対象月</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    required
                    value={form.targetMonth}
                    onChange={(e) => setForm({ ...form, targetMonth: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    希望休上限（空欄＝無制限）
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={31}
                    value={form.maxDayOffRequests}
                    onChange={(e) => setForm({ ...form, maxDayOffRequests: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">受付タイトル</label>
                <input
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">受付開始日時</label>
                  <input
                    type="datetime-local"
                    required
                    value={form.openAt}
                    onChange={(e) => setForm({ ...form, openAt: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">受付締切日時</label>
                  <input
                    type="datetime-local"
                    required
                    value={form.closeAt}
                    onChange={(e) => setForm({ ...form, closeAt: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">初期公開状態</label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value as RequestWindowRow["status"] })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="open">受付中（スタッフへ公開）</option>
                    <option value="draft">準備中（非公開）</option>
                    <option value="closed">締切済み</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    未提出者がいる場合の扱い
                  </label>
                  <select
                    value={form.unsubmittedPolicy}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        unsubmittedPolicy: e.target.value as
                          | "warn_and_allow"
                          | "block_generation",
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="warn_and_allow">警告表示して続行可能</option>
                    <option value="block_generation">自動作成をブロック</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.allowPostDeadlineChangeRequest}
                  onChange={(e) =>
                    setForm({ ...form, allowPostDeadlineChangeRequest: e.target.checked })
                  }
                />
                締切後の変更を「管理者への変更依頼（履歴保存）」として受け付ける
              </label>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  申請を許可する希望区分
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {REQUEST_TYPE_CATALOG.map((item) => {
                    const on = form.allowedRequestTypes.includes(item.code);
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            allowedRequestTypes: on
                              ? prev.allowedRequestTypes.filter((x) => x !== item.code)
                              : [...prev.allowedRequestTypes, item.code],
                          }))
                        }
                        className={`rounded-full border px-2.5 py-1 cursor-pointer ${
                          on
                            ? "bg-indigo-600 text-white border-indigo-600"
                            : "bg-white text-slate-600 border-slate-300"
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  {busy ? "作成中..." : "作成する"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
