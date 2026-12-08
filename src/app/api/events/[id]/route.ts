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

const updateEventSchema = z.object({
  title: z.string().trim().min(1, "予定名を入力してください。").max(120),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
  location: z.string().trim().max(120).optional().default(""),
  attendanceTypeId: z.string().uuid(),
  countsAsAttendance: z.boolean(),
  countsWorkTime: z.boolean(),
  countsOnsite: z.boolean(),
  isFixed: z.boolean(),
  notes: z.string().trim().max(500).optional().default(""),
  assignees: z.array(assigneeSchema).min(1, "担当スタッフを1名以上選択してください。"),
  lockVersion: z.number().int().min(1),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("events:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id } = await context.params;
    const parsed = updateEventSchema.parse(await req.json());
    if (parsed.startMinute >= parsed.endMinute) {
      return NextResponse.json(
        { error: "終了時間は開始時間より後に設定してください。" },
        { status: 400 }
      );
    }

    const db = await getDb();
    const existingRes = await db.query<{
      id: string;
      title: string;
      lock_version: number;
    }>(
      `SELECT id, title, lock_version FROM events WHERE id = $1 AND worksite_id = $2 LIMIT 1`,
      [id, user.worksiteId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return NextResponse.json({ error: "対象の特別予定が見つかりません。" }, { status: 404 });
    }
    if (existing.lock_version !== parsed.lockVersion) {
      return NextResponse.json(
        {
          error: "他の管理者がこの特別予定を更新しました。画面を再読み込みしてください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }

    const upd = await db.query<{ lock_version: number }>(
      `UPDATE events
       SET title = $1,
           target_date = $2,
           start_minute = $3,
           end_minute = $4,
           location = $5,
           attendance_type_id = $6,
           counts_as_attendance = $7,
           counts_work_time = $8,
           counts_onsite = $9,
           is_fixed = $10,
           notes = $11,
           lock_version = lock_version + 1,
           updated_at = NOW()
       WHERE id = $12 AND worksite_id = $13 AND lock_version = $14
       RETURNING lock_version`,
      [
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
        id,
        user.worksiteId,
        parsed.lockVersion,
      ]
    );
    if (upd.rows.length === 0) {
      return NextResponse.json({ error: "同時編集が競合しました。" }, { status: 409 });
    }

    await db.query(`DELETE FROM event_staff_assignments WHERE event_id = $1`, [id]);
    const seen = new Set<string>();
    for (const a of parsed.assignees) {
      if (seen.has(a.staffId)) continue;
      seen.add(a.staffId);
      await db.query(
        `INSERT INTO event_staff_assignments (event_id, staff_id, role_note, is_fixed)
         VALUES ($1,$2,$3,$4)`,
        [id, a.staffId, a.roleNote, parsed.isFixed ? a.isFixed : false]
      );
    }

    const loaded = await loadEventsWithConflicts(
      user.organizationId,
      user.worksiteId,
      parsed.targetDate.slice(0, 7)
    );
    const updatedEvent = loaded.events.find((e) => e.id === id);

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "event.update",
      entityType: "event",
      entityId: id,
      summary: `特別予定「${parsed.title}（${parsed.targetDate}）」を更新しました`,
      before: existing,
      after: parsed,
    });

    return NextResponse.json({
      ok: true,
      lockVersion: upd.rows[0].lock_version,
      conflicts: updatedEvent?.conflicts ?? [],
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("events:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id } = await context.params;
    const db = await getDb();

    const del = await db.query<{ id: string; title: string; target_date: string }>(
      `DELETE FROM events WHERE id = $1 AND worksite_id = $2
       RETURNING id, title, target_date::text AS target_date`,
      [id, user.worksiteId]
    );
    if (del.rows.length === 0) {
      return NextResponse.json({ error: "対象の特別予定が見つかりません。" }, { status: 404 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "event.delete",
      entityType: "event",
      entityId: id,
      summary: `特別予定「${del.rows[0].title}（${del.rows[0].target_date}）」を削除しました`,
      before: del.rows[0],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
