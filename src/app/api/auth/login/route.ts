import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { verifyPassword } from "@/lib/auth/password";
import { loadSessionUserById, setSessionCookie } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const loginSchema = z.object({
  email: z.string().trim().email("正しいメールアドレス形式で入力してください。"),
  password: z.string().min(1, "パスワードを入力してください。"),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = loginSchema.parse(body);

    const store = await getStore();
    const targetEmail = parsed.email.toLowerCase();
    const row = await store.read((r) =>
      r.find<{
        id: string;
        organization_id: string;
        email: string;
        password_hash: string | null;
        is_active: boolean;
      }>("app_users", (u) => String(u.email ?? "").toLowerCase() === targetEmail)
    );

    if (!row || !verifyPassword(parsed.password, row.password_hash)) {
      return NextResponse.json(
        { error: "メールアドレスまたはパスワードが正しくありません。" },
        { status: 401 }
      );
    }

    if (!row.is_active) {
      return NextResponse.json(
        { error: "このアカウントは現在無効化されています。管理者に連絡してください。" },
        { status: 403 }
      );
    }

    await store.mutate((tx) => {
      tx.update("app_users", row.id, { last_login_at: new Date().toISOString() });
    });
    await setSessionCookie(row.id);

    const sessionUser = await loadSessionUserById(row.id);
    await writeAuditLog({
      organizationId: row.organization_id,
      actorUserId: row.id,
      action: "auth.login",
      entityType: "app_user",
      entityId: row.id,
      summary: `${sessionUser?.displayName ?? parsed.email} がログインしました`,
      ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
    });

    return NextResponse.json({ user: sessionUser });
  } catch (err) {
    return handleApiError(err);
  }
}
