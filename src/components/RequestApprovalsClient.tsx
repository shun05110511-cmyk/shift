"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  Edit3,
  RotateCcw,
  ShieldAlert,
  UserPlus,
  X,
  XCircle,
} from "lucide-react";
import {
  PRIORITY_MODE_META,
  REQUEST_STATUS_META,
  REQUEST_TYPE_CATALOG,
  REQUEST_TYPE_MAP,
  type DailyConcentrationSummary,
  type PriorityMode,
  type RequestStatus,
  type RequestType,
} from "@/lib/requests/constants";
import { formatMinute, parseTimeToMinute } from "@/lib/rules/validators";

export interface ApprovalWindowOption {
  id: string;
  target_year: number;
  target_month: number;
  title: string;
  status: string;
}

export interface ApprovalRequestRow {
  id: string;
  request_window_id: string;
  staff_id: string;
  staff_code: string;
  staff_name: string;
  target_date: string;
  request_type: RequestType;
  start_minute: number | null;
  end_minute: number | null;
  priority_mode: PriorityMode;
  status: RequestStatus;
  reason: string;
  is_post_deadline_change: boolean;
  submitted_at: string | null;
  lock_version: number;
  conditionConflicts: string[];
  isConcentratedDay: boolean;
  decisions: {
    id: string;
    action: string;
    new_status: string;
    decision_note: string;
    decided_at: string;
    decided_by_name: string;
  }[];
}

export interface StaffChoice {
  id: string;
  staff_code: string;
  full_name: string;
  employment_status: string;
}

interface Props {
  initialWindows: ApprovalWindowOption[];
  initialWindowId: string | null;
  initialRequests: ApprovalRequestRow[];
  staff: StaffChoice[];
  initialConcentratedDays: DailyConcentrationSummary[];
}

export function RequestApprovalsClient({
  initialWindows,
  initialWindowId,
  initialRequests,
  staff,
  initialConcentratedDays,
}: Props) {
  const [windows] = useState(initialWindows);
  const [windowId, setWindowId] = useState(initialWindowId ?? "");
  const [requests, setRequests] = useState<ApprovalRequestRow[]>(initialRequests);
  const [concentratedDays, setConcentratedDays] = useState(initialConcentratedDays);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [staffFilter, setStaffFilter] = useState<string>("all");
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // 詳細審査モーダル
  const [reviewRow, setReviewRow] = useState<ApprovalRequestRow | null>(null);
  const [reviewAction, setReviewAction] = useState<
    "approve" | "partial_approve" | "return" | "reject" | "modify"
  >("approve");
  const [reviewPriority, setReviewPriority] = useState<PriorityMode>("soft_preferred");
  const [reviewType, setReviewType] = useState<RequestType>("day_off");
  const [reviewNote, setReviewNote] = useState("");

  // 代理入力モーダル
  const [proxyOpen, setProxyOpen] = useState(false);
  const [proxyForm, setProxyForm] = useState({
    staffId: staff[0]?.id ?? "",
    targetDate: "2027-01-10",
    requestType: "day_off" as RequestType,
    startTime: "09:00",
    endTime: "15:00",
    priorityMode: "soft_preferred" as PriorityMode,
    initialStatus: "approved" as "submitted" | "approved",
    reason: "",
    decisionNote: "管理者による代理入力",
  });

  async function reload(winId: string) {
    const res = await fetch(`/api/requests/approvals?windowId=${encodeURIComponent(winId)}`);
    if (res.ok) {
      const data = await res.json();
      setWindowId(data.activeWindowId || winId);
      setRequests(data.requests || []);
      setConcentratedDays(data.concentratedDays || []);
    }
  }

  async function quickDecide(
    row: ApprovalRequestRow,
    action: "approve" | "return" | "reject",
    priorityMode: PriorityMode
  ) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/requests/approvals/${row.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          priorityMode,
          decisionNote:
            action === "approve"
              ? priorityMode === "hard_mandatory"
                ? "必須条件（確定）として承認"
                : "優先希望として承認"
              : "",
          lockVersion: row.lock_version,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "処理に失敗しました。" });
        return;
      }
      setMsg({
        type: "ok",
        text: `${row.staff_name}（${row.target_date}）の希望を更新しました。`,
      });
      await reload(windowId);
    } finally {
      setBusy(false);
    }
  }

  function openReviewModal(row: ApprovalRequestRow) {
    setReviewRow(row);
    setReviewAction("approve");
    setReviewPriority(row.priority_mode);
    setReviewType(row.request_type);
    setReviewNote("");
  }

  async function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewRow) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/requests/approvals/${reviewRow.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: reviewAction,
          priorityMode: reviewPriority,
          requestType: reviewType,
          decisionNote: reviewNote,
          lockVersion: reviewRow.lock_version,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "更新に失敗しました。" });
        return;
      }
      setReviewRow(null);
      setMsg({ type: "ok", text: "審査・修正内容を保存しました。" });
      await reload(windowId);
    } finally {
      setBusy(false);
    }
  }

  async function handleProxySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!windowId) return;
    setBusy(true);
    setMsg(null);
    try {
      const meta = REQUEST_TYPE_MAP[proxyForm.requestType];
      const res = await fetch("/api/requests/proxy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestWindowId: windowId,
          staffId: proxyForm.staffId,
          targetDate: proxyForm.targetDate,
          requestType: proxyForm.requestType,
          startMinute: meta.requiresTimeWindow
            ? parseTimeToMinute(proxyForm.startTime)
            : null,
          endMinute: meta.requiresTimeWindow
            ? parseTimeToMinute(proxyForm.endTime)
            : null,
          priorityMode: proxyForm.priorityMode,
          initialStatus: proxyForm.initialStatus,
          reason: proxyForm.reason,
          decisionNote: proxyForm.decisionNote,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "代理登録に失敗しました。" });
        return;
      }
      setProxyOpen(false);
      setMsg({ type: "ok", text: "スタッフの希望を代理登録しました。" });
      await reload(windowId);
    } finally {
      setBusy(false);
    }
  }

  const filtered = requests.filter((r) => {
    if (statusFilter !== "all" && r.status !== statusFilter) return false;
    if (staffFilter !== "all" && r.staff_id !== staffFilter) return false;
    return true;
  });

  const pendingCount = requests.filter((r) => r.status === "submitted").length;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs text-indigo-900 flex items-start gap-2.5">
        <ShieldAlert className="h-4 w-4 text-indigo-600 shrink-0 mt-0.5" />
        <div>
          <strong>承認と強制力の区別（重要）：</strong>
          未承認（提出済み・下書き・差戻し・却下）の希望はシフト自動作成時に確定休暇として扱われません。承認時は「<strong>必ず守る条件（確定勤務不可・承認済み有休）</strong>」か「<strong>可能な限り優先する希望</strong>」かを確認・選択してください。
        </div>
      </div>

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

      {concentratedDays.length > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex flex-wrap items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <strong>希望休集中日:</strong>
          {concentratedDays.map((d) => (
            <span
              key={d.date}
              className="rounded bg-white border border-rose-200 px-2 py-0.5 font-mono"
            >
              {d.date}（{d.offCount}名）
            </span>
          ))}
        </div>
      )}

      {/* ツールバー */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={windowId}
            onChange={(e) => reload(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white font-medium"
          >
            {windows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.target_year}年{w.target_month}月 — {w.title}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="all">全状態 ({requests.length})</option>
            <option value="submitted">承認待ち ({pendingCount})</option>
            <option value="approved">承認済み</option>
            <option value="partially_approved">一部承認</option>
            <option value="returned">差戻し</option>
            <option value="rejected">却下</option>
            <option value="draft">下書き</option>
          </select>

          <select
            value={staffFilter}
            onChange={(e) => setStaffFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="all">全スタッフ</option>
            {staff.map((st) => (
              <option key={st.id} value={st.id}>
                {st.full_name}（{st.staff_code}）
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          disabled={!windowId}
          onClick={() => setProxyOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer shrink-0 disabled:opacity-50"
        >
          <UserPlus className="h-4 w-4" />
          スタッフ代理入力
        </button>
      </div>

      {/* 希望一覧テーブル */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold">
              <tr>
                <th className="px-3 py-3 text-left">日付 / スタッフ</th>
                <th className="px-3 py-3 text-left">希望区分・強制力</th>
                <th className="px-3 py-3 text-left">状態</th>
                <th className="px-3 py-3 text-left">備考・矛盾チェック</th>
                <th className="px-3 py-3 text-right">審査操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((r) => {
                const tMeta = REQUEST_TYPE_MAP[r.request_type];
                const sMeta = REQUEST_STATUS_META[r.status];
                const pMeta = PRIORITY_MODE_META[r.priority_mode];
                return (
                  <tr key={r.id} className={r.status === "submitted" ? "bg-amber-50/30" : ""}>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-900">
                        {r.target_date}
                        {r.isConcentratedDay && (
                          <span className="ml-1.5 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] text-white">
                            集中日
                          </span>
                        )}
                      </div>
                      <div className="text-slate-700 font-medium mt-0.5">
                        {r.staff_name}{" "}
                        <span className="text-slate-400 font-mono">({r.staff_code})</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 font-semibold ${tMeta.badgeClass}`}
                        >
                          {tMeta.label}
                        </span>
                        {r.start_minute !== null && r.end_minute !== null && (
                          <span className="font-mono text-slate-600">
                            {formatMinute(r.start_minute)}〜{formatMinute(r.end_minute)}
                          </span>
                        )}
                      </div>
                      <div>
                        <span
                          className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${pMeta.badgeClass}`}
                        >
                          {pMeta.label}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap space-y-1">
                      <div>
                        <span className={`rounded-full px-2 py-0.5 font-medium ${sMeta.badgeClass}`}>
                          {sMeta.label}
                        </span>
                      </div>
                      {r.is_post_deadline_change && (
                        <span className="inline-block rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-semibold text-purple-800">
                          締切後変更依頼
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 max-w-xs space-y-1">
                      {r.reason && (
                        <div className="text-slate-700">備考: {r.reason}</div>
                      )}
                      {r.conditionConflicts.map((c, i) => (
                        <div
                          key={i}
                          className="rounded bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] text-amber-900"
                        >
                          ⚠ {c}
                        </div>
                      ))}
                      {r.decisions.length > 0 && (
                        <div className="text-[11px] text-slate-400">
                          最終履歴: {r.decisions[0].decided_by_name}（
                          {r.decisions[0].decision_note || r.decisions[0].action}）
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex flex-wrap justify-end gap-1">
                        {r.status === "submitted" && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => quickDecide(r, "approve", r.priority_mode)}
                              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-white font-semibold hover:bg-emerald-700 cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                              承認
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => quickDecide(r, "return", r.priority_mode)}
                              className="inline-flex items-center gap-1 rounded border border-orange-300 bg-orange-50 px-2 py-1 text-orange-800 hover:bg-orange-100 cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" />
                              差戻し
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => quickDecide(r, "reject", r.priority_mode)}
                              className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-1 text-rose-800 hover:bg-rose-100 cursor-pointer"
                            >
                              <XCircle className="h-3 w-3" />
                              却下
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => openReviewModal(r)}
                          className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                        >
                          <Edit3 className="h-3 w-3" />
                          詳細・修正
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    条件に一致する希望申請はありません。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 詳細審査・強制力変更・修正モーダル */}
      {reviewRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-bold text-slate-900">
                希望審査・修正（{reviewRow.staff_name} / {reviewRow.target_date}）
              </h3>
              <button
                type="button"
                onClick={() => setReviewRow(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleReviewSubmit} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">審査アクション</label>
                  <select
                    value={reviewAction}
                    onChange={(e) =>
                      setReviewAction(
                        e.target.value as
                          | "approve"
                          | "partial_approve"
                          | "return"
                          | "reject"
                          | "modify"
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="approve">承認</option>
                    <option value="partial_approve">一部承認</option>
                    <option value="return">差戻し（本人再提出）</option>
                    <option value="reject">却下</option>
                    <option value="modify">状態維持のまま修正</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    シフト作成時の強制力
                  </label>
                  <select
                    value={reviewPriority}
                    onChange={(e) => setReviewPriority(e.target.value as PriorityMode)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="soft_preferred">可能な限り優先（通常希望）</option>
                    <option value="hard_mandatory">必ず守る条件（確定休暇・勤務不可）</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">希望区分（修正可）</label>
                <select
                  value={reviewType}
                  onChange={(e) => setReviewType(e.target.value as RequestType)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {REQUEST_TYPE_CATALOG.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  審査コメント（スタッフ本人へ表示されます）
                </label>
                <textarea
                  rows={2}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="例: 有給休暇として確定承認しました / 午後は人数不足のためAMのみ承認します"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {reviewRow.decisions.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <div className="font-bold text-slate-700">過去の審査履歴</div>
                  {reviewRow.decisions.map((d) => (
                    <div key={d.id} className="text-[11px] text-slate-600">
                      ・{d.decided_by_name}: {d.action} → {d.new_status}
                      {d.decision_note ? `（${d.decision_note}）` : ""}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setReviewRow(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  決定を保存
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* スタッフ代理希望入力モーダル */}
      {proxyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-bold text-slate-900">スタッフ代理希望登録</h3>
              <button
                type="button"
                onClick={() => setProxyOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleProxySubmit} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">対象スタッフ</label>
                  <select
                    value={proxyForm.staffId}
                    onChange={(e) => setProxyForm({ ...proxyForm, staffId: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    {staff.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.full_name}（{st.staff_code}）
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">対象日付</label>
                  <input
                    type="date"
                    required
                    value={proxyForm.targetDate}
                    onChange={(e) => setProxyForm({ ...proxyForm, targetDate: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">希望区分</label>
                  <select
                    value={proxyForm.requestType}
                    onChange={(e) => {
                      const rt = e.target.value as RequestType;
                      setProxyForm({
                        ...proxyForm,
                        requestType: rt,
                        priorityMode: REQUEST_TYPE_MAP[rt].defaultPriorityMode,
                      });
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    {REQUEST_TYPE_CATALOG.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">強制力</label>
                  <select
                    value={proxyForm.priorityMode}
                    onChange={(e) =>
                      setProxyForm({ ...proxyForm, priorityMode: e.target.value as PriorityMode })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="soft_preferred">可能な限り優先</option>
                    <option value="hard_mandatory">必ず守る条件（必須）</option>
                  </select>
                </div>
              </div>

              {REQUEST_TYPE_MAP[proxyForm.requestType].requiresTimeWindow && (
                <div className="flex items-center gap-2">
                  <input
                    type="time"
                    value={proxyForm.startTime}
                    onChange={(e) => setProxyForm({ ...proxyForm, startTime: e.target.value })}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <span>〜</span>
                  <input
                    type="time"
                    value={proxyForm.endTime}
                    onChange={(e) => setProxyForm({ ...proxyForm, endTime: e.target.value })}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">登録時の状態</label>
                <select
                  value={proxyForm.initialStatus}
                  onChange={(e) =>
                    setProxyForm({
                      ...proxyForm,
                      initialStatus: e.target.value as "submitted" | "approved",
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="approved">承認済みとして登録</option>
                  <option value="submitted">提出済み（未承認）として登録</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">備考</label>
                <input
                  value={proxyForm.reason}
                  onChange={(e) => setProxyForm({ ...proxyForm, reason: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setProxyOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  代理登録する
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
