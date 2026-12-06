import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { PERMISSION_CATALOG } from "@/lib/auth/permissions";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requirePermission("roles:manage");
    const db = await getDb();

    const rolesRes = await db.query<{
      id: string;
      code: string;
      name: string;
      description: string;
      is_system_role: boolean;
      permissions: string[] | string;
    }>(
      `SELECT id, code, name, description, is_system_role, permissions
       FROM user_roles
       WHERE organization_id = $1
       ORDER BY CASE code WHEN 'admin' THEN 1 WHEN 'shift_manager' THEN 2 WHEN 'staff' THEN 3 ELSE 4 END`,
      [user.organizationId]
    );

    const usersRes = await db.query<{
      id: string;
      email: string;
      display_name: string;
      is_active: boolean;
      role_id: string;
      role_code: string;
      role_name: string;
      last_login_at: string | null;
      staff_code: string | null;
    }>(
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
    );

    const roles = rolesRes.rows.map((r) => ({
      ...r,
      permissions: Array.isArray(r.permissions)
        ? r.permissions
        : JSON.parse(r.permissions || "[]"),
    }));

    return NextResponse.json({
      roles,
      users: usersRes.rows,
      permissionCatalog: PERMISSION_CATALOG,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
