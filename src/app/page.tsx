import React from "react";
import Link from "next/link";
import {
  CalendarCheck,
  Database,
  ShieldCheck,
  Tag,
  Users,
  CheckCircle2,
  Clock,
  ArrowRight,
  Activity,
} from "lucide-react";
import { getStore } from "@/lib/db/store";
import { getAuthMode } from "@/lib/auth/session";
import { requirePageUser } from "@/lib/auth/page-guard";
import { hasPermission } from "@/lib/auth/permissions";
import { AppShell } from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await requirePageUser();
  const store = await getStore();
  const authMode = getAuthMode();

  const canReadStaff = hasPermission(user.permissions, "staff:read");
  const canReadRules = hasPermission(user.permissions, "rules:read");
  const canReadAudit = hasPermission(user.permissions, "audit:read");
  const canManageRoles = hasPermission(user.permissions, "roles:manage");

  const { activeStaff, leaveStaff, retiredStaff, attendanceTypeCount, auditLogs } =
    await store.read((r) => {
      let active = 0;
      let leave = 0;
      let retired = 0;
      if (canReadStaff) {
        for (const s of r.filter<{ organization_id: string; employment_status: string }>(
          "staff",
          (row) => row.organization_id === user.organizationId
        )) {
          if (s.employment_status === "active") active++;
          else if (s.employment_status === "leave") leave++;
          else if (s.employment_status === "retired") retired++;
        }
      }

      const attCount =
        canReadRules && user.worksiteId
          ? r.filter<{ worksite_id: string; is_active?: boolean }>(
              "attendance_types",
              (row) => row.worksite_id === user.worksiteId && row.is_active !== false
            ).length
          : 0;

      const logs: {
        id: string;
        action: string;
        summary: string;
        created_at: string;
        actor_name: string | null;
      }[] = canReadAudit
        ? r
            .filter<{
              id: string;
              organization_id: string;
              actor_user_id?: string | null;
              action: string;
              summary: string;
              created_at?: string;
            }>("audit_logs", (row) => row.organization_id === user.organizationId)
            .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))
            .slice(0, 8)
            .map((a) => {
              const actor = a.actor_user_id
                ? r.byId<{ display_name: string }>("app_users", a.actor_user_id)
                : undefined;
              return {
                id: a.id,
                action: a.action,
                summary: a.summary,
                created_at: String(a.created_at ?? ""),
                actor_name: actor?.display_name ?? null,
              };
            })
        : [];

      return {
        activeStaff: active,
        leaveStaff: leave,
        retiredStaff: retired,
        attendanceTypeCount: attCount,
        auditLogs: logs,
      };
    });

  const totalTables = store.tableCount;

  const phases = [
    { no: 0, name: "全体設計・仕様書作成（6文書）", status: "done" },
    { no: 1, name: "基本システム・DB29テーブル・認証・権限・架空スタッフ", status: "done" },
    { no: 2, name: "スタッフ完全CRUD・勤務区分・共通/曜日/個別ルール設定", status: "done" },
    { no: 3, name: "希望受付期間・スマホ希望申請・管理者承認", status: "done" },
    { no: 4, name: "講座・研修・出勤扱い等の特別予定管理", status: "done" },
    { no: 5, name: "月間シフト表（手動編集・固定・履歴・人数検証）", status: "done" },
    { no: 6, name: "OR-Tools CP-SAT シフト自動作成・部分再計算", status: "done" },
    { no: 7, name: "Excel出力（4シート・A3/A4横・プレビュー）", status: "done" },
    { no: 8, name: "総合テスト（必須28項目）・操作マニュアル", status: "done" },
  ];

  return (
    <AppShell
      user={user}
      pageTitle="ダッシュボード"
      pageSubtitle={`${user.organizationName} / ${user.worksiteName ?? "拠点未設定"}`}
    >
      <div className="space-y-6">
        {/* ウェルカム＆環境状態 */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              こんにちは、{user.displayName} さん
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              現在のロールは <strong>{user.roleName}</strong>（付与権限{" "}
              {user.permissions.length} 項目）です。
              {user.roleCode === "staff"
                ? " 自分の希望申請および公開されたシフトの確認ができます。"
                : " 左メニューから各管理・設定画面へ移動できます。"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-emerald-800 font-medium">
              <Database className="h-3.5 w-3.5" />
              DB:{" "}
              {store.driver === "firestore"
                ? `Firebase Firestore (${totalTables}コレクション)`
                : `ローカル JSON / メモリ (${totalTables}コレクション)`}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 border border-indigo-200 px-3 py-1 text-indigo-800 font-medium">
              <ShieldCheck className="h-3.5 w-3.5" />
              認証: {authMode.provider === "supabase" ? "Supabase Auth" : "ローカル署名セッション"}
            </span>
          </div>
        </div>

        {/* 権限別KPIカード */}
        {canReadStaff ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Link
              href="/staff"
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm hover:border-indigo-300 transition-colors"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  在籍中スタッフ
                </span>
                <Users className="h-4 w-4 text-indigo-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">
                {activeStaff}
                <span className="ml-1 text-sm font-normal text-slate-500">名</span>
              </div>
              <div className="mt-1 text-xs text-slate-500">
                休職 {leaveStaff}名 / 退職済み {retiredStaff}名
              </div>
            </Link>

            <Link
              href="/settings/attendance-types"
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm hover:border-indigo-300 transition-colors"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  有効な勤務区分
                </span>
                <Tag className="h-4 w-4 text-teal-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">
                {attendanceTypeCount}
                <span className="ml-1 text-sm font-normal text-slate-500">区分</span>
              </div>
              <div className="mt-1 text-xs text-slate-500">
                現場人数・勤務日数を独立管理
              </div>
            </Link>

            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  DBスキーマ構築
                </span>
                <Database className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">
                {totalTables}
                <span className="ml-1 text-sm font-normal text-slate-500">
                  / 29 テーブル
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-500">
                PostgreSQL 15+ 準拠DDL適用済み
              </div>
            </div>

            {canManageRoles ? (
              <Link
                href="/admin/roles"
                className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm hover:border-indigo-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">
                    権限・アカウント管理
                  </span>
                  <ShieldCheck className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="mt-2 text-base font-bold text-indigo-700 flex items-center gap-1">
                  シフト担当者の権限設定
                  <ArrowRight className="h-4 w-4" />
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  ロール別権限をリアルタイム変更
                </div>
              </Link>
            ) : (
              <Link
                href="/my-requests"
                className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm hover:border-indigo-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">
                    自分の希望申請
                  </span>
                  <CalendarCheck className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="mt-2 text-base font-bold text-indigo-700 flex items-center gap-1">
                  希望申請画面を開く
                  <ArrowRight className="h-4 w-4" />
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  希望休・勤務希望をカレンダーから入力・提出
                </div>
              </Link>
            )}
          </div>
        ) : (
          /* スタッフ本人向けモバイル最適化カード */
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Link
              href="/my-requests"
              className="bg-white rounded-xl border border-indigo-200 p-5 shadow-sm hover:bg-indigo-50/40 transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-lg bg-indigo-100 text-indigo-700">
                  <CalendarCheck className="h-5 w-5" />
                </div>
                <div>
                  <div className="font-bold text-slate-900">希望休・勤務希望を申請</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    スマホカレンダーから希望を入力・提出
                  </div>
                </div>
              </div>
            </Link>
            <Link
              href="/my-shift"
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm hover:border-indigo-300 transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-lg bg-teal-100 text-teal-700">
                  <Users className="h-5 w-5" />
                </div>
                <div>
                  <div className="font-bold text-slate-900">公開された自分のシフト確認</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    確定・公開済みの月間シフトを確認
                  </div>
                </div>
              </div>
            </Link>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 開発フェーズ進捗 */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900 mb-3">
              段階的開発ロードマップ（フェーズ0〜8）
            </h3>
            <ul className="space-y-2">
              {phases.map((p) => (
                <li
                  key={p.no}
                  className="flex items-center justify-between gap-3 text-sm py-1.5 border-b border-slate-100 last:border-0"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {p.status === "done" ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    ) : (
                      <Clock
                        className={`h-4 w-4 shrink-0 ${
                          p.status === "next" ? "text-indigo-500" : "text-slate-300"
                        }`}
                      />
                    )}
                    <span
                      className={`truncate ${
                        p.status === "done"
                          ? "text-slate-900 font-medium"
                          : "text-slate-600"
                      }`}
                    >
                      Phase {p.no}: {p.name}
                    </span>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      p.status === "done"
                        ? "bg-emerald-100 text-emerald-800"
                        : p.status === "next"
                          ? "bg-indigo-100 text-indigo-800"
                          : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {p.status === "done"
                      ? "完了"
                      : p.status === "next"
                        ? "次フェーズ"
                        : "予定"}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* 監査ログ or スタッフプライバシー説明 */}
          {canReadAudit ? (
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Activity className="h-4 w-4 text-indigo-600" />
                  最近の操作・監査ログ
                </h3>
                <span className="text-xs text-slate-400">最新8件</span>
              </div>
              {auditLogs.length === 0 ? (
                <p className="text-sm text-slate-500">まだ操作履歴がありません。</p>
              ) : (
                <ul className="space-y-2.5">
                  {auditLogs.map((log) => (
                    <li
                      key={log.id}
                      className="text-xs border-b border-slate-100 pb-2 last:border-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                          {log.action}
                        </span>
                        <span className="text-slate-400">
                          {new Date(log.created_at).toLocaleString("ja-JP", {
                            timeZone: "Asia/Tokyo",
                          })}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-700">{log.summary}</p>
                      {log.actor_name && (
                        <p className="text-[11px] text-slate-400">
                          実行者: {log.actor_name}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900 mb-2">
                プライバシーと権限について
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                本システムでは，他のスタッフの希望理由・個人契約条件・勤務制限などの個人情報はサーバー側で閲覧制限されています。
              </p>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                ご自身のスタッフID:{" "}
                <span className="font-mono font-semibold text-slate-800">
                  {user.staffCode ?? "未紐付け"}
                </span>
              </p>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
