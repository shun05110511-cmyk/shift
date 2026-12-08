import React from "react";
import { getStore } from "@/lib/db/store";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { hasPermission } from "@/lib/auth/permissions";
import { AppShell } from "@/components/AppShell";
import {
  DayTimeRulesClient,
  type SkillItem,
  type WorksiteSettings,
} from "@/components/DayTimeRulesClient";
import type {
  CalendarExceptionRow,
  StaffingRequirementRow,
} from "@/lib/rules/validators";

export const dynamic = "force-dynamic";

export default async function DayTimeRulesPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "rules:read")) {
    return renderAccessDenied(user, "曜日・時間帯別ルール設定", "rules:read");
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

  const { worksite, requirements, exceptions, skills } = user.worksiteId
    ? await store.read((r) => {
        const wsRow = r.byId("worksites", user.worksiteId!);
        const ws: WorksiteSettings | null = wsRow
          ? {
              id: wsRow.id,
              name: String(wsRow.name),
              slot_interval_minutes: Number(
                wsRow.slot_interval_minutes
              ) as WorksiteSettings["slot_interval_minutes"],
              settings_json:
                (wsRow.settings_json as WorksiteSettings["settings_json"]) ?? {},
            }
          : null;

        const allSkills = r.all("skills");
        const skillById = new Map(allSkills.map((sk) => [sk.id, sk]));

        const reqRows: StaffingRequirementRow[] = r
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
            return compareNullableAsc(
              a.start_minute as number | null,
              b.start_minute as number | null
            );
          })
          .map((sr) => ({
            id: sr.id,
            scope: sr.scope as StaffingRequirementRow["scope"],
            day_of_week:
              sr.day_of_week === null || sr.day_of_week === undefined
                ? null
                : Number(sr.day_of_week),
            target_date: sr.target_date ? String(sr.target_date) : null,
            band_code: sr.band_code as StaffingRequirementRow["band_code"],
            start_minute:
              sr.start_minute === null || sr.start_minute === undefined
                ? null
                : Number(sr.start_minute),
            end_minute:
              sr.end_minute === null || sr.end_minute === undefined
                ? null
                : Number(sr.end_minute),
            min_headcount: Number(sr.min_headcount ?? 0),
            recommended_headcount: Number(sr.recommended_headcount ?? 0),
            required_skill_id: sr.required_skill_id ? String(sr.required_skill_id) : null,
            required_skill_name: sr.required_skill_id
              ? ((skillById.get(String(sr.required_skill_id))?.name as string | undefined) ?? null)
              : null,
            required_skill_count: Number(sr.required_skill_count ?? 0),
            is_hard: Boolean(sr.is_hard),
            is_active: Boolean(sr.is_active),
          }));

        const excRows: CalendarExceptionRow[] = r
          .filter("calendar_exceptions", (ce) => ce.worksite_id === user.worksiteId)
          .sort((a, b) => String(a.target_date ?? "").localeCompare(String(b.target_date ?? "")))
          .map((ce) => ({
            id: ce.id,
            target_date: String(ce.target_date),
            exception_type: ce.exception_type as CalendarExceptionRow["exception_type"],
            name: String(ce.name),
            is_closed: Boolean(ce.is_closed),
            notes: String(ce.notes ?? ""),
          }));

        const skillRows: SkillItem[] = allSkills
          .filter((sk) => sk.organization_id === user.organizationId && Boolean(sk.is_active))
          .sort(
            (a, b) =>
              String(a.category ?? "").localeCompare(String(b.category ?? "")) ||
              String(a.name ?? "").localeCompare(String(b.name ?? ""))
          )
          .map((sk) => ({
            id: sk.id,
            category: String(sk.category),
            name: String(sk.name),
          }));

        return {
          worksite: ws,
          requirements: reqRows,
          exceptions: excRows,
          skills: skillRows,
        };
      })
    : {
        worksite: null as WorksiteSettings | null,
        requirements: [] as StaffingRequirementRow[],
        exceptions: [] as CalendarExceptionRow[],
        skills: [] as SkillItem[],
      };

  return (
    <AppShell
      user={user}
      pageTitle="曜日・時間帯別ルール設定"
      pageSubtitle="曜日別・時間帯別必要人数（30分/15分）・祝日・臨時休業・特定日例外設定"
    >
      <DayTimeRulesClient
        initialWorksite={worksite}
        initialRequirements={requirements}
        initialExceptions={exceptions}
        skills={skills}
        canWrite={hasPermission(user.permissions, "rules:write")}
      />
    </AppShell>
  );
}
