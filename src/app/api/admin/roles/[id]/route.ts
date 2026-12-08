import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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

    const store = await getStore();
    const uniquePermissions = Array.from(new Set(parsed.permissions));

    const outcome = await store.mutate((tx) => {
      const role = tx.byId<{
        id: string;
        organization_id: string;
        code: string;
        name: string;
        permissions?: string[] | string;
      }>("user_roles", id);

      if (!role || role.organization_id !== user.organizationId) {
        return { kind: "not_found" as const };
      }

      if (role.code === "admin") {
        return { kind: "admin_locked" as const };
      }

      // スタッフ権限へのプライバシー保護（他スタッフ希望閲覧や権限管理を誤付与しないよう最低限の警告）
      const beforePerms = Array.isArray(role.permissions)
        ? role.permissions
        : JSON.parse(role.permissions || "[]");

      tx.update("user_roles", id, { permissions: uniquePermissions });

      return {
        kind: "ok" as const,
        code: role.code,
        name: role.name,
        beforePerms,
      };
    });

    if (outcome.kind === "not_found") {
      return NextResponse.json(
        { error: "対象のロールが見つかりません。" },
        { status: 404 }
      );
    }

    if (outcome.kind === "admin_locked") {
      return NextResponse.json(
        { error: "管理者ロールの権限は安全のため変更できません。" },
        { status: 400 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "role.update_permissions",
      entityType: "user_role",
      entityId: id,
      summary: `ロール「${outcome.name}」の権限設定を更新しました（${uniquePermissions.length}項目）`,
      before: { permissions: outcome.beforePerms },
      after: { permissions: uniquePermissions },
    });

    return NextResponse.json({
      id,
      code: outcome.code,
      name: outcome.name,
      permissions: uniquePermissions,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
