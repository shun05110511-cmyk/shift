import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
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

    const db = await getDb();
    // 勤務区分の存在確認
    const attCheck = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM attendance_types WHERE id = $1 AND worksite_id = $2 LIMIT 1`,
      [parsed.attendanceTypeId, user.worksiteId]
    );
    if (attCheck.rows.length === 0) {
      return NextResponse.json({ error: "指定された勤務区分が見つかりません。" }, { status: 400 });
    }

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO events (
         worksite_id, title, target_date, start_minute, end_minute,
         location, attendance_type_id, counts_as_attendance, counts_work_time,
         counts_onsite, is_fixed, notes, created_by_user_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id`,
      [
        user.worksiteId,
        parsed.title,
        parsed.targetDate,
        parsed.startMinute,
        parsed.endMinute,
        parsed.location,
        parsed.attendanceTypeId,
        parsed.countsAsAttendance,
        parsed.countsWorkTime,
        parsed.countsOnsite,
        parsed.isFixed,
        parsed.notes,
        user.id,
      ]
    );
    const eventId = inserted.rows[0].id;

    // 複数スタッフ担当登録（重複排除）
    const seen = new Set<string>();
    for (const a of parsed.assignees) {
      if (seen.has(a.staffId)) continue;
      seen.add(a.staffId);
      await db.query(
        `INSERT INTO event_staff_assignments (event_id, staff_id, role_note, is_fixed)
         VALUES ($1,$2,$3,$4)`,
        [eventId, a.staffId, a.roleNote, parsed.isFixed ? a.isFixed : false]
      );
    }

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
      summary: `特別予定「${parsed.title}（${parsed.targetDate} / ${attCheck.rows[0].name} / 担当${seen.size}名）」を登録しました`,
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
