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

const templateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, "テンプレートコードを入力してください。")
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, "コードは半角英数字・ハイフン・アンダースコアで入力してください。"),
  name: z.string().trim().min(1, "テンプレート名を入力してください。").max(100),
  primaryAttendanceTypeId: z.string().uuid().nullable().optional().default(null),
  description: z.string().trim().max(300).optional().default(""),
  isActive: z.boolean().optional().default(true),
  segments: z.array(segmentSchema).min(1, "時間帯セグメントを1つ以上設定してください。"),
});

export async function GET() {
  try {
    const user = await requirePermission("rules:read");
    if (!user.worksiteId) {
      return NextResponse.json({ templates: [], attendanceTypes: [] });
    }
    const store = await getStore();
    const { templates, attendanceTypes } = await store.read((r) => {
      const allAtt = r.all("attendance_types");
      const attById = new Map(allAtt.map((a) => [a.id, a]));
      const allSegs = r.all("template_segments");

      const segsByTemplate = new Map<string, typeof allSegs>();
      for (const seg of allSegs) {
        const tplId = String(seg.shift_template_id);
        const list = segsByTemplate.get(tplId) ?? [];
        list.push(seg);
        segsByTemplate.set(tplId, list);
      }

      const tplRows = r
        .filter("shift_templates", (t) => t.worksite_id === user.worksiteId)
        .sort(
          (a, b) =>
            Number(Boolean(b.is_active)) - Number(Boolean(a.is_active)) ||
            String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
        )
        .map((t) => {
          const segments = (segsByTemplate.get(t.id) ?? [])
            .filter((ts) => attById.has(String(ts.attendance_type_id)))
            .sort(
              (a, b) =>
                Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) ||
                Number(a.start_minute ?? 0) - Number(b.start_minute ?? 0)
            )
            .map((ts) => {
              const at = attById.get(String(ts.attendance_type_id))!;
              const override =
                ts.counts_onsite_override === undefined ? null : (ts.counts_onsite_override as boolean | null);
              return {
                id: ts.id,
                attendanceTypeId: ts.attendance_type_id,
                typeName: at.name,
                excelSymbol: at.excel_symbol,
                bgColor: at.bg_color,
                textColor: at.text_color,
                startMinute: ts.start_minute,
                endMinute: ts.end_minute,
                breakMinutes: ts.break_minutes,
                countsOnsiteOverride: override,
                effectiveCountsOnsite: override ?? Boolean(at.counts_onsite),
                sortOrder: ts.sort_order,
              };
            });

          return {
            id: t.id,
            code: t.code,
            name: t.name,
            primary_attendance_type_id: t.primary_attendance_type_id ?? null,
            description: t.description ?? "",
            is_active: Boolean(t.is_active),
            segments,
          };
        });

      const attRows = allAtt
        .filter((a) => a.worksite_id === user.worksiteId && Boolean(a.is_active))
        .sort((a, b) => Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0))
        .map((a) => ({
          id: a.id,
          code: a.code,
          name: a.name,
          excel_symbol: a.excel_symbol,
          bg_color: a.bg_color,
          text_color: a.text_color,
          counts_onsite: Boolean(a.counts_onsite),
          is_active: Boolean(a.is_active),
        }));

      return { templates: tplRows, attendanceTypes: attRows };
    });

    return NextResponse.json({
      templates,
      attendanceTypes,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = templateSchema.parse(await req.json());

    const overlapErr = validateNonOverlappingSegments(parsed.segments);
    if (overlapErr) {
      return NextResponse.json({ error: overlapErr }, { status: 400 });
    }

    const store = await getStore();
    const sortedSegs = [...parsed.segments].sort((a, b) => a.startMinute - b.startMinute);

    const result = await store.mutate((tx) => {
      const upperCode = parsed.code.toUpperCase();
      const dup = tx.find(
        "shift_templates",
        (t) =>
          t.worksite_id === user.worksiteId &&
          String(t.code ?? "").toUpperCase() === upperCode
      );
      if (dup) {
        return { duplicate: true as const };
      }

      const inserted = tx.insert("shift_templates", {
        worksite_id: user.worksiteId,
        code: upperCode,
        name: parsed.name,
        primary_attendance_type_id: parsed.primaryAttendanceTypeId,
        description: parsed.description,
        is_active: parsed.isActive,
      });

      for (let i = 0; i < sortedSegs.length; i++) {
        const seg = sortedSegs[i];
        tx.insert("template_segments", {
          shift_template_id: inserted.id,
          attendance_type_id: seg.attendanceTypeId,
          start_minute: seg.startMinute,
          end_minute: seg.endMinute,
          break_minutes: seg.breakMinutes,
          counts_onsite_override: seg.countsOnsiteOverride,
          sort_order: i + 1,
        });
      }

      return { duplicate: false as const, tplId: inserted.id };
    });

    if (result.duplicate) {
      return NextResponse.json(
        { error: `テンプレートコード「${parsed.code}」は既に登録されています。` },
        { status: 409 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "shift_template.create",
      entityType: "shift_template",
      entityId: result.tplId,
      summary: `勤務時間テンプレート「${parsed.name}」（${sortedSegs.length}セグメント）を作成しました`,
      after: parsed,
    });

    return NextResponse.json({ id: result.tplId }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
