import React from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { getCurrentSessionUser, type SessionUser } from "./session";
import { hasPermission, type PermissionKey } from "./permissions";
import { AppShell } from "@/components/AppShell";

export async function requirePageUser(): Promise<SessionUser> {
  const user = await getCurrentSessionUser();
  if (!user) {
    redirect("/login");
  }
  return user;
}

export function renderAccessDenied(
  user: SessionUser,
  pageTitle: string,
  requiredPermission: PermissionKey
): React.ReactNode {
  return (
    <AppShell user={user} pageTitle={pageTitle}>
      <div className="max-w-xl mx-auto mt-10 bg-white rounded-xl border border-rose-200 p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-rose-50 text-rose-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              この画面へのアクセス権限がありません
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              現在のアカウント（ロール：{user.roleName}）には必要な権限（
              <code className="px-1.5 py-0.5 rounded bg-slate-100 text-xs">
                {requiredPermission}
              </code>
              ）が付与されていません。必要な場合は管理者に権限設定の確認を依頼してください。
            </p>
            <div className="mt-4">
              <Link
                href="/"
                className="inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                ダッシュボードに戻る
              </Link>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}

export function checkPagePermission(
  user: SessionUser,
  requiredPermission: PermissionKey
): boolean {
  return hasPermission(user.permissions, requiredPermission);
}
