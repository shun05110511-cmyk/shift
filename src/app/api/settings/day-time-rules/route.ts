import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const requirementSchema = z.object({
  scope: z.enum(["common", "weekday", "time_slot", "holiday", "specific_date"]),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional().default(null),
  targetDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  bandCode: z.enum(["ALL", "AM", "MID", "PM", "CUSTOM"]).default("ALL"),
  startMinute: z.number().int().min(0).max(1439).nullable().optional().default(null),
  endMinute: z.number().int().min(1).max(1440).nullable().optional().default(null),
  minHeadcount: z.number().int().min(0).max(200),
  recommendedHeadcount: z.number().int().min(0).max(200),
  requiredSkillId: z.string().uuid().nullable().optional().default(null),
  requiredSkillCount: z.number().int().min(0).max(100).default(0),
  isHard: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

export async function GET() {
  try {
    const user = await requirePermission("rules:read");
    if (!user.worksiteId) {
      return NextResponse.json({
        worksite: null,
        requirements: [],
        exceptions: [],
        skills: [],
      });
    }
    const store = await getStore();
    const SCOPE_RANK: Record<string, number> = {
      specific_date: 1,
      holiday: 2,
      weekday: 3,
      time_slot: 4,
    };
    const compareNullableAsc = (
      a: string | number | null | undefined,
      b: string | number | null | undefined
    ): number => {
      const aNull = a === null || a === undefined;
      const bNull = b === null || b === undefined;
      if (aNull && bNull) return 0;
      if (aNull) return 1;
      if (bNull) return -1;
      if (typeof a === "number" && typeof b === "number") return a - b;
      return String(a).localeCompare(String(b));
    };

    const { worksite, requirements, exceptions, skills } = await store.read((r) => {
      const wsRow = r.byId("worksites", user.worksiteId!);
      const ws = wsRow
        ? {
            id: wsRow.id,
            name: wsRow.name,
            slot_interval_minutes: Number(wsRow.slot_interval_minutes),
            settings_json: wsRow.settings_json ?? {},
          }
        : null;

      const allSkills = r.all("skills");
      const skillById = new Map(allSkills.map((sk) => [sk.id, sk]));

      const reqRows = r
        .filter("staffing_requirements", (sr) => sr.worksite_id === user.worksiteId)
        .sort((a, b) => {
          const rankDiff =
            (SCOPE_RANK[String(a.scope)] ?? 5) - (SCOPE_RANK[String(b.scope)] ?? 5);
          if (rankDiff !== 0) return rankDiff;
          const dateDiff = compareNullableAsc(
            a.target_date as string | null,
            b.target_date as string | null
          );
          if (dateDiff !== 0) return dateDiff;
          const dowDiff = compareNullableAsc(
            a.day_of_week as number | null,
            b.day_of_week as number | null
          );
          if (dowDiff !== 0) return dowDiff;
          const startDiff = compareNullableAsc(
            a.start_minute as number | null,
            b.start_minute as number | null
          );
          if (startDiff !== 0) return startDiff;
          return String(a.band_code ?? "").localeCompare(String(b.band_code ?? ""));
        })
        .map((sr) => ({
          id: sr.id,
          scope: sr.scope,
          day_of_week: sr.day_of_week ?? null,
          target_date: sr.target_date ? String(sr.target_date) : null,
          band_code: sr.band_code,
          start_minute: sr.start_minute ?? null,
          end_minute: sr.end_minute ?? null,
          min_headcount: Number(sr.min_headcount ?? 0),
          recommended_headcount: Number(sr.recommended_headcount ?? 0),
          required_skill_id: sr.required_skill_id ?? null,
          required_skill_name: sr.required_skill_id
            ? ((skillById.get(String(sr.required_skill_id))?.name as string | undefined) ?? null)
            : null,
          required_skill_count: Number(sr.required_skill_count ?? 0),
          is_hard: Boolean(sr.is_hard),
          is_active: Boolean(sr.is_active),
        }));

      const excRows = r
        .filter("calendar_exceptions", (ce) => ce.worksite_id === user.worksiteId)
        .sort((a, b) => String(a.target_date ?? "").localeCompare(String(b.target_date ?? "")))
        .map((ce) => ({
          id: ce.id,
          target_date: String(ce.target_date),
          exception_type: ce.exception_type,
          name: ce.name,
          is_closed: Boolean(ce.is_closed),
          notes: String(ce.notes ?? ""),
        }));

      const skillRows = allSkills
        .filter((sk) => sk.organization_id === user.organizationId && Boolean(sk.is_active))
        .sort(
          (a, b) =>
            String(a.category ?? "").localeCompare(String(b.category ?? "")) ||
            String(a.name ?? "").localeCompare(String(b.name ?? ""))
        )
        .map((sk) => ({
          id: sk.id,
          category: sk.category,
          code: sk.code,
          name: sk.name,
        }));

      return { worksite: ws, requirements: reqRows, exceptions: excRows, skills: skillRows };
    });

    return NextResponse.json({
      worksite,
      requirements,
      exceptions,
      skills,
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
    const parsed = requirementSchema.parse(await req.json());

    if (parsed.scope === "weekday" && parsed.dayOfWeek === null) {
      return NextResponse.json({ error: "曜日別設定では曜日を指定してください。" }, { status: 400 });
    }
    if (parsed.scope === "specific_date" && !parsed.targetDate) {
      return NextResponse.json({ error: "特定日設定では対象日を指定してください。" }, { status: 400 });
    }
    if (parsed.scope === "time_slot") {
      if (
        parsed.startMinute === null ||
        parsed.endMinute === null ||
        parsed.startMinute >= parsed.endMinute
      ) {
        return NextResponse.json(
          { error: "時間帯別設定では正しい開始・終了時刻を指定してください。" },
          { status: 400 }
        );
      }
    }
    if (parsed.recommendedHeadcount < parsed.minHeadcount) {
      return NextResponse.json(
        { error: "推奨人数は最低人数以上の値にしてください。" },
        { status: 400 }
      );
    }

    const store = await getStore();
    const inserted = await store.mutate((tx) =>
      tx.insert("staffing_requirements", {
        worksite_id: user.worksiteId,
        scope: parsed.scope,
        day_of_week: parsed.dayOfWeek,
        target_date: parsed.targetDate,
        band_code: parsed.bandCode,
        start_minute: parsed.startMinute,
        end_minute: parsed.endMinute,
        min_headcount: parsed.minHeadcount,
        recommended_headcount: parsed.recommendedHeadcount,
        required_skill_id: parsed.requiredSkillId,
        required_skill_count: parsed.requiredSkillId ? parsed.requiredSkillCount : 0,
        is_hard: parsed.isHard,
        is_active: parsed.isActive,
        notes: "",
      })
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staffing_requirement.create",
      entityType: "staffing_requirement",
      entityId: inserted.id,
      summary: `必要人数ルール（${parsed.scope} / ${parsed.bandCode} / 最低${parsed.minHeadcount}名）を追加しました`,
      after: parsed,
    });

    return NextResponse.json({ id: inserted.id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
