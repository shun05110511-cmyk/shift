import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore, type StoreTx } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { ensureMonthAndInitialVersion } from "@/lib/schedules/queries";
import { getMonthDates } from "@/lib/schedules/evaluator";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const versionActionSchema = z.object({
  action: z.enum([
    "create_blank",
    "clone_version",
    "restore_version",
    "apply_events_and_leaves",
    "inherit_prev_month_rules",
  ]),
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  sourceVersionId: z.string().uuid().optional(),
  targetVersionId: z.string().uuid().optional(),
  label: z.string().trim().max(80).optional(),
});

function copyAssignmentsInTx(
  tx: StoreTx,
  fromVersionId: string,
  toVersionId: string
): number {
  const srcAssigns = tx.filter(
    "daily_assignments",
    (da) => da.schedule_version_id === fromVersionId
  );
  const srcIds = new Set(srcAssigns.map((a) => a.id));
  const segsByDaId = new Map<string, Record<string, unknown>[]>();
  for (const s of tx.filter("assignment_segments", (seg) =>
    srcIds.has(String(seg.daily_assignment_id))
  )) {
    const key = String(s.daily_assignment_id);
    const list = segsByDaId.get(key) ?? [];
    list.push(s);
    segsByDaId.set(key, list);
  }

  for (const a of srcAssigns) {
    const newDa = tx.insert("daily_assignments", {
      schedule_version_id: toVersionId,
      staff_id: String(a.staff_id),
      target_date: String(a.target_date),
      primary_attendance_type_id:
        (a.primary_attendance_type_id as string | null) ?? null,
      display_symbol: String(a.display_symbol ?? ""),
      is_locked: Boolean(a.is_locked),
      source: String(a.source),
      note: String(a.note ?? ""),
      lock_version: 1,
    });

    const segs = segsByDaId.get(a.id) ?? [];
    for (const s of segs) {
      tx.insert("assignment_segments", {
        daily_assignment_id: newDa.id,
        attendance_type_id: String(s.attendance_type_id),
        event_id: (s.event_id as string | null) ?? null,
        start_minute: Number(s.start_minute),
        end_minute: Number(s.end_minute),
        break_minutes: Number(s.break_minutes ?? 0),
        counts_work_day: Boolean(s.counts_work_day),
        counts_work_time: Boolean(s.counts_work_time),
        counts_onsite: Boolean(s.counts_onsite),
        counts_am: Boolean(s.counts_am),
        counts_pm: Boolean(s.counts_pm),
        counts_mid: Boolean(s.counts_mid),
        is_locked: Boolean(s.is_locked),
      });
    }
  }

  return srcAssigns.length;
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("schedule:edit");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = versionActionSchema.parse(await req.json());
    const store = await getStore();

    const { monthId } = await ensureMonthAndInitialVersion(
      user.worksiteId,
      parsed.year,
      parsed.month,
      user.id
    );

    if (parsed.action === "inherit_prev_month_rules") {
      const prevYear = parsed.month === 1 ? parsed.year - 1 : parsed.year;
      const prevMonth = parsed.month === 1 ? 12 : parsed.month - 1;

      const inheritResult = await store.mutate((tx) => {
        const prevMonthRec = tx.find(
          "schedule_months",
          (m) =>
            m.worksite_id === user.worksiteId &&
            Number(m.year) === prevYear &&
            Number(m.month) === prevMonth
        );
        if (!prevMonthRec) {
          return { notFound: true as const };
        }

        const prevVer = tx
          .filter(
            "schedule_versions",
            (sv) => sv.schedule_month_id === prevMonthRec.id
          )
          .sort(
            (a, b) =>
              (Boolean(b.is_finalized) ? 1 : 0) -
                (Boolean(a.is_finalized) ? 1 : 0) ||
              Number(b.version_no) - Number(a.version_no)
          )[0];

        tx.update("schedule_months", monthId, {
          inherited_from_month_id: prevMonthRec.id,
        });

        const prevRuleRevisionId =
          (prevVer?.rule_revision_id as string | null) ?? null;
        if (prevRuleRevisionId && parsed.targetVersionId) {
          const targetVer = tx.byId("schedule_versions", parsed.targetVersionId);
          if (targetVer && !Boolean(targetVer.is_finalized)) {
            tx.update("schedule_versions", parsed.targetVersionId, {
              rule_revision_id: prevRuleRevisionId,
            });
          }
        }

        return { notFound: false as const, prevMonthId: prevMonthRec.id };
      });

      if (inheritResult.notFound) {
        return NextResponse.json(
          { error: `前月（${prevYear}年${prevMonth}月）のシフト月データが存在しません。` },
          { status: 404 }
        );
      }

      await writeAuditLog({
        organizationId: user.organizationId,
        actorUserId: user.id,
        action: "schedule_month.inherit_prev_rules",
        entityType: "schedule_month",
        entityId: monthId,
        summary: `${parsed.year}年${parsed.month}月へ前月（${prevYear}年${prevMonth}月）の勤務ルールを引き継ぎました`,
      });

      return NextResponse.json({
        ok: true,
        inheritedFromMonthId: inheritResult.prevMonthId,
      });
    }

    if (parsed.action === "apply_events_and_leaves") {
      if (!parsed.targetVersionId) {
        return NextResponse.json(
          { error: "対象バージョンIDを指定してください。" },
          { status: 400 }
        );
      }

      const targetVersionId = parsed.targetVersionId;
      const dates = getMonthDates(parsed.year, parsed.month);
      const monthStart = dates[0];
      const monthEnd = dates[dates.length - 1];

      const applyResult = await store.mutate((tx) => {
        const ver = tx.find(
          "schedule_versions",
          (sv) => sv.id === targetVersionId && sv.schedule_month_id === monthId
        );
        if (!ver) {
          return { status: "not_found" as const };
        }
        if (Boolean(ver.is_finalized)) {
          return { status: "finalized" as const };
        }

        // 1. 承認済み有休・確定勤務不可（hard_mandatory）を反映
        const worksiteAtts = tx.filter(
          "attendance_types",
          (a) => a.worksite_id === user.worksiteId
        );
        const attByCode = new Map(worksiteAtts.map((a) => [String(a.code), a]));
        const attById = new Map(worksiteAtts.map((a) => [a.id, a]));

        const worksiteWindowIds = new Set(
          tx
            .filter("request_windows", (rw) => rw.worksite_id === user.worksiteId)
            .map((rw) => rw.id)
        );

        const leaves = tx.filter("availability_requests", (ar) => {
          if (!worksiteWindowIds.has(String(ar.request_window_id))) return false;
          const td = String(ar.target_date);
          if (td < monthStart || td > monthEnd) return false;
          if (ar.status !== "approved" && ar.status !== "partially_approved") {
            return false;
          }
          if (ar.request_type === "paid_leave") return true;
          return (
            ar.priority_mode === "hard_mandatory" &&
            (ar.request_type === "day_off" ||
              ar.request_type === "unavailable_all_day")
          );
        });

        let appliedLeaves = 0;
        for (const lv of leaves) {
          const typeObj =
            lv.request_type === "paid_leave"
              ? attByCode.get("PAID_LEAVE")
              : attByCode.get("REQ_OFF") ?? attByCode.get("OFF");
          if (!typeObj) continue;

          const staffId = String(lv.staff_id);
          const targetDate = String(lv.target_date);
          const existing = tx.find(
            "daily_assignments",
            (da) =>
              da.schedule_version_id === targetVersionId &&
              da.staff_id === staffId &&
              da.target_date === targetDate
          );
          if (existing) {
            tx.deleteWhere(
              "assignment_segments",
              (seg) => seg.daily_assignment_id === existing.id
            );
            tx.update("daily_assignments", existing.id, {
              primary_attendance_type_id: typeObj.id,
              display_symbol: String(typeObj.excel_symbol),
              is_locked: true,
              source: "leave",
              note: "確定休暇取り込み",
            });
          } else {
            tx.insert("daily_assignments", {
              schedule_version_id: targetVersionId,
              staff_id: staffId,
              target_date: targetDate,
              primary_attendance_type_id: typeObj.id,
              display_symbol: String(typeObj.excel_symbol),
              is_locked: true,
              source: "leave",
              note: "確定休暇取り込み",
              lock_version: 1,
            });
          }
          appliedLeaves += 1;
        }

        // 2. 固定特別予定（講座・研修等）を反映
        const fixedEvents = tx.filter(
          "events",
          (e) =>
            e.worksite_id === user.worksiteId &&
            Boolean(e.is_fixed) &&
            String(e.target_date) >= monthStart &&
            String(e.target_date) <= monthEnd
        );
        const fixedEventById = new Map(fixedEvents.map((e) => [e.id, e]));
        const eventStaffLinks = tx.filter("event_staff_assignments", (esa) =>
          fixedEventById.has(String(esa.event_id))
        );

        let appliedEvents = 0;
        for (const esa of eventStaffLinks) {
          const ev = fixedEventById.get(String(esa.event_id));
          if (!ev) continue;
          const att = attById.get(String(ev.attendance_type_id));
          if (!att) continue;

          const staffId = String(esa.staff_id);
          const targetDate = String(ev.target_date);
          const existing = tx.find(
            "daily_assignments",
            (da) =>
              da.schedule_version_id === targetVersionId &&
              da.staff_id === staffId &&
              da.target_date === targetDate
          );
          // 確定休暇が入っているセルは勝手に上書きしない（仕様書第10章: 競合として保護）
          if (existing?.source === "leave") {
            continue;
          }

          let dailyId: string;
          if (existing) {
            dailyId = existing.id;
            tx.update("daily_assignments", dailyId, {
              primary_attendance_type_id: String(ev.attendance_type_id),
              display_symbol: String(att.excel_symbol),
              is_locked: true,
              source: "event",
              note: String(ev.title),
            });
            tx.deleteWhere(
              "assignment_segments",
              (seg) => seg.daily_assignment_id === dailyId
            );
          } else {
            const ins = tx.insert("daily_assignments", {
              schedule_version_id: targetVersionId,
              staff_id: staffId,
              target_date: targetDate,
              primary_attendance_type_id: String(ev.attendance_type_id),
              display_symbol: String(att.excel_symbol),
              is_locked: true,
              source: "event",
              note: String(ev.title),
              lock_version: 1,
            });
            dailyId = ins.id;
          }

          tx.insert("assignment_segments", {
            daily_assignment_id: dailyId,
            attendance_type_id: String(ev.attendance_type_id),
            event_id: ev.id,
            start_minute: Number(ev.start_minute),
            end_minute: Number(ev.end_minute),
            break_minutes: 0,
            counts_work_day: Boolean(ev.counts_as_attendance),
            counts_work_time: Boolean(ev.counts_work_time),
            counts_onsite: Boolean(ev.counts_onsite),
            counts_am: false,
            counts_pm: false,
            counts_mid: false,
            is_locked: true,
          });
          appliedEvents += 1;
        }

        tx.update("schedule_versions", targetVersionId, {
          lock_version: Number(ver.lock_version ?? 1) + 1,
        });

        return { status: "ok" as const, appliedLeaves, appliedEvents };
      });

      if (applyResult.status === "not_found") {
        return NextResponse.json(
          { error: "対象バージョンが見つかりません。" },
          { status: 404 }
        );
      }
      if (applyResult.status === "finalized") {
        return NextResponse.json(
          {
            error:
              "確定済みバージョンは直接変更できません。新バージョンを複製してから実行してください。",
          },
          { status: 400 }
        );
      }

      await writeAuditLog({
        organizationId: user.organizationId,
        actorUserId: user.id,
        action: "schedule_version.apply_events_and_leaves",
        entityType: "schedule_version",
        entityId: targetVersionId,
        summary: `確定休暇(${applyResult.appliedLeaves}件)および固定特別予定(${applyResult.appliedEvents}件)を取り込みました`,
      });

      return NextResponse.json({
        ok: true,
        appliedLeaves: applyResult.appliedLeaves,
        appliedEvents: applyResult.appliedEvents,
      });
    }

    // 新規バージョン作成（create_blank / clone_version / restore_version）
    const created = await store.mutate((tx) => {
      const monthVersions = tx.filter(
        "schedule_versions",
        (sv) => sv.schedule_month_id === monthId
      );
      const maxNo = monthVersions.reduce(
        (m, sv) => Math.max(m, Number(sv.version_no ?? 0)),
        0
      );
      const nextNo = maxNo + 1;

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
            a.default_end_minute == null ? null : Number(a.default_end_minute),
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

      const commonRuleSetIds = new Set(
        tx
          .filter(
            "rule_sets",
            (rs) =>
              rs.worksite_id === user.worksiteId &&
              rs.scope === "common" &&
              Boolean(rs.is_active)
          )
          .map((rs) => rs.id)
      );
      const latestRev = tx
        .filter("rule_revisions", (rv) =>
          commonRuleSetIds.has(String(rv.rule_set_id))
        )
        .sort((a, b) => Number(b.revision_no) - Number(a.revision_no))[0];

      const defaultLabel =
        parsed.action === "restore_version"
          ? `第${nextNo}案（過去版から復元）`
          : parsed.action === "clone_version"
            ? `第${nextNo}案（修正版）`
            : `第${nextNo}案`;
      const finalLabel = parsed.label || defaultLabel;

      const ins = tx.insert("schedule_versions", {
        schedule_month_id: monthId,
        version_no: nextNo,
        label: finalLabel,
        status: "draft",
        parent_version_id: parsed.sourceVersionId ?? null,
        rule_revision_id: latestRev?.id ?? null,
        attendance_types_snapshot: attSnapshot,
        summary_metrics_json: {},
        is_finalized: false,
        is_published: false,
        finalized_at: null,
        finalized_by_user_id: null,
        created_by_user_id: user.id,
        lock_version: 1,
      });

      let copiedCount = 0;
      if (
        (parsed.action === "clone_version" ||
          parsed.action === "restore_version") &&
        parsed.sourceVersionId
      ) {
        copiedCount = copyAssignmentsInTx(tx, parsed.sourceVersionId, ins.id);
      }

      return {
        newVersionId: ins.id,
        nextNo,
        label: finalLabel,
        copiedCount,
      };
    });

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: `schedule_version.${parsed.action}`,
      entityType: "schedule_version",
      entityId: created.newVersionId,
      summary: `${parsed.year}年${parsed.month}月 シフト「${created.label}」を作成しました（複製セル: ${created.copiedCount}件）`,
    });

    return NextResponse.json(
      { id: created.newVersionId, versionNo: created.nextNo, label: created.label },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
