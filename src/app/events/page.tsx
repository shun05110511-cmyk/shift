import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { loadEventsWithConflicts } from "@/lib/events/queries";
import { AppShell } from "@/components/AppShell";
import { EventsClient } from "@/components/EventsClient";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "events:write")) {
    return renderAccessDenied(user, "講座・特別予定管理", "events:write");
  }

  const data = user.worksiteId
    ? await loadEventsWithConflicts(user.organizationId, user.worksiteId)
    : { events: [], staff: [], attendanceTypes: [] };

  return (
    <AppShell
      user={user}
      pageTitle="講座・特別予定管理"
      pageSubtitle="講座・研修・学会・出勤扱い等の複数担当・時間帯・固定予定・競合検知"
    >
      <EventsClient
        initialEvents={data.events}
        staff={data.staff}
        attendanceTypes={data.attendanceTypes}
      />
    </AppShell>
  );
}
