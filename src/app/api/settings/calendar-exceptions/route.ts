import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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
    const store = await getStore();
    const result = await store.mutate((tx) => {
      const dup = tx.find(
        "calendar_exceptions",
        (ce) =>
          ce.worksite_id === user.worksiteId &&
          ce.target_date === parsed.targetDate &&
          ce.exception_type === parsed.exceptionType
      );
      if (dup) {
        return { duplicate: true as const };
      }

      const inserted = tx.insert("calendar_exceptions", {
        worksite_id: user.worksiteId,
        target_date: parsed.targetDate,
        exception_type: parsed.exceptionType,
        name: parsed.name,
        is_closed: parsed.exceptionType === "closed" ? true : parsed.isClosed,
        notes: parsed.notes,
      });

      return { duplicate: false as const, id: inserted.id };
    });

    if (result.duplicate) {
      return NextResponse.json(
        { error: "同じ日付・同じ例外種別の設定が既に登録されています。" },
        { status: 409 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "calendar_exception.create",
      entityType: "calendar_exception",
      entityId: result.id,
      summary: `カレンダー例外「${parsed.targetDate} ${parsed.name}（${parsed.exceptionType}）」を登録しました`,
      after: parsed,
    });

    return NextResponse.json({ id: result.id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
