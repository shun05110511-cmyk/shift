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

interface EventRecord {
  id: string;
  worksite_id: string;
  title: string;
  target_date: string;
  lock_version: number;
}

interface EventStaffAssignmentRecord {
  id: string;
  event_id: string;
}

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

    const store = await getStore();
    const result = await store.mutate((tx) => {
      const existing = tx.byId<EventRecord>("events", id);
      if (!existing || existing.worksite_id !== user.worksiteId) {
        return { error: "not_found" as const };
      }
      if (Number(existing.lock_version ?? 1) !== parsed.lockVersion) {
        return { error: "optimistic_lock" as const };
      }

      const updated = tx.update<EventRecord>(
        "events",
        id,
        {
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
        },
        parsed.lockVersion
      );
      if (!updated) {
        return { error: "concurrent_conflict" as const };
      }

      tx.deleteWhere<EventStaffAssignmentRecord>(
        "event_staff_assignments",
        (esa) => esa.event_id === id
      );
      const seen = new Set<string>();
      for (const a of parsed.assignees) {
        if (seen.has(a.staffId)) continue;
        seen.add(a.staffId);
        tx.insert("event_staff_assignments", {
          event_id: id,
          staff_id: a.staffId,
          role_note: a.roleNote,
          is_fixed: parsed.isFixed ? a.isFixed : false,
        });
      }

      return {
        error: null,
        existing: {
          id: existing.id,
          title: existing.title,
          lock_version: Number(existing.lock_version ?? 1),
        },
        lockVersion: Number(updated.lock_version),
      };
    });

    if (result.error === "not_found") {
      return NextResponse.json({ error: "対象の特別予定が見つかりません。" }, { status: 404 });
    }
    if (result.error === "optimistic_lock") {
      return NextResponse.json(
        {
          error: "他の管理者がこの特別予定を更新しました。画面を再読み込みしてください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }
    if (result.error === "concurrent_conflict") {
      return NextResponse.json({ error: "同時編集が競合しました。" }, { status: 409 });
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
      before: result.existing,
      after: parsed,
    });

    return NextResponse.json({
      ok: true,
      lockVersion: result.lockVersion,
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
    const store = await getStore();

    const deleted = await store.mutate((tx) => {
      const existing = tx.byId<EventRecord>("events", id);
      if (!existing || existing.worksite_id !== user.worksiteId) {
        return null;
      }
      tx.deleteById("events", id);
      return {
        id: existing.id,
        title: existing.title,
        target_date: String(existing.target_date),
      };
    });

    if (!deleted) {
      return NextResponse.json({ error: "対象の特別予定が見つかりません。" }, { status: 404 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "event.delete",
      entityType: "event",
      entityId: id,
      summary: `特別予定「${deleted.title}（${deleted.target_date}）」を削除しました`,
      before: deleted,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
