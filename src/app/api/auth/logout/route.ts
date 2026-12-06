import { NextResponse } from "next/server";
import { clearSessionCookie, getCurrentSessionUser } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";

export const dynamic = "force-dynamic";

export async function POST() {
  const user = await getCurrentSessionUser();
  if (user) {
    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "auth.logout",
      entityType: "app_user",
      entityId: user.id,
      summary: `${user.displayName} がログアウトしました`,
    });
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
