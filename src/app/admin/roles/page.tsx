import React from "react";
import { getDb } from "@/lib/db/client";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { PERMISSION_CATALOG, type PermissionKey } from "@/lib/auth/permissions";
import { AppShell } from "@/components/AppShell";
import {
  RoleManagementClient,
  type RoleRecord,
  type UserRecord,
} from "@/components/RoleManagementClient";

export const dynamic = "force-dynamic";

export default async function AdminRolesPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "roles:manage")) {
    return renderAccessDenied(user, "権限・アカウント管理", "roles:manage");
  }

  const db = await getDb();
  const [rolesRes, usersRes] = await Promise.all([
    db.query<{
      id: string;
      code: string;
      name: string;
      description: string;
      is_system_role: boolean;
      permissions: PermissionKey[] | string;
    }>(
      `SELECT id, code, name, description, is_system_role, permissions
       FROM user_roles
       WHERE organization_id = $1
       ORDER BY CASE code WHEN 'admin' THEN 1 WHEN 'shift_manager' THEN 2 WHEN 'staff' THEN 3 ELSE 4 END`,
      [user.organizationId]
    ),
    db.query<UserRecord>(
      `SELECT
         u.id, u.email, u.display_name, u.is_active, u.role_id,
         r.code AS role_code, r.name AS role_name,
         u.last_login_at::text AS last_login_at,
         s.staff_code
       FROM app_users u
       JOIN user_roles r ON r.id = u.role_id
       LEFT JOIN staff s ON s.user_id = u.id
       WHERE u.organization_id = $1
       ORDER BY u.created_at ASC`,
      [user.organizationId]
    ),
  ]);

  const roles: RoleRecord[] = rolesRes.rows.map((r) => ({
    ...r,
    permissions: Array.isArray(r.permissions)
      ? r.permissions
      : (JSON.parse(r.permissions || "[]") as PermissionKey[]),
  }));

  return (
    <AppShell
      user={user}
      pageTitle="権限・アカウント管理"
      pageSubtitle="管理者・シフト担当者・スタッフのロール権限とアカウント状態を管理"
    >
      <RoleManagementClient
        initialRoles={roles}
        initialUsers={usersRes.rows}
        permissionCatalog={PERMISSION_CATALOG}
        currentUserId={user.id}
      />
    </AppShell>
  );
}
