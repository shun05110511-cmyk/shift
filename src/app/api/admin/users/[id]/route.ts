import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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

    const store = await getStore();
    const outcome = await store.mutate((tx) => {
      const target = tx.byId<{
        id: string;
        organization_id: string;
        display_name: string;
        role_id: string;
        is_active: boolean;
      }>("app_users", id);

      if (!target || target.organization_id !== actor.organizationId) {
        return { kind: "error" as const, status: 404, error: "対象のユーザーが見つかりません。" };
      }

      if (target.id === actor.id && parsed.isActive === false) {
        return {
          kind: "error" as const,
          status: 400,
          error: "現在ログイン中の管理者自身を無効化することはできません。",
        };
      }

      if (parsed.roleId) {
        const role = tx.byId<{ id: string; organization_id: string }>("user_roles", parsed.roleId);
        if (!role || role.organization_id !== actor.organizationId) {
          return {
            kind: "error" as const,
            status: 400,
            error: "指定されたロールが存在しません。",
          };
        }
        if (target.id === actor.id && parsed.roleId !== target.role_id) {
          return {
            kind: "error" as const,
            status: 400,
            error: "ログイン中の管理者自身のロールは変更できません。",
          };
        }
      }

      const nextRoleId = parsed.roleId ?? target.role_id;
      const nextIsActive = parsed.isActive ?? target.is_active;

      tx.update("app_users", id, {
        role_id: nextRoleId,
        is_active: nextIsActive,
      });

      return {
        kind: "ok" as const,
        targetDisplayName: target.display_name,
        beforeRoleId: target.role_id,
        beforeIsActive: target.is_active,
        nextRoleId,
        nextIsActive,
      };
    });

    if (outcome.kind === "error") {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }

    await writeAuditLog({
      organizationId: actor.organizationId,
      actorUserId: actor.id,
      action: "user.update_role_or_status",
      entityType: "app_user",
      entityId: id,
      summary: `ユーザー「${outcome.targetDisplayName}」の権限／有効状態を更新しました`,
      before: { roleId: outcome.beforeRoleId, isActive: outcome.beforeIsActive },
      after: { roleId: outcome.nextRoleId, isActive: outcome.nextIsActive },
    });

    return NextResponse.json({
      id,
      roleId: outcome.nextRoleId,
      isActive: outcome.nextIsActive,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
