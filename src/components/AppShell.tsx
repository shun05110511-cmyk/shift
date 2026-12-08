"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CheckSquare,
  Clock,
  FileSpreadsheet,
  GraduationCap,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  Sliders,
  Sparkles,
  Tag,
  UserCog,
  Users,
  X,
} from "lucide-react";
import type { SessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { NAV_ITEMS, type NavItem } from "@/lib/navigation";

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  "my-requests": CalendarCheck,
  "my-shift": CalendarDays,
  staff: Users,
  "attendance-types": Tag,
  templates: Clock,
  "common-rules": Sliders,
  "day-time-rules": CalendarClock,
  "staff-rules": UserCog,
  "request-windows": CalendarDays,
  "request-approvals": CheckSquare,
  events: GraduationCap,
  "schedule-generate": Sparkles,
  "schedule-editor": CalendarDays,
  "staffing-check": Users,
  "schedule-history": History,
  "schedule-export": FileSpreadsheet,
  "admin-roles": ShieldCheck,
};

interface AppShellProps {
  user: SessionUser;
  pageTitle: string;
  pageSubtitle?: string;
  children: React.ReactNode;
}

export function AppShell({
  user,
  pageTitle,
  pageSubtitle,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const visibleItems = NAV_ITEMS.filter(
    (item) =>
      !item.requiredPermission ||
      hasPermission(user.permissions, item.requiredPermission)
  );

  const grouped = visibleItems.reduce<Record<string, NavItem[]>>((acc, item) => {
    if (!acc[item.category]) acc[item.category] = [];
    acc[item.category].push(item);
    return acc;
  }, {});

  const mobileTabs = visibleItems.filter((item) => item.mobilePrimary);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  const roleBadgeClass =
    user.roleCode === "admin"
      ? "bg-indigo-100 text-indigo-800 border-indigo-200"
      : user.roleCode === "shift_manager"
        ? "bg-teal-100 text-teal-800 border-teal-200"
        : "bg-slate-100 text-slate-700 border-slate-200";

  const renderSidebarLinks = () => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
      {Object.entries(grouped).map(([category, items]) => (
        <div key={category}>
          <div className="px-3 mb-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
            {category}
          </div>
          <ul className="space-y-0.5">
            {items.map((item) => {
              const Icon = ICON_MAP[item.id] ?? LayoutDashboard;
              const active = pathname === item.href;
              return (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors ${
                      active
                        ? "bg-indigo-600 text-white font-medium shadow-sm"
                        : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-white" : "text-slate-400"
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.phase > 5 && (
                      <span
                        className={`ml-2 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          active
                            ? "bg-indigo-500 text-indigo-100"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        P{item.phase}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* PC 固定サイドバー */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="h-16 flex items-center gap-2.5 px-5 border-b border-slate-200">
          <div className="h-9 w-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold text-sm shadow-sm">
            SF
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 truncate">
              シフト自動管理
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              {user.worksiteName || user.organizationName}
            </div>
          </div>
        </div>
        {renderSidebarLinks()}
        <div className="p-3 border-t border-slate-200 bg-slate-50/70">
          <div className="text-xs font-medium text-slate-800 truncate">
            {user.displayName}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${roleBadgeClass}`}
            >
              {user.roleName}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-rose-600 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              ログアウト
            </button>
          </div>
        </div>
      </aside>

      {/* モバイルドロワー */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative flex flex-col w-72 max-w-[85vw] bg-white h-full shadow-xl z-10">
            <div className="h-14 flex items-center justify-between px-4 border-b border-slate-200">
              <span className="font-bold text-sm text-slate-900">
                メニュー
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="メニューを閉じる"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderSidebarLinks()}
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-4 w-4" />
                ログアウト
              </button>
            </div>
          </div>
        </div>
      )}

      {/* メインコンテンツ領域 */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64 pb-16 lg:pb-0">
        <header className="sticky top-0 z-20 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100"
              aria-label="メニューを開く"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                {pageTitle}
              </h1>
              {pageSubtitle && (
                <p className="text-xs text-slate-500 truncate hidden sm:block">
                  {pageSubtitle}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${roleBadgeClass}`}
            >
              {user.roleName}
            </span>
            <span className="hidden md:inline text-sm text-slate-700 font-medium">
              {user.displayName}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="lg:hidden p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              aria-label="ログアウト"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* モバイル下部ナビバー（スタッフ操作性優先） */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 z-30 flex justify-around py-1.5 px-2">
        {mobileTabs.map((item) => {
          const Icon = ICON_MAP[item.id] ?? LayoutDashboard;
          const active = pathname === item.href;
          return (
            <Link
              key={item.id}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-[11px] font-medium ${
                active ? "text-indigo-600" : "text-slate-500"
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label.replace("（スタッフ用）", "")}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
