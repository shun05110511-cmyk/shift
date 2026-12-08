import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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
    const store = await getStore();

    const result = await store.mutate((tx) => {
      const sv = tx.byId("schedule_versions", versionId);
      const sm = sv
        ? tx.byId("schedule_months", String(sv.schedule_month_id))
        : undefined;
      if (!sv || !sm || sm.worksite_id !== user.worksiteId) {
        return { status: "not_found" as const };
      }

      const scheduleMonthId = sm.id;
      const year = Number(sm.year);
      const month = Number(sm.month);
      const label = String(sv.label);

      if (parsed.action === "finalize") {
        // 確定時点の勤務区分をスナップショット固定（将来の設定変更で過去シフトが壊れないようにする）
        const attSnapshot = tx
          .filter("attendance_types", (a) => a.worksite_id === user.worksiteId)
          .sort(
            (a, b) =>
              Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0)
          )
          .map((a) => ({
            id: a.id,
            code: String(a.code),
            name: String(a.name),
            excel_symbol: String(a.excel_symbol),
            bg_color: String(a.bg_color),
            text_color: String(a.text_color),
            default_start_minute:
              a.default_start_minute == null
                ? null
                : Number(a.default_start_minute),
            default_end_minute:
              a.default_end_minute == null
                ? null
                : Number(a.default_end_minute),
            default_break_minutes: Number(a.default_break_minutes ?? 0),
            work_day_count_mode: a.work_day_count_mode,
            work_day_count_value: Number(a.work_day_count_value ?? 0),
            work_time_count_mode: a.work_time_count_mode,
            counts_onsite: Boolean(a.counts_onsite),
            counts_am: Boolean(a.counts_am),
            counts_pm: Boolean(a.counts_pm),
            counts_mid: Boolean(a.counts_mid),
            is_leave_type: Boolean(a.is_leave_type),
          }));

        tx.update("schedule_versions", versionId, {
          is_finalized: true,
          status: "finalized",
          attendance_types_snapshot: attSnapshot,
          finalized_at: new Date().toISOString(),
          finalized_by_user_id: user.id,
          lock_version: Number(sv.lock_version ?? 1) + 1,
        });

        tx.update("schedule_months", scheduleMonthId, {
          status: "finalized",
        });
      } else if (parsed.action === "publish") {
        if (!Boolean(sv.is_finalized)) {
          return { status: "not_finalized" as const };
        }
        // 同月の他バージョンの公開フラグを外し、選択バージョンを公開
        const monthVersions = tx.filter(
          "schedule_versions",
          (v) => v.schedule_month_id === scheduleMonthId
        );
        for (const v of monthVersions) {
          if (v.id !== versionId && Boolean(v.is_published)) {
            tx.update("schedule_versions", v.id, { is_published: false });
          }
        }
        tx.update("schedule_versions", versionId, { is_published: true });
        tx.update("schedule_months", scheduleMonthId, {
          published_version_id: versionId,
          status: "published",
        });
      } else if (parsed.action === "unpublish") {
        tx.update("schedule_versions", versionId, { is_published: false });
        if (sm.published_version_id === versionId) {
          tx.update("schedule_months", scheduleMonthId, {
            published_version_id: null,
            status: "finalized",
          });
        }
      }

      return { status: "ok" as const, year, month, label };
    });

    if (result.status === "not_found") {
      return NextResponse.json(
        { error: "対象バージョンが見つかりません。" },
        { status: 404 }
      );
    }
    if (result.status === "not_finalized") {
      return NextResponse.json(
        { error: "スタッフへ公開する前に、先にシフトを「確定」してください。" },
        { status: 400 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: `schedule_version.${parsed.action}`,
      entityType: "schedule_version",
      entityId: versionId,
      summary: `${result.year}年${result.month}月「${result.label}」に対して ${parsed.action} を実行しました`,
    });

    return NextResponse.json({ ok: true, action: parsed.action });
  } catch (err) {
    return handleApiError(err);
  }
}
