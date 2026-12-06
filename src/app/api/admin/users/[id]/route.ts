import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const updateUserSchema = z.object({
  roleId: z.string().uuid().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("roles:manage");
    const { id } = await context.params;
    const body = await req.json();
    const parsed = updateUserSchema.parse(body);

    const db = await getDb();
    const targetRes = await db.query<{
      id: string;
      display_name: string;
      role_id: string;
      is_active: boolean;
    }>(
      `SELECT id, display_name, role_id, is_active
       FROM app_users
       WHERE id = $1 AND organization_id = $2
       LIMIT 1`,
      [id, actor.organizationId]
    );
    const target = targetRes.rows[0];
    if (!target) {
      return NextResponse.json(
        { error: "対象のユーザーが見つかりません。" },
        { status: 404 }
      );
    }

    if (target.id === actor.id && parsed.isActive === false) {
      return NextResponse.json(
        { error: "現在ログイン中の管理者自身を無効化することはできません。" },
        { status: 400 }
      );
    }

    if (parsed.roleId) {
      const roleCheck = await db.query<{ id: string }>(
        `SELECT id FROM user_roles WHERE id = $1 AND organization_id = $2`,
        [parsed.roleId, actor.organizationId]
      );
      if (roleCheck.rows.length === 0) {
        return NextResponse.json(
          { error: "指定されたロールが存在しません。" },
          { status: 400 }
        );
      }
      if (target.id === actor.id && parsed.roleId !== target.role_id) {
        return NextResponse.json(
          { error: "ログイン中の管理者自身のロールは変更できません。" },
          { status: 400 }
        );
      }
    }

    const nextRoleId = parsed.roleId ?? target.role_id;
    const nextIsActive = parsed.isActive ?? target.is_active;

    await db.query(
      `UPDATE app_users
       SET role_id = $1, is_active = $2, updated_at = NOW()
       WHERE id = $3 AND organization_id = $4`,
      [nextRoleId, nextIsActive, id, actor.organizationId]
    );

    await writeAuditLog({
      organizationId: actor.organizationId,
      actorUserId: actor.id,
      action: "user.update_role_or_status",
      entityType: "app_user",
      entityId: id,
      summary: `ユーザー「${target.display_name}」の権限／有効状態を更新しました`,
      before: { roleId: target.role_id, isActive: target.is_active },
      after: { roleId: nextRoleId, isActive: nextIsActive },
    });

    return NextResponse.json({
      id,
      roleId: nextRoleId,
      isActive: nextIsActive,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
