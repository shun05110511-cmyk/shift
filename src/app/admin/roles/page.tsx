import React from "react";
import { getStore } from "@/lib/db/store";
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

function roleOrderRank(code: string): number {
  if (code === "admin") return 1;
  if (code === "shift_manager") return 2;
  if (code === "staff") return 3;
  return 4;
}

export default async function AdminRolesPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "roles:manage")) {
    return renderAccessDenied(user, "権限・アカウント管理", "roles:manage");
  }

  const store = await getStore();
  const { roles, users } = await store.read((r) => {
    const rolesList: RoleRecord[] = r
      .filter<{
        id: string;
        organization_id: string;
        code: string;
        name: string;
        description?: string;
        is_system_role?: boolean;
        permissions?: PermissionKey[] | string;
      }>("user_roles", (role) => role.organization_id === user.organizationId)
      .sort((a, b) => roleOrderRank(a.code) - roleOrderRank(b.code))
      .map((role) => ({
        id: role.id,
        code: role.code,
        name: role.name,
        description: role.description ?? "",
        is_system_role: Boolean(role.is_system_role),
        permissions: Array.isArray(role.permissions)
          ? role.permissions
          : (JSON.parse(role.permissions || "[]") as PermissionKey[]),
      }));

    const staffCodeByUserId = new Map<string, string>();
    for (const st of r.all<{ user_id?: string | null; staff_code: string }>("staff")) {
      if (st.user_id) {
        staffCodeByUserId.set(st.user_id, st.staff_code);
      }
    }

    const usersList: UserRecord[] = r
      .filter<{
        id: string;
        organization_id: string;
        email: string;
        display_name: string;
        is_active?: boolean;
        role_id: string;
        last_login_at?: string | null;
        created_at?: string;
      }>("app_users", (u) => u.organization_id === user.organizationId)
      .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))
      .flatMap((u) => {
        const role = r.byId<{ id: string; code: string; name: string }>("user_roles", u.role_id);
        if (!role) return [];
        return [
          {
            id: u.id,
            email: u.email,
            display_name: u.display_name,
            is_active: Boolean(u.is_active),
            role_id: u.role_id,
            role_code: role.code,
            role_name: role.name,
            last_login_at: u.last_login_at ?? null,
            staff_code: staffCodeByUserId.get(u.id) ?? null,
          },
        ];
      });

    return { roles: rolesList, users: usersList };
  });

  return (
    <AppShell
      user={user}
      pageTitle="権限・アカウント管理"
      pageSubtitle="管理者・シフト担当者・スタッフのロール権限とアカウント状態を管理"
    >
      <RoleManagementClient
        initialRoles={roles}
        initialUsers={users}
        permissionCatalog={PERMISSION_CATALOG}
        currentUserId={user.id}
      />
    </AppShell>
  );
}
