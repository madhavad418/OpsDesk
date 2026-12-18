"use client";

import { use } from "react";
import { Siren, ShieldAlert, Clock3, Activity, TrendingUp } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { IncidentLog } from "@/components/safety/incident-log";

/** Safety — incidents, near misses, investigations and corrective actions.
 *  The KPI strip reads the same figures the dashboard shows (KPI-015). */
export default function SafetyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data: summary } = useApi<{ role: string; permissions?: string[] }>(`/api/projects/${slug}/summary`);
  const { data: ops } = useApi<{ safety: { incidents30d: number; nearMisses30d: number; ratePer1000h: number | null; operatingHours30d: number; daysSinceLast: number | null; openInvestigations: number; actionsOverdue: number; critical30d: number } }>(`/api/projects/${slug}/ops`);
  const canManage = summary ? (summary.permissions ? summary.permissions.includes("manage:roster") : ["ADMIN", "PROGRAM_HEAD", "PROJECT_LEAD", "OPS_LEAD"].includes(summary.role)) : false;
  const s = ops?.safety;

  return (
    <div className="space-y-4">
      <PageHeader title="Safety" description="Incidents, near misses, investigations and corrective actions. Near misses are counted separately; a critical incident is always red."
        info={<p>The project&apos;s safety log. Every figure here and on the dashboard&apos;s safety panel is worked out from the incidents listed below.</p>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Incidents (30 days)" value={s?.incidents30d ?? 0} icon={Siren} tone={s?.incidents30d ? "danger" : "success"}
          hint={s?.critical30d ? `${s.critical30d} critical` : "excluding near misses"}
          info={<p>Incidents dated in the last 30 days, every type except Near miss. The line underneath counts the Critical ones.</p>} />
        <StatCard label="Near misses (30 days)" value={s?.nearMisses30d ?? 0} icon={ShieldAlert} tone={s?.nearMisses30d ? "warning" : "success"}
          info={<p>Near misses dated in the last 30 days, kept apart so they never inflate the incident count or rate.</p>} />
        <StatCard label="Rate per 1,000 op. hours" value={s?.ratePer1000h === null || s?.ratePer1000h === undefined ? "—" : String(s.ratePer1000h)} icon={TrendingUp}
          hint={`${s?.operatingHours30d ?? 0}h delivered in 30 days`}
          info={<p>Incidents (30 days) ÷ operating hours × 1,000. Operating hours = completed team-shift hours in the last 30 days; &quot;—&quot; when there are none yet.</p>} />
        <StatCard label="Days since last incident" value={s?.daysSinceLast === null || s?.daysSinceLast === undefined ? "—" : s.daysSinceLast} icon={Clock3}
          info={<p>Days since the most recent incident, near misses not counted. &quot;—&quot; if none has ever been logged.</p>} />
        <StatCard label="Open investigations" value={s?.openInvestigations ?? 0} icon={Activity} tone={s?.openInvestigations ? "warning" : "success"}
          info={<p>Incidents of any date, near misses included, still &quot;open&quot; or &quot;investigating&quot;. Closing one removes it from this count.</p>} />
        <StatCard label="Actions overdue" value={s?.actionsOverdue ?? 0} icon={ShieldAlert} tone={s?.actionsOverdue ? "danger" : "success"}
          info={<p>Open incidents whose corrective action &quot;due by&quot; date has passed. Any overdue action turns the dashboard&apos;s safety status red.</p>} />
      </div>
      <IncidentLog slug={slug} canManage={canManage} />
    </div>
  );
}
