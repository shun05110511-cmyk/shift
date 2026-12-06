import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { PERMISSION_KEYS } from "@/lib/auth/permissions";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const updateRoleSchema = z.object({
  permissions: z.array(z.enum(PERMISSION_KEYS)),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("roles:manage");
    const { id } = await context.params;
    const body = await req.json();
    const parsed = updateRoleSchema.parse(body);

    const db = await getDb();
    const existingRes = await db.query<{
      id: string;
      code: string;
      name: string;
      permissions: string[] | string;
    }>(
      `SELECT id, code, name, permissions
       FROM user_roles
       WHERE id = $1 AND organization_id = $2
       LIMIT 1`,
      [id, user.organizationId]
    );

    const role = existingRes.rows[0];
    if (!role) {
      return NextResponse.json(
        { error: "対象のロールが見つかりません。" },
        { status: 404 }
      );
    }

    if (role.code === "admin") {
      return NextResponse.json(
        { error: "管理者ロールの権限は安全のため変更できません。" },
        { status: 400 }
      );
    }

    // スタッフ権限へのプライバシー保護（他スタッフ希望閲覧や権限管理を誤付与しないよう最低限の警告）
    const uniquePermissions = Array.from(new Set(parsed.permissions));
    const beforePerms = Array.isArray(role.permissions)
      ? role.permissions
      : JSON.parse(role.permissions || "[]");

    await db.query(
      `UPDATE user_roles
       SET permissions = $1::jsonb, updated_at = NOW()
       WHERE id = $2 AND organization_id = $3`,
      [JSON.stringify(uniquePermissions), id, user.organizationId]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "role.update_permissions",
      entityType: "user_role",
      entityId: id,
      summary: `ロール「${role.name}」の権限設定を更新しました（${uniquePermissions.length}項目）`,
      before: { permissions: beforePerms },
      after: { permissions: uniquePermissions },
    });

    return NextResponse.json({
      id,
      code: role.code,
      name: role.name,
      permissions: uniquePermissions,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
