import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { loadEventsWithConflicts } from "@/lib/events/queries";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const assigneeSchema = z.object({
  staffId: z.string().uuid(),
  roleNote: z.string().trim().max(100).optional().default(""),
  isFixed: z.boolean().optional().default(true),
});

const createEventSchema = z.object({
  title: z.string().trim().min(1, "予定名を入力してください。").max(120),
  targetDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "日付は YYYY-MM-DD 形式で入力してください。"),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
  location: z.string().trim().max(120).optional().default(""),
  attendanceTypeId: z.string().uuid("勤務区分を選択してください。"),
  countsAsAttendance: z.boolean().default(true),
  countsWorkTime: z.boolean().default(true),
  countsOnsite: z.boolean().default(false),
  isFixed: z.boolean().default(true),
  notes: z.string().trim().max(500).optional().default(""),
  assignees: z.array(assigneeSchema).min(1, "担当スタッフを1名以上選択してください。"),
});

interface AttendanceTypeRecord {
  id: string;
  worksite_id: string;
  name: string;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("events:write");
    if (!user.worksiteId) {
      return NextResponse.json({ events: [], staff: [], attendanceTypes: [] });
    }
    const month = req.nextUrl.searchParams.get("month") || undefined;
    const data = await loadEventsWithConflicts(
      user.organizationId,
      user.worksiteId,
      month
    );
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("events:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = createEventSchema.parse(await req.json());
    if (parsed.startMinute >= parsed.endMinute) {
      return NextResponse.json(
        { error: "終了時間は開始時間より後に設定してください。" },
        { status: 400 }
      );
    }

    const store = await getStore();
    const result = await store.mutate((tx) => {
      // 勤務区分の存在確認
      const att = tx.byId<AttendanceTypeRecord>(
        "attendance_types",
        parsed.attendanceTypeId
      );
      if (!att || att.worksite_id !== user.worksiteId) {
        return { error: "att_not_found" as const };
      }

      const inserted = tx.insert("events", {
        worksite_id: user.worksiteId,
        title: parsed.title,
        target_date: parsed.targetDate,
        start_minute: parsed.startMinute,
        end_minute: parsed.endMinute,
        location: parsed.location,
        attendance_type_id: parsed.attendanceTypeId,
        counts_as_attendance: parsed.countsAsAttendance,
        counts_work_time: parsed.countsWorkTime,
        counts_onsite: parsed.countsOnsite,
        is_fixed: parsed.isFixed,
        notes: parsed.notes,
        created_by_user_id: user.id,
        lock_version: 1,
      });

      // 複数スタッフ担当登録（重複排除）
      const seen = new Set<string>();
      for (const a of parsed.assignees) {
        if (seen.has(a.staffId)) continue;
        seen.add(a.staffId);
        tx.insert("event_staff_assignments", {
          event_id: inserted.id,
          staff_id: a.staffId,
          role_note: a.roleNote,
          is_fixed: parsed.isFixed ? a.isFixed : false,
        });
      }

      return {
        error: null,
        eventId: inserted.id,
        attName: att.name,
        assigneeCount: seen.size,
      };
    });

    if (result.error === "att_not_found") {
      return NextResponse.json({ error: "指定された勤務区分が見つかりません。" }, { status: 400 });
    }

    const { eventId, attName, assigneeCount } = result;

    // 競合を検出して返却（仕様書第10章: 競合があっても勝手に予定や希望を削除しない）
    const loaded = await loadEventsWithConflicts(
      user.organizationId,
      user.worksiteId,
      parsed.targetDate.slice(0, 7)
    );
    const createdEvent = loaded.events.find((e) => e.id === eventId);

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "event.create",
      entityType: "event",
      entityId: eventId,
      summary: `特別予定「${parsed.title}（${parsed.targetDate} / ${attName} / 担当${assigneeCount}名）」を登録しました`,
      after: {
        ...parsed,
        conflictCount: createdEvent?.conflicts.length ?? 0,
      },
    });

    return NextResponse.json(
      {
        id: eventId,
        conflicts: createdEvent?.conflicts ?? [],
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
