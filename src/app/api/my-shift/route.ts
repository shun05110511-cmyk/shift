import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db/store";
import { requireSessionUser } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

/**
 * スタッフ本人専用の公開済みシフト取得API（非公開案・他スタッフ情報は一切返さない）
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!user.staffId || !user.worksiteId) {
      return NextResponse.json({
        staffLinked: false,
        publishedMonths: [],
        activeVersion: null,
        assignments: [],
      });
    }

    const reqYear = Number(req.nextUrl.searchParams.get("year") || 0);
    const reqMonth = Number(req.nextUrl.searchParams.get("month") || 0);
    const staffId = user.staffId;
    const worksiteId = user.worksiteId;

    const store = await getStore();
    const data = await store.read((r) => {
      const publishedMonths = r
        .filter(
          "schedule_months",
          (sm) => sm.worksite_id === worksiteId && Boolean(sm.published_version_id)
        )
        .map((sm) => {
          const sv = r.byId(
            "schedule_versions",
            String(sm.published_version_id)
          );
          if (!sv || !Boolean(sv.is_published)) return null;
          return {
            month_id: sm.id,
            year: Number(sm.year),
            month: Number(sm.month),
            version_id: sv.id,
            version_no: Number(sv.version_no),
            label: String(sv.label),
            finalized_at: (sv.finalized_at as string | null) ?? null,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .sort((a, b) => b.year - a.year || b.month - a.month);

      const selected =
        (reqYear && reqMonth
          ? publishedMonths.find(
              (m) => m.year === reqYear && m.month === reqMonth
            )
          : null) ??
        publishedMonths[0] ??
        null;

      if (!selected) {
        return {
          publishedMonths: [],
          activeVersion: null,
          assignments: [],
        };
      }

      const attById = new Map(r.all("attendance_types").map((a) => [a.id, a]));
      const myDas = r
        .filter(
          "daily_assignments",
          (da) =>
            da.schedule_version_id === selected.version_id &&
            da.staff_id === staffId
        )
        .sort((a, b) =>
          String(a.target_date).localeCompare(String(b.target_date))
        );

      const myDaIds = new Set(myDas.map((da) => da.id));
      const segsByDaId = new Map<
        string,
        {
          typeName: string;
          symbol: string;
          startMinute: number;
          endMinute: number;
          breakMinutes: number;
          countsOnsite: boolean;
        }[]
      >();

      for (const seg of r.filter("assignment_segments", (s) =>
        myDaIds.has(String(s.daily_assignment_id))
      )) {
        const sat = attById.get(String(seg.attendance_type_id));
        if (!sat) continue;
        const daId = String(seg.daily_assignment_id);
        const list = segsByDaId.get(daId) ?? [];
        list.push({
          typeName: String(sat.name),
          symbol: String(sat.excel_symbol),
          startMinute: Number(seg.start_minute),
          endMinute: Number(seg.end_minute),
          breakMinutes: Number(seg.break_minutes ?? 0),
          countsOnsite: Boolean(seg.counts_onsite),
        });
        segsByDaId.set(daId, list);
      }
      for (const list of segsByDaId.values()) {
        list.sort((a, b) => a.startMinute - b.startMinute);
      }

      const assignments = myDas.map((da) => {
        const primaryAtt = da.primary_attendance_type_id
          ? attById.get(String(da.primary_attendance_type_id))
          : undefined;
        return {
          id: da.id,
          target_date: String(da.target_date),
          display_symbol: String(da.display_symbol ?? ""),
          note: String(da.note ?? ""),
          primary_type_name: primaryAtt ? String(primaryAtt.name) : null,
          bg_color: primaryAtt ? String(primaryAtt.bg_color) : null,
          text_color: primaryAtt ? String(primaryAtt.text_color) : null,
          is_leave_type: primaryAtt ? Boolean(primaryAtt.is_leave_type) : null,
          segments: segsByDaId.get(da.id) ?? [],
        };
      });

      return {
        publishedMonths,
        activeVersion: selected,
        assignments,
      };
    });

    return NextResponse.json({
      staffLinked: true,
      publishedMonths: data.publishedMonths,
      activeVersion: data.activeVersion,
      assignments: data.assignments,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
