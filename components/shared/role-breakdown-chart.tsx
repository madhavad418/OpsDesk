"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Pencil } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { apiSend } from "@/hooks/use-api";
import { ALL_COHORTS, JOB_ROLES } from "@/lib/constants";
import { cn } from "@/lib/utils";

export interface BreakdownRow { key: string; active: number; inactive: number; pipeline: number }

/** Full active/pipeline/inactive split by whichever key is picked, biggest
 *  headcount first. */
function breakdown(employees: { status: string }[], keyOf: (e: { status: string }) => string): BreakdownRow[] {
  const byKey = new Map<string, BreakdownRow>();
  for (const e of employees) {
    const k = keyOf(e);
    const r = byKey.get(k) ?? { key: k, active: 0, inactive: 0, pipeline: 0 };
    if (e.status === "active") r.active++;
    else if (e.status === "pipeline") r.pipeline++;
    else r.inactive++;
    byKey.set(k, r);
  }
  return [...byKey.values()].sort((a, b) => (b.active + b.inactive + b.pipeline) - (a.active + a.inactive + a.pipeline));
}

const sum = (m?: Record<string, number>) => (m ? Object.values(m).reduce((a, b) => a + b, 0) : 0);

/** Headcount by role or cohort as a plain table, switchable — a stacked bar
 *  looked precise without being readable (you cannot tell 4 from 6 by eye),
 *  so the numbers lead and a thin share bar sits under the name for
 *  proportion only. Demand, Pipeline and Deficit are plain saved numbers
 *  alongside — no roster logic beyond active minus target.
 *
 *  Both views are editable and store through the hiring API (the same numbers
 *  as the Hiring tab): the Role view saves one number per role project-wide;
 *  the Cohort view expands each cohort to per-role inputs and saves one scope
 *  per cohort. Pipeline is the typed hiring number plus roster people whose
 *  status is Pipeline. */
export function RoleBreakdownChart({
  slug, employees, roleTargets, cohortTargets, rolePipeline, cohortPipeline, canManage, onDemandSaved, title = "Team by", className,
}: {
  slug: string;
  employees: { jobRole: string; cohort?: string; status: string }[];
  /** Project-wide demand per role — what Set demand edits. */
  roleTargets?: Record<string, number>;
  /** Demand per cohort, role within cohort — summed to one number per cohort. */
  cohortTargets?: Record<string, Record<string, number>>;
  /** Typed hiring pipeline per role (project-wide) and per cohort/role. */
  rolePipeline?: Record<string, number>;
  cohortPipeline?: Record<string, Record<string, number>>;
  /** Shows "Set demand & pipeline" and lets them be edited (both views). */
  canManage?: boolean;
  /** Called after a successful save so the caller can refetch and pass the
   *  new numbers back down. */
  onDemandSaved?: () => void;
  title?: string;
  className?: string;
}) {
  const [groupBy, setGroupBy] = useState<"role" | "cohort">("role");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<{ demand: Record<string, string>; pipeline: Record<string, string> }>({ demand: {}, pipeline: {} });
  const [saving, setSaving] = useState(false);
  const rows = useMemo(() => {
    const base = breakdown(employees, groupBy === "role" ? (e) => (e as typeof employees[number]).jobRole : (e) => (e as typeof employees[number]).cohort || "Unassigned");
    if (groupBy === "role") return base;
    // A cohort with saved numbers but nobody on the roster yet still deserves
    // a row — otherwise its demand is invisible here.
    const present = new Set(base.map((r) => r.key));
    const extra = [...new Set([...Object.keys(cohortTargets ?? {}), ...Object.keys(cohortPipeline ?? {})])]
      .filter((c) => !present.has(c))
      .sort()
      .map((key) => ({ key, active: 0, inactive: 0, pipeline: 0 }));
    return [...base, ...extra];
  }, [employees, groupBy, cohortTargets, cohortPipeline]);

  /** Every role worth planning for: the canonical list plus anything already
   *  on the roster or carrying saved numbers — the Hiring tab's own set. */
  const allRoles = useMemo(() => {
    const known = new Set<string>(JOB_ROLES);
    const extra = new Set<string>([
      ...employees.map((e) => e.jobRole),
      ...Object.keys(roleTargets ?? {}), ...Object.keys(rolePipeline ?? {}),
      ...Object.values(cohortTargets ?? {}).flatMap(Object.keys),
      ...Object.values(cohortPipeline ?? {}).flatMap(Object.keys),
    ]);
    return [...JOB_ROLES, ...[...extra].filter((r) => r && !known.has(r)).sort()];
  }, [employees, roleTargets, rolePipeline, cohortTargets, cohortPipeline]);

  if (!employees.length) return null;

  const targetOf = (key: string): number | null => {
    if (groupBy === "role") return roleTargets?.[key] ?? null;
    const byRole = cohortTargets?.[key];
    return byRole ? sum(byRole) : null;
  };
  /** Typed pipeline for a row — the saved number, not counting roster people. */
  const typedPipelineOf = (key: string) => (groupBy === "role" ? rolePipeline?.[key] : sum(cohortPipeline?.[key])) ?? 0;
  const showDemand = groupBy === "role" ? !!roleTargets : !!cohortTargets;
  const editable = !!canManage;

  /** Live roster counts for one cohort × role — the nested editor's hints. */
  const cohortRoleCounts = (cohort: string, role: string) => {
    let active = 0, pipeline = 0;
    for (const e of employees) {
      if (e.jobRole !== role || (e.cohort || "Unassigned") !== cohort) continue;
      if (e.status === "active") active++;
      else if (e.status === "pipeline") pipeline++;
    }
    return { active, pipeline };
  };
  /** Draft total for one cohort — what the summary row shows while editing. */
  const draftSum = (cohort: string, kind: "demand" | "pipeline") =>
    allRoles.reduce((n, role) => n + (Number(draft[kind][`${cohort}|${role}`]) || 0), 0);

  const totals = rows.reduce(
    (acc, r) => ({
      active: acc.active + r.active,
      pipeline: acc.pipeline + r.pipeline + typedPipelineOf(r.key),
      inactive: acc.inactive + r.inactive,
      all: acc.all + r.active + r.pipeline + r.inactive,
      demand: acc.demand + (targetOf(r.key) ?? 0),
    }),
    { active: 0, pipeline: 0, inactive: 0, all: 0, demand: 0 }
  );

  const cell = (n: number, tone?: string) =>
    n === 0
      ? <span className="text-muted-foreground/40">—</span>
      : <span className={cn("font-semibold tabular-nums", tone)}>{n}</span>;
  const deficitCell = (active: number, target: number | null) => {
    if (target === null) return <span className="text-muted-foreground/40">—</span>;
    const d = active - target;
    return <span className={cn("font-semibold tabular-nums", d < 0 ? "text-[#d03b3b]" : "text-emerald-600 dark:text-emerald-400")}>{d > 0 ? `+${d}` : d}</span>;
  };

  function startEdit() {
    if (groupBy === "role") {
      setDraft({
        demand: Object.fromEntries(rows.map((r) => [r.key, targetOf(r.key) ? String(targetOf(r.key)) : ""])),
        pipeline: Object.fromEntries(rows.map((r) => [r.key, typedPipelineOf(r.key) ? String(typedPipelineOf(r.key)) : ""])),
      });
    } else {
      // One draft slot per cohort × role, seeded from that cohort's saved numbers.
      const demand: Record<string, string> = {}, pipeline: Record<string, string> = {};
      for (const r of rows) for (const role of allRoles) {
        demand[`${r.key}|${role}`] = cohortTargets?.[r.key]?.[role] ? String(cohortTargets[r.key][role]) : "";
        pipeline[`${r.key}|${role}`] = cohortPipeline?.[r.key]?.[role] ? String(cohortPipeline[r.key][role]) : "";
      }
      setDraft({ demand, pipeline });
    }
    setEditing(true);
  }
  async function saveNumbers() {
    setSaving(true);
    try {
      if (groupBy === "role") {
        const nums = (m: Record<string, string>) => Object.fromEntries(rows.map((r) => [r.key, Number(m[r.key]) || 0]));
        await apiSend(`/api/projects/${slug}/hiring`, "PATCH", {
          scope: ALL_COHORTS, demand: nums(draft.demand), pipeline: nums(draft.pipeline),
        });
      } else {
        // The hiring API takes one scope per call — one PATCH per cohort row.
        const nums = (cohort: string, kind: "demand" | "pipeline") =>
          Object.fromEntries(allRoles.map((role) => [role, Number(draft[kind][`${cohort}|${role}`]) || 0]));
        await Promise.all(rows.map((r) =>
          apiSend(`/api/projects/${slug}/hiring`, "PATCH", {
            scope: r.key, demand: nums(r.key, "demand"), pipeline: nums(r.key, "pipeline"),
          })));
      }
      toast.success("Demand and pipeline saved");
      setEditing(false);
      onDemandSaved?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  const input = (kind: "demand" | "pipeline", key: string, label: string) => (
    <input type="number" min={0} max={10000} value={draft[kind][key] ?? ""}
      aria-label={`${label} for ${key}`}
      onChange={(ev) => setDraft((d) => ({ ...d, [kind]: { ...d[kind], [key]: ev.target.value } }))}
      className="w-14 rounded border bg-card px-1.5 py-0.5 text-right text-xs tabular-nums outline-none" />
  );

  return (
    <Card className={cn("overflow-hidden py-0", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold">{title} {groupBy}</span>
          {/* Filter: same table, grouped by role or by cohort. */}
          <div className="flex rounded-md border p-0.5 text-[11px]">
            {(["role", "cohort"] as const).map((g) => (
              <button key={g} type="button" onClick={() => { setGroupBy(g); setEditing(false); }}
                className={cn("press-scale rounded px-2 py-0.5 font-semibold capitalize",
                  groupBy === g ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}>
                {g}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {editable ? (
            editing ? (
              <>
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setEditing(false)}>Cancel</Button>
                <Button size="sm" className="h-7 press-scale text-xs" disabled={saving} onClick={saveNumbers}>{saving ? "Saving…" : "Save numbers"}</Button>
              </>
            ) : (
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={startEdit}><Pencil className="size-3.5" /> Set demand &amp; pipeline</Button>
            )
          ) : null}
          <span className="text-xs text-muted-foreground">
            <b className="text-foreground tabular-nums">{totals.active}</b> active of {totals.all}
          </span>
        </div>
      </div>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-[11px] text-muted-foreground">
            <th className="px-4 py-1.5 text-left font-semibold capitalize">{groupBy}</th>
            <th className="px-3 py-1.5 text-right font-semibold">Active</th>
            <th className="px-3 py-1.5 text-right font-semibold">Pipeline</th>
            <th className="px-3 py-1.5 text-right font-semibold">Inactive</th>
            <th className="px-4 py-1.5 text-right font-semibold">Total</th>
            {showDemand || editing ? <>
              <th className="px-3 py-1.5 text-right font-semibold">Demand</th>
              <th className="px-4 py-1.5 text-right font-semibold">Deficit</th>
            </> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const total = r.active + r.pipeline + r.inactive;
            const target = targetOf(r.key);
            const expanded = editing && groupBy === "cohort";
            return (
              <Fragment key={r.key}>
                <tr className={cn("hover:bg-muted/20", !expanded && "border-b last:border-0")}>
                  <td className="px-4 py-2">
                    <div className="font-medium">{r.key}</div>
                    {/* Proportion of headcount — a hairline, so it informs
                        without competing with the numbers. */}
                    <div className="mt-1 h-1 w-full max-w-40 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary/60"
                        style={{ width: `${totals.all ? (total / totals.all) * 100 : 0}%` }} />
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">{cell(r.active, "text-emerald-600 dark:text-emerald-400")}</td>
                  <td className="px-3 py-2 text-right">
                    {editing ? (
                      <span className="inline-flex items-center gap-1">
                        {r.pipeline ? <span className="text-[10px] text-muted-foreground" title="People on the roster marked Pipeline">+{r.pipeline}</span> : null}
                        {groupBy === "role"
                          ? input("pipeline", r.key, "Pipeline")
                          : <span className="font-semibold tabular-nums">{draftSum(r.key, "pipeline") || "—"}</span>}
                      </span>
                    ) : cell(r.pipeline + typedPipelineOf(r.key), "text-sky-600 dark:text-sky-400")}
                  </td>
                  <td className="px-3 py-2 text-right">{cell(r.inactive, "text-muted-foreground")}</td>
                  <td className="px-4 py-2 text-right font-bold tabular-nums">{total}</td>
                  {showDemand || editing ? <>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {editing
                        ? (groupBy === "role"
                          ? input("demand", r.key, "Demand")
                          : <span className="font-semibold tabular-nums">{draftSum(r.key, "demand") || "—"}</span>)
                        : (target ?? <span className="text-muted-foreground/40">—</span>)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {deficitCell(r.active, editing
                        ? (groupBy === "role" ? Number(draft.demand[r.key]) || 0 : draftSum(r.key, "demand"))
                        : target)}
                    </td>
                  </> : null}
                </tr>
                {expanded ? (
                  <tr className="border-b last:border-0">
                    <td colSpan={showDemand || editing ? 7 : 5}>
                      <div className="mx-4 mb-3 rounded-md border bg-muted/10 px-3 py-2">
                        <table className="w-full border-collapse text-xs">
                          <thead>
                            <tr className="text-[10px] uppercase tracking-wide text-muted-foreground">
                              <th className="py-1 pr-3 text-left font-semibold">Role</th>
                              <th className="px-3 py-1 text-right font-semibold">Active</th>
                              <th className="px-3 py-1 text-right font-semibold">Demand</th>
                              <th className="px-3 py-1 text-right font-semibold">Pipeline</th>
                              <th className="px-3 py-1 text-right font-semibold">Deficit</th>
                            </tr>
                          </thead>
                          <tbody>
                            {allRoles.map((role) => {
                              const k = `${r.key}|${role}`;
                              const c = cohortRoleCounts(r.key, role);
                              return (
                                <tr key={role}>
                                  <td className="py-1 pr-3 font-medium">{role}</td>
                                  <td className="px-3 py-1 text-right">{cell(c.active, "text-emerald-600 dark:text-emerald-400")}</td>
                                  <td className="px-3 py-1 text-right">{input("demand", k, `Demand for ${role} in ${r.key}`)}</td>
                                  <td className="px-3 py-1 text-right">
                                    <span className="inline-flex items-center gap-1">
                                      {c.pipeline ? <span className="text-[10px] text-muted-foreground" title="People on the roster marked Pipeline">+{c.pipeline}</span> : null}
                                      {input("pipeline", k, `Pipeline for ${role} in ${r.key}`)}
                                    </span>
                                  </td>
                                  <td className="px-3 py-1 text-right">{deficitCell(c.active, Number(draft.demand[k]) || 0)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t bg-muted/20 text-xs">
            <td className="px-4 py-2 font-semibold">All {groupBy}s</td>
            <td className="px-3 py-2 text-right font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{totals.active}</td>
            <td className="px-3 py-2 text-right font-bold tabular-nums text-sky-600 dark:text-sky-400">{totals.pipeline || "—"}</td>
            <td className="px-3 py-2 text-right font-bold tabular-nums text-muted-foreground">{totals.inactive || "—"}</td>
            <td className="px-4 py-2 text-right font-bold tabular-nums">{totals.all}</td>
            {showDemand || editing ? <>
              <td className="px-3 py-2 text-right font-bold tabular-nums">{totals.demand || "—"}</td>
              <td className="px-4 py-2 text-right">{deficitCell(totals.active, totals.demand || null)}</td>
            </> : null}
          </tr>
        </tfoot>
      </table>
      <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
        Deficit = active minus demand. Pipeline = candidates typed in plus roster people marked Pipeline.{" "}
        {editable && !editing ? (groupBy === "role" ? "Demand and pipeline are set per role, project-wide. " : "Demand and pipeline are set per role, within each cohort. ") : ""}
        <Link href={`/p/${slug}/hiring`} className="font-semibold text-primary hover:underline">Hiring tab →</Link> for every role and cohort.
      </p>
    </Card>
  );
}
