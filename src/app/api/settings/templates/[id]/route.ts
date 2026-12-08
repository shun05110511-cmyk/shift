import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { validateNonOverlappingSegments } from "@/lib/rules/validators";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const segmentSchema = z.object({
  attendanceTypeId: z.string().uuid(),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
  breakMinutes: z.number().int().min(0).max(360).default(0),
  countsOnsiteOverride: z.boolean().nullable().optional().default(null),
});

const updateTemplateSchema = z.object({
  name: z.string().trim().min(1, "テンプレート名を入力してください。").max(100),
  primaryAttendanceTypeId: z.string().uuid().nullable().optional().default(null),
  description: z.string().trim().max(300).optional().default(""),
  isActive: z.boolean(),
  segments: z.array(segmentSchema).min(1, "時間帯セグメントを1つ以上設定してください。"),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id } = await context.params;
    const parsed = updateTemplateSchema.parse(await req.json());

    const overlapErr = validateNonOverlappingSegments(parsed.segments);
    if (overlapErr) {
      return NextResponse.json({ error: overlapErr }, { status: 400 });
    }

    const store = await getStore();
    const sortedSegs = [...parsed.segments].sort((a, b) => a.startMinute - b.startMinute);

    const before = await store.mutate((tx) => {
      const existing = tx.byId("shift_templates", id);
      if (!existing || existing.worksite_id !== user.worksiteId) {
        return null;
      }
      const prev = {
        id: existing.id,
        code: existing.code,
        name: existing.name,
        is_active: existing.is_active,
      };

      tx.update("shift_templates", id, {
        name: parsed.name,
        primary_attendance_type_id: parsed.primaryAttendanceTypeId,
        description: parsed.description,
        is_active: parsed.isActive,
      });

      tx.deleteWhere("template_segments", (ts) => ts.shift_template_id === id);
      for (let i = 0; i < sortedSegs.length; i++) {
        const seg = sortedSegs[i];
        tx.insert("template_segments", {
          shift_template_id: id,
          attendance_type_id: seg.attendanceTypeId,
          start_minute: seg.startMinute,
          end_minute: seg.endMinute,
          break_minutes: seg.breakMinutes,
          counts_onsite_override: seg.countsOnsiteOverride,
          sort_order: i + 1,
        });
      }

      return prev;
    });

    if (!before) {
      return NextResponse.json({ error: "対象テンプレートが見つかりません。" }, { status: 404 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "shift_template.update",
      entityType: "shift_template",
      entityId: id,
      summary: `勤務時間テンプレート「${parsed.name}」を更新しました`,
      before,
      after: parsed,
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err);
  }
}
