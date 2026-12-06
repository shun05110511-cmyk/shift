import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const exceptionSchema = z.object({
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "対象日は YYYY-MM-DD 形式で入力してください。"),
  exceptionType: z.enum([
    "holiday",
    "closed",
    "special_open",
    "lecture_day",
    "school_event",
    "custom_staffing",
  ]),
  name: z.string().trim().min(1, "例外名称を入力してください。").max(100),
  isClosed: z.boolean().default(false),
  notes: z.string().trim().max(300).optional().default(""),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = exceptionSchema.parse(await req.json());
    const db = await getDb();

    const dup = await db.query(
      `SELECT id FROM calendar_exceptions
       WHERE worksite_id = $1 AND target_date = $2 AND exception_type = $3 LIMIT 1`,
      [user.worksiteId, parsed.targetDate, parsed.exceptionType]
    );
    if (dup.rows.length > 0) {
      return NextResponse.json(
        { error: "同じ日付・同じ例外種別の設定が既に登録されています。" },
        { status: 409 }
      );
    }

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO calendar_exceptions (
         worksite_id, target_date, exception_type, name, is_closed, notes
       ) VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id`,
      [
        user.worksiteId,
        parsed.targetDate,
        parsed.exceptionType,
        parsed.name,
        parsed.exceptionType === "closed" ? true : parsed.isClosed,
        parsed.notes,
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "calendar_exception.create",
      entityType: "calendar_exception",
      entityId: inserted.rows[0].id,
      summary: `カレンダー例外「${parsed.targetDate} ${parsed.name}（${parsed.exceptionType}）」を登録しました`,
      after: parsed,
    });

    return NextResponse.json({ id: inserted.rows[0].id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
