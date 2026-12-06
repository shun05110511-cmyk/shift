import type { PermissionKey } from "./auth/permissions";

export interface NavItem {
  id: string;
  href: string;
  label: string;
  category: string;
  requiredPermission?: PermissionKey;
  phase: number;
  mobilePrimary?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  // 基本
  {
    id: "dashboard",
    href: "/",
    label: "ダッシュボード",
    category: "基本",
    requiredPermission: "dashboard:view",
    phase: 1,
    mobilePrimary: true,
  },
  // スタッフ本人機能（スマホ最適化対象）
  {
    id: "my-requests",
    href: "/my-requests",
    label: "希望申請（スタッフ用）",
    category: "スタッフ本人",
    requiredPermission: "requests:submit_own",
    phase: 3,
    mobilePrimary: true,
  },
  {
    id: "my-shift",
    href: "/my-shift",
    label: "自分の公開シフト",
    category: "スタッフ本人",
    requiredPermission: "dashboard:view",
    phase: 5,
    mobilePrimary: true,
  },
  // スタッフ・マスタ管理
  {
    id: "staff",
    href: "/staff",
    label: "スタッフ管理",
    category: "スタッフ・マスタ",
    requiredPermission: "staff:read",
    phase: 1,
  },
  {
    id: "attendance-types",
    href: "/settings/attendance-types",
    label: "勤務区分設定",
    category: "スタッフ・マスタ",
    requiredPermission: "rules:read",
    phase: 2,
  },
  {
    id: "templates",
    href: "/settings/templates",
    label: "勤務時間テンプレート",
    category: "スタッフ・マスタ",
    requiredPermission: "rules:read",
    phase: 2,
  },
  // ルール設定
  {
    id: "common-rules",
    href: "/settings/common-rules",
    label: "共通ルール設定",
    category: "勤務ルール設定",
    requiredPermission: "rules:read",
    phase: 2,
  },
  {
    id: "day-time-rules",
    href: "/settings/day-time-rules",
    label: "曜日・時間帯別ルール",
    category: "勤務ルール設定",
    requiredPermission: "rules:read",
    phase: 2,
  },
  {
    id: "staff-rules",
    href: "/settings/staff-rules",
    label: "スタッフ個別ルール",
    category: "勤務ルール設定",
    requiredPermission: "rules:read",
    phase: 2,
  },
  // 希望・特別予定
  {
    id: "request-windows",
    href: "/requests/windows",
    label: "希望受付管理",
    category: "希望・特別予定",
    requiredPermission: "requests:read_all",
    phase: 3,
  },
  {
    id: "request-approvals",
    href: "/requests/approvals",
    label: "希望承認",
    category: "希望・特別予定",
    requiredPermission: "requests:approve",
    phase: 3,
  },
  {
    id: "events",
    href: "/events",
    label: "講座・特別予定管理",
    category: "希望・特別予定",
    requiredPermission: "events:write",
    phase: 4,
  },
  // シフト作成・運用
  {
    id: "schedule-generate",
    href: "/schedules/generate",
    label: "シフト自動作成",
    category: "シフト作成・運用",
    requiredPermission: "schedule:generate",
    phase: 6,
  },
  {
    id: "schedule-editor",
    href: "/schedules/editor",
    label: "月間シフト編集",
    category: "シフト作成・運用",
    requiredPermission: "schedule:edit",
    phase: 5,
  },
  {
    id: "staffing-check",
    href: "/schedules/staffing-check",
    label: "日別配置人数確認",
    category: "シフト作成・運用",
    requiredPermission: "schedule:edit",
    phase: 5,
  },
  {
    id: "schedule-history",
    href: "/schedules/history",
    label: "シフト確定・履歴",
    category: "シフト作成・運用",
    requiredPermission: "schedule:edit",
    phase: 5,
  },
  {
    id: "schedule-export",
    href: "/schedules/export",
    label: "Excel出力",
    category: "シフト作成・運用",
    requiredPermission: "excel:export",
    phase: 7,
  },
  // システム管理
  {
    id: "admin-roles",
    href: "/admin/roles",
    label: "権限・アカウント管理",
    category: "システム管理",
    requiredPermission: "roles:manage",
    phase: 1,
  },
];
