import { NextResponse } from "next/server";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { PERMISSION_CATALOG } from "@/lib/auth/permissions";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

function roleOrderRank(code: string): number {
  if (code === "admin") return 1;
  if (code === "shift_manager") return 2;
  if (code === "staff") return 3;
  return 4;
}

export async function GET() {
  try {
    const user = await requirePermission("roles:manage");
    const store = await getStore();

    const { roles, users } = await store.read((r) => {
      const orgRoles = r
        .filter<{
          id: string;
          organization_id: string;
          code: string;
          name: string;
          description?: string;
          is_system_role?: boolean;
          permissions?: string[] | string;
        }>("user_roles", (role) => role.organization_id === user.organizationId)
        .sort((a, b) => roleOrderRank(a.code) - roleOrderRank(b.code));

      const rolesList = orgRoles.map((role) => ({
        id: role.id,
        code: role.code,
        name: role.name,
        description: role.description ?? "",
        is_system_role: Boolean(role.is_system_role),
        permissions: Array.isArray(role.permissions)
          ? role.permissions
          : JSON.parse(role.permissions || "[]"),
      }));

      const staffCodeByUserId = new Map<string, string>();
      for (const st of r.all<{ user_id?: string | null; staff_code: string }>("staff")) {
        if (st.user_id) {
          staffCodeByUserId.set(st.user_id, st.staff_code);
        }
      }

      const orgUsers = r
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
        .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));

      const usersList = orgUsers.flatMap((u) => {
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

    return NextResponse.json({
      roles,
      users,
      permissionCatalog: PERMISSION_CATALOG,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
