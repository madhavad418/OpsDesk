"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  Dices, Download, Loader2, Sparkles, AlertTriangle, CheckCircle2, Clock3, XCircle, ShieldQuestion,
} from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { EmptyState } from "@/components/shared/empty-state";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import { downloadCsv } from "@/lib/csv";
import { fmtDate } from "@/lib/format";
import { surpriseCadence } from "@/lib/surprise-label";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";

type RowStatus = "pending" | "submitted" | "cleared" | "failed";

interface Row {
  employeeId: string; name: string; jobRole: string; email?: string; phone?: string;
  status: RowStatus; completedAt?: string; result?: string; daysLeft: number;
}

interface SurpriseControl {
  id: string; name: string; key: string;
  config: { enabled: boolean; intervalDays: number; anchorDay: number; percent: number; cooldownDays: number; requireBaseline: boolean };
  nextDueOn: string | null;
  draw: null | {
    id: string; drawnOn: string; dueBy: string; poolSize: number;
    automatic: boolean; eligibleCount: number;
    rows: Row[];
    counts: Record<RowStatus, number>;
  };
}

const STATUS_META: Record<RowStatus, { label: string; icon: typeof Clock3; cls: string }> = {
  pending: { label: "Test pending — please upload", icon: Clock3, cls: "text-amber-600 dark:text-amber-400" },
  submitted: { label: "Uploaded · awaiting senior review", icon: Sparkles, cls: "text-violet-600 dark:text-violet-300" },
  cleared: { label: "Cleared", icon: CheckCircle2, cls: "text-emerald-600 dark:text-emerald-400" },
  failed: { label: "Failed", icon: XCircle, cls: "text-destructive" },
};

export function SurpriseTab({
  slug, canRecord, onUpload,
}: {
  slug: string;
  canRecord: boolean;
  onUpload: () => void;
}) {
  const { data, error, loading, refresh } = useApi<{ controls: SurpriseControl[] }>(
    `/api/projects/${slug}/surprise`
  );
  const [drawing, setDrawing] = useState<string | null>(null);

  async function drawNow(c: SurpriseControl) {
    if (!confirm(`Draw a new random round for ${c.name}? The people picked will be asked for a fresh test.`)) return;
    setDrawing(c.id);
    try {
      const res = (await apiSend(`/api/projects/${slug}/surprise`, "POST", { controlId: c.id })) as unknown as SurpriseControl;
      toast.success(`${res.draw?.rows.length ?? 0} picked for a random ${c.name}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to draw");
    } finally {
      setDrawing(null);
    }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  if (!data.controls.length) {
    return (
      <EmptyState
        icon={Dices}
        title="Random testing is off"
        description="Open a control in the Controls tab, switch on Random testing, and the system will start drawing random rounds — e.g. 10% of drivers every 30 days, skipping anyone picked in the last 3 months."
      />
    );
  }

  return (
    <div className="space-y-4">
      {data.controls.map((c, i) => {
        const draw = c.draw;
        const overdue = draw ? draw.rows.some((r) => r.status === "pending" && r.daysLeft < 0) : false;
        return (
          <BlurFade key={c.id} delay={Math.min(i * 0.05, 0.2)}>
            <Card className="p-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10">
                  <Dices className="size-4 text-primary" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold">{c.name}</span>
                    <InfoHint title={`Random ${c.name}`}>
                      <p>Each round draws at random from the <b>rotation</b> — active team members this control applies to{c.config.requireBaseline ? " with an approved first-time test" : ""}. Only those drawn owe a test, dated on or after the draw day.</p>
                    </InfoHint>
                    <Badge variant="outline" className="font-normal">
                      {c.config.percent}% {surpriseCadence(c.config)}
                      <InfoHint title="Share and schedule">
                        <p>Each round aims for {c.config.percent}% of the rotation, rounded up (at least 1), drawn {surpriseCadence(c.config)} by the daily automatic sweep.</p>
                      </InfoHint>
                    </Badge>
                    <Badge variant="outline" className="font-normal text-muted-foreground">
                      eligible again after {c.config.cooldownDays}d
                      <InfoHint title="Cooldown">
                        <p>Anyone drawn in the last {c.config.cooldownDays} days is left out — a hard rule; the round picks fewer rather than repeat anyone.</p>
                      </InfoHint>
                    </Badge>
                    {c.config.requireBaseline ? (
                      <Badge variant="outline" className="font-normal text-muted-foreground">
                        first-time test required
                        <InfoHint title="First-time test required">
                          <p>People with no approved test yet aren&rsquo;t in the rotation and show &ldquo;First-time test needed&rdquo;.</p>
                        </InfoHint>
                      </Badge>
                    ) : null}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {draw
                      ? `Round drawn ${fmtDate(draw.drawnOn)} ${draw.automatic ? "automatically" : "by hand"} · ${draw.rows.length} of ${draw.poolSize} people · results due ${fmtDate(draw.dueBy)}`
                      : "No round drawn yet — the daily sweep will pick one up."}
                    {c.nextDueOn ? ` · next automatic draw ${fmtDate(c.nextDueOn)}` : ""}
                    <InfoHint title="Latest round" className="ml-1 align-middle">
                      <p>{draw ? <><b>{draw.rows.length} of {draw.poolSize}</b> = people drawn out of the rotation. </> : null}Results are due at the next draw: the first {c.config.intervalDays <= 14 ? "scheduled weekday" : "scheduled day of the month"} at least {Math.max(1, c.config.intervalDays - 6)} days after the last round.</p>
                    </InfoHint>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  {draw?.rows.length ? (
                    <Button variant="outline" size="sm" onClick={() => downloadCsv(
                      `${slug}-random-${c.key.toLowerCase()}-${draw.drawnOn}.csv`,
                      draw.rows.map((r) => ({
                        Name: r.name, Role: r.jobRole, Email: r.email ?? "", Phone: r.phone ?? "",
                        Control: c.name, Drawn: draw.drawnOn, Due: draw.dueBy,
                        Status: STATUS_META[r.status].label,
                        Completed: r.completedAt ?? "", Result: r.result ?? "",
                      }))
                    )}>
                      <Download className="size-3.5" /> Export list
                    </Button>
                  ) : null}
                  {canRecord ? (
                    <Button size="sm" className="press-scale" disabled={drawing === c.id}
                      onClick={() => drawNow(c)}>
                      {drawing === c.id ? <Loader2 className="size-3.5 animate-spin" /> : <Dices className="size-3.5" />}
                      Draw now
                    </Button>
                  ) : null}
                </div>
              </div>

              {draw?.rows.length ? (
                <>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    {(["pending", "submitted", "cleared", "failed"] as const).map((s) => (
                      <span key={s} className={cn(
                        "flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold",
                        draw.counts[s] ? STATUS_META[s].cls : "text-muted-foreground/60"
                      )}>
                        {STATUS_META[s].label.split(" —")[0]} <span className="tabular-nums">{draw.counts[s]}</span>
                      </span>
                    ))}
                    <InfoHint title="Round progress">
                      <p><b>Test pending</b> — nothing filed since the draw day; <b>Uploaded</b> — filed, not yet approved. <b>Cleared</b> — approved and not failed; <b>Failed</b> — the result was a fail.</p>
                    </InfoHint>
                    {overdue ? (
                      <span className="flex items-center gap-1.5 rounded-full border border-destructive/40 px-2.5 py-1 font-semibold text-destructive">
                        <AlertTriangle className="size-3" /> past due {fmtDate(draw.dueBy)}
                      </span>
                    ) : null}
                    {canRecord && draw.counts.pending ? (
                      <Button variant="ghost" size="sm" className="h-7" onClick={onUpload}>
                        <Sparkles className="size-3.5" /> Upload results
                      </Button>
                    ) : null}
                  </div>

                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[520px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b text-left text-xs text-muted-foreground">
                          <th className="py-2 font-semibold">
                            <span className="inline-flex items-center gap-1">
                              Team member
                              <InfoHint title="Team member"><p>Everyone drawn this round, in the order they were drawn.</p></InfoHint>
                            </span>
                          </th>
                          <th className="py-2 font-semibold">
                            <span className="inline-flex items-center gap-1">
                              Status
                              <InfoHint title="Status"><p>Worked out live from their records of this check dated on or after the draw day.</p></InfoHint>
                            </span>
                          </th>
                          <th className="py-2 font-semibold">
                            <span className="inline-flex items-center gap-1">
                              Result filed
                              <InfoHint title="Result filed"><p>Date and result of the latest record filed on or after the draw day, approved or not.</p></InfoHint>
                            </span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {draw.rows.map((r) => {
                          const meta = STATUS_META[r.status];
                          const Icon = meta.icon;
                          return (
                            <tr key={r.employeeId} className="border-b last:border-0">
                              <td className="py-1.5">
                                <div className="text-[13px] font-medium">{r.name}</div>
                                <div className="text-[10px] text-muted-foreground">{r.jobRole}</div>
                              </td>
                              <td className={cn("py-1.5 text-xs font-medium", meta.cls)}>
                                <span className="flex items-center gap-1.5">
                                  <Icon className="size-3.5 shrink-0" /> {meta.label}
                                </span>
                                {r.status === "pending" && r.daysLeft < 0 ? (
                                  <span className="text-[10px] font-normal text-destructive">
                                    {Math.abs(r.daysLeft)} days past the due date
                                  </span>
                                ) : null}
                              </td>
                              <td className="py-1.5 text-xs text-muted-foreground">
                                {r.completedAt ? `${fmtDate(r.completedAt)} · ${r.result}` : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : draw ? (
                <div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <ShieldQuestion className="size-3.5" />
                  {draw.poolSize === 0
                    ? "Nobody is in the rotation yet — no one has a first-time test on file."
                    : `Nobody was eligible — all ${draw.poolSize} people in the rotation were drawn within the last ${c.config.cooldownDays} days, and that rule is never bent.`}
                </div>
              ) : null}
            </Card>
          </BlurFade>
        );
      })}
    </div>
  );
}
