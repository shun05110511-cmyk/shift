import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const finalizeSchema = z.object({
  action: z.enum(["finalize", "publish", "unpublish"]),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("schedule:finalize");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id: versionId } = await context.params;
    const parsed = finalizeSchema.parse(await req.json());
    const db = await getDb();

    const verRes = await db.query<{
      id: string;
      schedule_month_id: string;
      year: number;
      month: number;
      label: string;
      is_finalized: boolean;
      is_published: boolean;
    }>(
      `SELECT sv.id, sv.schedule_month_id, sm.year, sm.month, sv.label,
              sv.is_finalized, sv.is_published
       FROM schedule_versions sv
       JOIN schedule_months sm ON sm.id = sv.schedule_month_id
       WHERE sv.id = $1 AND sm.worksite_id = $2
       LIMIT 1`,
      [versionId, user.worksiteId]
    );
    const ver = verRes.rows[0];
    if (!ver) {
      return NextResponse.json({ error: "対象バージョンが見つかりません。" }, { status: 404 });
    }

    if (parsed.action === "finalize") {
      // 確定時点の勤務区分をスナップショット固定（将来の設定変更で過去シフトが壊れないようにする）
      const attRes = await db.query(
        `SELECT id, code, name, excel_symbol, bg_color, text_color,
                default_start_minute, default_end_minute, default_break_minutes,
                work_day_count_mode, work_day_count_value::float AS work_day_count_value,
                work_time_count_mode, counts_onsite, counts_am, counts_pm, counts_mid,
                is_leave_type
         FROM attendance_types WHERE worksite_id = $1 ORDER BY display_priority ASC`,
        [user.worksiteId]
      );

      await db.query(
        `UPDATE schedule_versions
         SET is_finalized = TRUE,
             status = 'finalized',
             attendance_types_snapshot = $1::jsonb,
             finalized_at = NOW(),
             finalized_by_user_id = $2,
             lock_version = lock_version + 1,
             updated_at = NOW()
         WHERE id = $3`,
        [JSON.stringify(attRes.rows), user.id, versionId]
      );

      await db.query(
        `UPDATE schedule_months SET status = 'finalized', updated_at = NOW() WHERE id = $1`,
        [ver.schedule_month_id]
      );
    } else if (parsed.action === "publish") {
      if (!ver.is_finalized) {
        return NextResponse.json(
          { error: "スタッフへ公開する前に、先にシフトを「確定」してください。" },
          { status: 400 }
        );
      }
      // 同月の他バージョンの公開フラグを外し、選択バージョンを公開
      await db.query(
        `UPDATE schedule_versions SET is_published = FALSE WHERE schedule_month_id = $1`,
        [ver.schedule_month_id]
      );
      await db.query(
        `UPDATE schedule_versions SET is_published = TRUE, updated_at = NOW() WHERE id = $1`,
        [versionId]
      );
      await db.query(
        `UPDATE schedule_months
         SET published_version_id = $1, status = 'published', updated_at = NOW()
         WHERE id = $2`,
        [versionId, ver.schedule_month_id]
      );
    } else if (parsed.action === "unpublish") {
      await db.query(
        `UPDATE schedule_versions SET is_published = FALSE, updated_at = NOW() WHERE id = $1`,
        [versionId]
      );
      await db.query(
        `UPDATE schedule_months
         SET published_version_id = NULL, status = 'finalized', updated_at = NOW()
         WHERE id = $1 AND published_version_id = $2`,
        [ver.schedule_month_id, versionId]
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: `schedule_version.${parsed.action}`,
      entityType: "schedule_version",
      entityId: versionId,
      summary: `${ver.year}年${ver.month}月「${ver.label}」に対して ${parsed.action} を実行しました`,
    });

    return NextResponse.json({ ok: true, action: parsed.action });
  } catch (err) {
    return handleApiError(err);
  }
}
