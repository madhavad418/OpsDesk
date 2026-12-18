"use client";

import { use, useMemo } from "react";
import { ScrollText, Users, CalendarClock, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { AuditTable } from "@/components/shared/audit-table";
import { SummaryStrip } from "@/components/shared/summary-strip";
import { useApi } from "@/hooks/use-api";
import { fmtDateTime } from "@/lib/format";

interface Entry { id: string; actorName: string; action: string; createdAt: string }

export default function AuditPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  // A wide, unfiltered slice purely for the headline figures — the table
  // below runs its own filtered, paginated query.
  const { data } = useApi<{ entries: Entry[]; total: number }>(
    `/api/projects/${slug}/audit?entity=all&actor=all&page=1`
  );

  // Read the clock outside the memo — a memo body must stay pure.
  const today = new Date().toISOString().slice(0, 10);
  const week = new Date(new Date().getTime() - 6 * 864e5).toISOString().slice(0, 10);

  const stats = useMemo(() => {
    const rows = data?.entries ?? [];
    const busiest = [...rows.reduce((m, e) => m.set(e.actorName, (m.get(e.actorName) ?? 0) + 1), new Map<string, number>())]
      .sort((a, b) => b[1] - a[1])[0];
    return {
      total: data?.total ?? 0,
      today: rows.filter((e) => e.createdAt.slice(0, 10) === today).length,
      week: rows.filter((e) => e.createdAt.slice(0, 10) >= week).length,
      people: new Set(rows.map((e) => e.actorName)).size,
      busiest: busiest?.[0] ?? null,
      latest: rows[0]?.createdAt ?? null,
    };
  }, [data, today, week]);

  return (
    <div>
      <PageHeader
        title="Audit log"
        description="Every change in this project — who, what and when."
        info={<p>A permanent, read-only record written automatically whenever someone changes anything on this project. Nobody can edit or delete entries.</p>}
      />
      <SummaryStrip
        stats={[
          { label: "entries recorded", value: stats.total, icon: ScrollText,
            info: <p>Every audit entry ever written for this project — the all-time total, unaffected by the table filters.</p> },
          { label: "today", value: stats.today, icon: CalendarClock,
            hint: stats.latest ? `last at ${fmtDateTime(stats.latest)}` : undefined,
            info: <p>Entries dated today (UTC) among the latest 50, so a busy day can be higher. The line underneath is the latest entry&apos;s time.</p> },
          { label: "in the last 7 days", value: stats.week, icon: Sparkles,
            info: <p>Entries from today and the 6 days before (UTC), counted among the latest 50 — so never more than 50.</p> },
          { label: "people active", value: stats.people, icon: Users,
            hint: stats.busiest ? `most changes by ${stats.busiest}` : undefined,
            info: <p>Different people in the latest 50 entries. The line underneath names whoever made the most of them.</p> },
        ]}
        note="Figures cover the most recent page of activity; the table below can be filtered and exported in full."
      />
      <AuditTable endpoint={`/api/projects/${slug}/audit`} />
    </div>
  );
}
