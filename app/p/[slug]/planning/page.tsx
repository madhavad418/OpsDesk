"use client";

import { use, useMemo, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ChevronLeft, ChevronRight, Wand2, Plus, Loader2, CheckCircle2, AlertTriangle, Car, Users, Pencil, X,
  Play, Flag, Ban, Info, CircleHelp, Download, Sparkles } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { useApi, apiSend } from "@/hooks/use-api";
import { downloadCsv, downloadUrl } from "@/lib/csv";
import { PageHeader } from "@/components/shared/page-header";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { BlurFade } from "@/components/ui/blur-fade";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";

/** A dialog field label with its ⓘ beside it (never inside the <label>). */
function FieldLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1">
      <Label className="text-xs">{label}</Label>
      <InfoHint title={label}>{children}</InfoHint>
    </div>
  );
}

interface Blocker { type: string; severity: "RED" | "AMBER"; entityName: string; reason: string; owner: string }
interface Readiness {
  overall_ready: boolean; crew_ready: boolean; roster_ready: boolean; attendance_ready: boolean;
  training_ready: boolean; compliance_ready: boolean; employee_ready: boolean; vehicle_ready: boolean; safety_ready: boolean;
  blockers: Blocker[]; risks: Blocker[];
}
interface TeamShiftRow {
  id: string; date: string; shift: string; code: string; vehicleId: string | null; vehicleCode: string | null;
  crew: { employeeId: string; role: string; name: string }[];
  planned: boolean; plannedHours: number; completionStatus: "planned" | "started" | "completed" | "cancelled";
  deliveredHours: number | null; lostReason: string | null; notes: string; readiness: Readiness | null;
}
interface Plan {
  from: string; to: string;
  teamRoles: { role: string; count: number }[];
  shiftTemplates: string[];
  employees: { id: string; name: string; role: string }[];
  vehicles: { id: string; code: string; status: string; safetyHold: boolean }[];
  teamShifts: TeamShiftRow[];
}

const LOST: Record<string, string> = {
  employee_absence: "Employee absence", vehicle_maintenance: "Vehicle maintenance",
  client_issue: "Client issue", training: "Training", other: "Other",
};
/** Plain words for a team's progress through the day (stored values stay planned/started/completed/cancelled). */
const STATUS: Record<string, { label: string; cls: string }> = {
  planned: { label: "Not started yet", cls: "text-muted-foreground" },
  started: { label: "In progress", cls: "border-[#2a78d6]/40 text-[#1f5ea8] dark:text-[#7fb2f0]" },
  completed: { label: "Finished", cls: "border-[#0ca30c]/40 text-[#0a7a0a] dark:text-[#5fd35f]" },
  cancelled: { label: "Didn't run", cls: "border-muted-foreground/30 text-muted-foreground" },
};

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function shiftDate(date: string, delta: number): string {
  const d = new Date(date + "T12:00:00"); d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const CHECKS: [keyof Readiness, string][] = [
  ["crew_ready", "Crew"], ["roster_ready", "Roster"], ["attendance_ready", "Attendance"], ["training_ready", "Training"],
  ["compliance_ready", "Compliance"], ["employee_ready", "HR block"], ["vehicle_ready", "Car (if one is assigned)"], ["safety_ready", "Safety"],
];

/** One-click starters for the conditions box — all things the planner can actually apply. */
const EXAMPLES = ["Use Cohort 1 people first", "At most 3 teams on S2", "No teams on S4 today"];

/** The plan: what is meant to run on a date, team-shift by team-shift, with
 *  the readiness engine's verdict on each. Nothing here decides readiness —
 *  it only shows what the engine returned and lets the planner change the
 *  plan. */
export default function PlanningPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const search = useSearchParams();
  const router = useRouter();
  const date = search.get("date") ?? todayLocal();
  const setDate = (d: string) => router.replace(`/p/${slug}/planning?date=${d}`);

  const { data, error, loading, refresh } = useApi<Plan>(`/api/projects/${slug}/team-shifts?from=${date}&to=${date}`);
  const { data: summary } = useApi<{ role: string; permissions?: string[] }>(`/api/projects/${slug}/summary`);
  const { data: roster } = useApi<{ employees: { status: string; shiftTiming?: string }[] }>(`/api/projects/${slug}/employees`);
  const canManage = summary ? (summary.permissions ? summary.permissions.includes("manage:roster") : ["ADMIN", "PROGRAM_HEAD", "PROJECT_LEAD", "OPS_LEAD"].includes(summary.role)) : false;

  const [busy, setBusy] = useState<string | null>(null);
  const [howTo, setHowTo] = useState(false);
  // Auto-assign dialog: the last conditions typed are remembered per project, since most days repeat.
  const [assignOpen, setAssignOpen] = useState(false);
  const [conditions, setConditions] = useState("");
  const [applied, setApplied] = useState<{ understood: string[]; unsupported: string[] } | null>(null);
  const [editing, setEditing] = useState<TeamShiftRow | "new" | null>(null);
  const [form, setForm] = useState<{ shift: string; vehicleId: string; crew: { employeeId: string; role: string }[]; completionStatus: string; deliveredHours: string; lostReason: string; notes: string }>(
    { shift: "", vehicleId: "", crew: [], completionStatus: "planned", deliveredHours: "", lostReason: "", notes: "" }
  );

  const rows = useMemo(() => (data?.teamShifts ?? []).filter((t) => t.planned), [data]);
  const byShift = useMemo(() => {
    const m = new Map<string, TeamShiftRow[]>();
    for (const s of data?.shiftTemplates ?? []) m.set(s, []);
    for (const t of rows) m.set(t.shift, [...(m.get(t.shift) ?? []), t]);
    return [...m.entries()];
  }, [rows, data]);
  const ready = rows.filter((t) => t.readiness?.overall_ready).length;
  const live = rows.filter((t) => t.completionStatus !== "cancelled");
  // How many of the rostered people the plan actually uses.
  const assigned = new Set(live.flatMap((t) => t.crew.map((c) => c.employeeId))).size;
  const rostered = (roster?.employees ?? []).filter((e) => e.status === "active" && !!e.shiftTiming && (data?.shiftTemplates ?? []).includes(e.shiftTiming)).length;
  const shiftLabels = (data?.shiftTemplates ?? []).map((s, i) => `S${i + 1} = ${s}`).join(" · ");

  function openAssign() {
    setConditions(localStorage.getItem(`plan-conditions:${slug}`) ?? "");
    setAssignOpen(true);
  }

  async function generate() {
    setBusy("generate");
    try {
      const text = conditions.trim();
      localStorage.setItem(`plan-conditions:${slug}`, text);
      const res = (await apiSend(`/api/projects/${slug}/team-shifts`, "PUT", { date, replace: rows.length > 0, conditions: text || undefined })) as unknown as
        { created: number; replaced: number; available: number; understood: string[]; unsupported: string[] };
      toast.success(`${res.created} team${res.created === 1 ? "" : "s"} planned for ${fmtDate(date)} from ${res.available} people working${res.replaced ? ` (replaced ${res.replaced})` : ""}`);
      setApplied(text ? { understood: res.understood, unsupported: res.unsupported } : null);
      setAssignOpen(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Auto-assign failed");
    } finally { setBusy(null); }
  }

  function openEdit(t: TeamShiftRow | "new") {
    setEditing(t);
    if (t === "new") {
      const roles = (data?.teamRoles ?? []).flatMap((r) => Array.from({ length: r.count }, () => ({ employeeId: "", role: r.role })));
      setForm({ shift: data?.shiftTemplates[0] ?? "", vehicleId: "", crew: roles.length ? roles : [{ employeeId: "", role: "Driver" }], completionStatus: "planned", deliveredHours: "", lostReason: "", notes: "" });
    } else {
      setForm({ shift: t.shift, vehicleId: t.vehicleId ?? "", crew: t.crew.map((c) => ({ employeeId: c.employeeId, role: c.role })), completionStatus: t.completionStatus, deliveredHours: t.deliveredHours === null ? "" : String(t.deliveredHours), lostReason: t.lostReason ?? "", notes: t.notes });
    }
  }

  async function save() {
    if (!editing) return;
    setBusy("save");
    try {
      const body = {
        date, shift: form.shift, vehicleId: form.vehicleId || null,
        crew: form.crew.filter((c) => c.employeeId),
        completionStatus: form.completionStatus,
        deliveredHours: form.deliveredHours === "" ? undefined : Number(form.deliveredHours),
        lostReason: form.lostReason || undefined, notes: form.notes || undefined,
      };
      if (editing === "new") await apiSend(`/api/projects/${slug}/team-shifts`, "POST", body);
      else await apiSend(`/api/projects/${slug}/team-shifts/${editing.id}`, "PATCH", body);
      toast.success(editing === "new" ? "Team-shift added" : "Team-shift updated");
      setEditing(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally { setBusy(null); }
  }

  /** Whole-day override for when attendance hasn't been marked: every open
   *  card at once, one PATCH each so a failure leaves the rest visible. */
  async function setAll(status: "started" | "completed") {
    const targets = live.filter((t) => status === "started" ? t.completionStatus === "planned" : t.completionStatus !== "completed" && t.completionStatus !== "cancelled");
    if (!targets.length) { toast.message(`Nothing to mark ${STATUS[status]!.label.toLowerCase()}`); return; }
    if (!confirm(`Mark ${targets.length} team${targets.length === 1 ? "" : "s"} on ${fmtDate(date)} as "${STATUS[status]!.label}"? (Normally Attendance does this by itself: a check-in starts a team, the crew's check-outs finish it.)`)) return;
    setBusy("all");
    let ok = 0;
    for (const t of targets) {
      try { await apiSend(`/api/projects/${slug}/team-shifts/${t.id}`, "PATCH", { completionStatus: status }); ok++; }
      catch (err) { toast.error(`${t.code}: ${err instanceof Error ? err.message : "failed"}`); }
    }
    toast.success(`${ok} team${ok === 1 ? "" : "s"} marked "${STATUS[status]!.label}"`);
    setBusy(null);
    refresh();
  }

  async function setStatus(t: TeamShiftRow, status: "started" | "completed" | "cancelled") {
    let lostReason: string | undefined;
    if (status === "cancelled") {
      const pick = prompt(`Why didn't ${t.vehicleCode ?? t.code} run? Type a number:\n1 employee absence · 2 vehicle maintenance · 3 client issue · 4 training · 5 other`, "1");
      lostReason = ({ "1": "employee_absence", "2": "vehicle_maintenance", "3": "client_issue", "4": "training", "5": "other" } as Record<string, string>)[pick ?? ""];
      if (!lostReason) { toast.error("A reason is required when a team didn't run"); return; }
    }
    setBusy(t.id);
    try {
      await apiSend(`/api/projects/${slug}/team-shifts/${t.id}`, "PATCH", { completionStatus: status, lostReason });
      toast.success(`${t.vehicleCode ?? t.code}: ${STATUS[status]!.label}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally { setBusy(null); }
  }

  /** The client's weekly/monthly schedule workbook (not the team cards). */
  function downloadSchedule(period: "week" | "month") {
    downloadUrl(`/api/projects/${slug}/schedule/export?period=${period}&date=${date}`);
    toast.success(`${period === "week" ? "Weekly" : "Monthly"} schedule downloading`);
  }

  function exportCsv() {
    downloadCsv(`${slug}-shift-plan-${date}.csv`, rows.map((t) => ({
      Date: date, Shift: t.shift, Team: t.code, Vehicle: t.vehicleCode ?? "",
      Crew: t.crew.map((c) => `${c.name} (${c.role})`).join("; "),
      Status: t.completionStatus, "Planned hours": t.plannedHours, "Delivered hours": t.deliveredHours ?? "",
      Ready: t.readiness?.overall_ready ? "Yes" : "No", "Lost reason": t.lostReason ? LOST[t.lostReason] ?? t.lostReason : "",
    })));
    toast.success("Shift plan CSV downloaded");
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  const opsPct = live.length ? Math.round((live.filter((t) => t.readiness?.overall_ready).length / live.length) * 100) : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Auto-Assign Shift Plan"
        description="Builds the day's teams from the roster. Click Auto-assign crews, optionally tell the AI what to consider, and it groups everyone working each shift that day into teams — skipping days off and leave — then checks every team live: attendance, training and compliance. Each card says whether that team can go out and, if not, why."
        info={<p>Teams come from people rostered on each shift that weekday (their Mon–Sun schedule), skipping days off and approved leave — no car needed. A car is optional per team. Dashboard readiness = green cards ÷ planned cards.</p>}
        actions={
          <>
            <Button variant="ghost" onClick={() => setHowTo(true)}><CircleHelp className="size-4" /> How to use</Button>
            <Button variant="outline" onClick={() => downloadSchedule("week")} title="The client's Madrid layout, this week (Mon-Sun)">
              <Download className="size-4" /> Weekly schedule
            </Button>
            <Button variant="outline" onClick={() => downloadSchedule("month")} title="The client's Madrid layout, every day this month">
              <Download className="size-4" /> Monthly schedule
            </Button>
            {rows.length ? <Button variant="outline" onClick={exportCsv}><Download className="size-4" /> Export CSV</Button> : null}
            {canManage ? (
              <>
                {live.some((t) => t.completionStatus === "planned") ? <Button variant="outline" onClick={() => setAll("started")} disabled={busy === "all"} title="Only if Attendance wasn't marked — check-ins normally do this"><Play className="size-4" /> Mark all started</Button> : null}
                {live.some((t) => t.completionStatus === "started") ? <Button variant="outline" onClick={() => setAll("completed")} disabled={busy === "all"} title="Only if Attendance wasn't marked — check-outs normally do this"><Flag className="size-4" /> Mark all finished</Button> : null}
                <Button variant="outline" onClick={openAssign} disabled={busy === "generate"}>
                  {busy === "generate" ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} Auto-assign crews
                </Button>
                <Button className="press-scale" onClick={() => openEdit("new")}><Plus className="size-4" /> Add team-shift</Button>
              </>
            ) : null}
          </>
        }
      />

      <Dialog open={howTo} onOpenChange={setHowTo}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>How to use the Auto-Assign Shift Plan</DialogTitle>
            <DialogDescription>Five minutes a day. The dashboard only measures what you plan here.</DialogDescription>
          </DialogHeader>
          <ol className="space-y-3 text-sm">
            {[
              ["Pick the day", "It opens on today. Use ‹ › or the date box for tomorrow."],
              ["Auto-assign crews", "Type anything to consider (optional) — e.g. “keep Juan and Luis apart”, “at most 3 teams on S2”. It then makes one team per driver on each shift (named like T-08:00-17:00-01) from people working that day, skipping days off and leave. A box above the plan shows what the AI applied and what it couldn't."],
              ["Read each card", "Green “Can go out” = fine. Red “Can't go out” lists why and where to fix it (e.g. “MVR is overdue → fix in Compliance”). Amber “Heads-up” lines are warnings that don't block."],
              ["Fix the reds", "Paperwork (compliance, training) → fix it on that page; the card turns green by itself. Absent driver → Edit the card and swap in someone present. A car is optional — if you assign one that's broken or on hold, Edit and pick another."],
              ["During the day — automatic", "Just mark Attendance: a crew member's check-in turns the card “In progress”, the crew's check-outs turn it “Finished” with the hours worked. Mark started / Mark finished are only for when attendance wasn't entered. If a team didn't go out, click “Didn't run” and pick why — that feeds Lost Hours on the dashboard."],
            ].map(([t, d], i) => (
              <li key={t} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{i + 1}</span>
                <div><div className="font-semibold">{t}</div><div className="text-muted-foreground">{d}</div></div>
              </li>
            ))}
          </ol>
          <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
            <b>Readiness</b> on the dashboard = green cards ÷ all cards for the day. No cards → “No planned operation”, not 0%. Plan tomorrow too and Next Shift and 7-Day Confidence fill in.
          </p>
          <DialogFooter><Button onClick={() => setHowTo(false)}>Got it</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={assignOpen} onOpenChange={(o) => busy !== "generate" && setAssignOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Auto-assign crews · {fmtDate(date)}</DialogTitle>
            <DialogDescription>
              Makes one team per {(data.teamRoles[0]?.role ?? "Driver").toLowerCase()} on each shift from the people working that day — days off and leave are skipped. Anything else to consider? Just type it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="plan-conditions" className="inline-flex items-center gap-1.5 text-xs"><Sparkles className="size-3.5 text-primary" /> Conditions for the AI (optional)</Label>
            <Textarea id="plan-conditions" rows={4} maxLength={1000} value={conditions} onChange={(e) => setConditions(e.target.value)}
              placeholder={"e.g. Don't schedule Palombini today.\nKeep Juan Garcia and Luis Uguina on different teams.\nAt most 3 teams on S2."} />
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLES.map((ex) => (
                <button key={ex} type="button" className="rounded-full border px-2.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted"
                  onClick={() => setConditions((c) => (c.trim() ? `${c.trim().replace(/\.?$/, ".")} ${ex}.` : `${ex}.`))}>+ {ex}</button>
              ))}
            </div>
            {shiftLabels ? <p className="text-[11px] text-muted-foreground">Shifts: {shiftLabels}</p> : null}
            <p className="text-[11px] text-muted-foreground">It can leave people out, keep people apart or together, skip a shift, cap teams on a shift, and seat people first. Anything else is listed back to you as not applied.</p>
            {rows.length ? <p className="rounded-md bg-[#fab219]/10 px-2 py-1.5 text-[11px] text-[#8a5e00] dark:text-[#fab219]">This replaces the {rows.length} team{rows.length === 1 ? "" : "s"} already planned for this day (not possible once any has started).</p> : null}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAssignOpen(false)} disabled={busy === "generate"}>Cancel</Button>
            <Button className="press-scale" onClick={generate} disabled={busy === "generate"}>
              {busy === "generate" ? <><Loader2 className="size-4 animate-spin" /> {conditions.trim() ? "Reading your conditions…" : "Planning…"}</> : <><Wand2 className="size-4" /> Create plan</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => setDate(shiftDate(date, -1))}><ChevronLeft className="size-4" /></Button>
        <Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" />
        <Button variant={date === todayLocal() ? "default" : "outline"} size="sm" onClick={() => setDate(todayLocal())}>Today</Button>
        <Button variant="outline" size="icon" aria-label="Next day" onClick={() => setDate(shiftDate(date, 1))}><ChevronRight className="size-4" /></Button>
        <span className="ml-auto text-sm text-muted-foreground">{fmtDate(date)}</span>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {([
          ["Planned teams", String(live.length), live.length ? `${assigned} of ${rostered} rostered people assigned` : "no planned operation", <p key="i">
            One team = one crew going out on {fmtDate(date)}, cancelled not counted; {assigned} of {rostered} rostered people are on a team (the rest are off that day, on leave, or spare). Zero means &ldquo;no planned operation&rdquo;, not 0%.
          </p>],
          ["Ready", String(ready), live.length ? `${opsPct}% operational readiness` : "—", <p key="i">Cards showing “Can go out” — every check passed. The % is Ready ÷ Planned teams{live.length ? ` (${ready} ÷ ${live.length})` : ""}, today&apos;s dashboard Operational Readiness.</p>],
          ["Blocked", String(live.length - ready), live.length - ready ? "click a team for why" : "nothing blocking", <p key="i">Planned teams minus Ready: cards showing “Can&apos;t go out”, each listing why and where to fix it.</p>],
          ["Team template", (data.teamRoles.length ? data.teamRoles : [{ role: "Driver", count: 1 }]).map((r) => `${r.count}× ${r.role}`).join(" + "), "change in Settings", <p key="i">The crew every team needs, from Settings → Team template{data.teamRoles.length ? "" : " (none set, so one Driver)"}. A card short of any role can&apos;t go out.</p>],
        ] as [string, string, string, React.ReactNode][]).map(([l, v, s, info]) => (
          <Card key={l} className="gap-0.5 px-4 py-3">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">{l}<InfoHint title={l}>{info}</InfoHint></div>
            <div className="text-xl font-bold tabular-nums">{v}</div>
            <div className="text-[11px] text-muted-foreground">{s}</div>
          </Card>
        ))}
      </div>


      {applied && (applied.understood.length || applied.unsupported.length) ? (
        <Card className="gap-1.5 px-4 py-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold"><Sparkles className="size-4 text-primary" /> Your conditions</span>
            <Button variant="ghost" size="icon" className="size-7" aria-label="Dismiss" onClick={() => setApplied(null)}><X className="size-3.5" /></Button>
          </div>
          {applied.understood.map((u, i) => <div key={`u${i}`} className="text-[#0a7a0a] dark:text-[#5fd35f]">✓ {u}</div>)}
          {applied.unsupported.map((u, i) => <div key={`n${i}`} className="text-[#8a5e00] dark:text-[#fab219]">✗ Not applied: {u}</div>)}
        </Card>
      ) : null}

      {!rows.length ? (
        <EmptyState icon={Users} title={`No planned operation on ${fmtDate(date)}`}
          description="Click Auto-assign crews — it groups everyone working each shift that day into teams (from Team & Roster, skipping days off and Leave), following any conditions you type, then you adjust it." />
      ) : byShift.map(([shift, list]) => (
        <BlurFade key={shift}>
          <Card className="overflow-hidden py-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
              <span className="text-sm font-bold text-primary">{shift}</span>
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                {list.filter((t) => t.readiness?.overall_ready).length} of {list.filter((t) => t.completionStatus !== "cancelled").length} ready
                <InfoHint title={`${shift} — ready`}>
                  <p>Cards on the {shift} shift marked Ready, out of those not cancelled.</p>
                </InfoHint>
              </span>
            </div>
            {!list.length ? <p className="px-4 py-3 text-sm text-muted-foreground">Nothing planned on this shift.</p> : (
              <div className="grid gap-3 p-3 md:grid-cols-2 xl:grid-cols-3">
                {list.map((t) => {
                  const rd = t.readiness;
                  const cancelled = t.completionStatus === "cancelled";
                  return (
                    <div key={t.id} className={cn("rounded-lg border p-3", cancelled ? "opacity-60" : rd?.overall_ready ? "border-[#0ca30c]/40" : "border-[#d03b3b]/40")}>
                      {/* The team is the headline; a car shows only when one is assigned. */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-sm font-bold">
                          <Users className="size-4 text-muted-foreground" />
                          Team {t.code.split("-").pop()}
                          {t.vehicleCode ? <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground"><Car className="size-3.5" />{t.vehicleCode}</span> : null}
                          <span className="text-xs font-normal text-muted-foreground">{t.plannedHours}h</span>
                          <Badge variant="outline" className={cn("text-[10px] font-medium", STATUS[t.completionStatus]?.cls)}>{STATUS[t.completionStatus]?.label ?? t.completionStatus}</Badge>
                        </span>
                        {!cancelled && rd ? (
                          rd.overall_ready
                            ? <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0ca30c]"><CheckCircle2 className="size-3.5" /> Can go out</span>
                            : <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#d03b3b]"><AlertTriangle className="size-3.5" /> Can&apos;t go out</span>
                        ) : null}
                      </div>
                      <div className="mt-1.5 space-y-0.5 text-xs">
                        {t.crew.length ? t.crew.map((c) => (
                          <div key={c.employeeId + c.role} className="flex items-center gap-1.5"><Users className="size-3 text-muted-foreground" /><span>{c.name}</span><span className="text-muted-foreground">· {c.role}</span></div>
                        )) : <div className="text-[#d03b3b]">Nobody assigned</div>}
                      </div>
                      {rd && !cancelled && rd.blockers.length ? (
                        <div className="mt-2 rounded-md bg-[#d03b3b]/5 px-2 py-1.5 text-[11px] text-[#b02b2b] dark:text-[#f08585]">
                          <div className="font-semibold">Why it can&apos;t go out:</div>
                          {rd.blockers.slice(0, 4).map((b, i) => <div key={i}>• {b.entityName}: {b.reason} <span className="text-muted-foreground">→ fix in {b.owner}</span></div>)}
                          {rd.blockers.length > 4 ? <div className="text-muted-foreground">+{rd.blockers.length - 4} more</div> : null}
                        </div>
                      ) : null}
                      {rd && !cancelled && !rd.blockers.length ? (
                        <div className="mt-2 inline-flex items-center gap-1 text-[11px] text-[#0a7a0a] dark:text-[#5fd35f]">
                          All {CHECKS.length} checks OK
                          <InfoHint title="The checks">
                            <p>Run live for {fmtDate(t.date)}; a team can go out only when all pass: {CHECKS.map(([, l]) => l).join(", ")}.</p>
                          </InfoHint>
                        </div>
                      ) : null}
                      {rd?.risks.length && !cancelled ? (
                        <div className="mt-1.5 rounded-md bg-[#fab219]/10 px-2 py-1.5 text-[11px] text-[#8a5e00] dark:text-[#fab219]">
                          <div className="font-semibold">Heads-up (not blocking):</div>
                          {rd.risks.slice(0, 3).map((b, i) => <div key={i}>• {b.entityName}: {b.reason}</div>)}
                        </div>
                      ) : null}
                      {cancelled && t.lostReason ? <div className="mt-1 text-[11px] text-muted-foreground">Didn&apos;t run: {LOST[t.lostReason] ?? t.lostReason}</div> : null}
                      {canManage ? (
                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          <Button variant="outline" size="sm" className="h-7 text-[11px]" onClick={() => openEdit(t)}><Pencil className="size-3" /> Edit</Button>
                          {t.completionStatus === "planned" ? <Button variant="outline" size="sm" className="h-7 text-[11px]" disabled={busy === t.id} onClick={() => setStatus(t, "started")}><Play className="size-3" /> Mark started</Button> : null}
                          {t.completionStatus !== "completed" && !cancelled ? <Button variant="outline" size="sm" className="h-7 text-[11px]" disabled={busy === t.id} onClick={() => setStatus(t, "completed")}><Flag className="size-3" /> Mark finished</Button> : null}
                          {!cancelled && t.completionStatus !== "completed" ? <Button variant="ghost" size="sm" className="h-7 text-[11px] text-destructive" disabled={busy === t.id} onClick={() => setStatus(t, "cancelled")}><Ban className="size-3" /> Didn&apos;t run</Button> : null}
                          <InfoHint title="Started / finished">
                            <p><b>Attendance</b> does this itself: a crew check-in starts the team, their check-outs finish it. <b>Didn&apos;t run</b> asks why, which feeds Lost Hours on the dashboard.</p>
                          </InfoHint>
                        </div>
                      ) : null}
                      <div className="mt-1.5 text-[10px] text-muted-foreground/70">Team code {t.code}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </BlurFade>
      ))}

      <p className="flex items-start gap-2 text-[11px] text-muted-foreground"><Info className="mt-0.5 size-3.5 shrink-0" />
        Completing a shift records the planned hours as delivered unless you enter fewer. Cancelling or delivering short needs a reason code — that is where the dashboard&apos;s lost-hours figures come from.
      </p>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Add a team-shift" : `Edit ${editing?.code}`}</DialogTitle>
            <DialogDescription>{fmtDate(date)} · the readiness engine re-checks the team as soon as you save.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <FieldLabel label="Shift">
                  <p>The shift template this team works; its length sets the planned hours. Can&apos;t be changed once the card is created.</p>
                </FieldLabel>
                <Select value={form.shift} onValueChange={(v) => setForm((f) => ({ ...f, shift: v }))} disabled={editing !== "new"}>
                  <SelectTrigger><SelectValue placeholder="Shift" /></SelectTrigger>
                  <SelectContent>{data.shiftTemplates.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <FieldLabel label="Vehicle (optional)">
                  <p>Teams don&apos;t need a car. If you pick one, it must be operational and not on a safety hold, or the card can&apos;t go out.</p>
                </FieldLabel>
                <Select value={form.vehicleId || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, vehicleId: v === "__none__" ? "" : v }))}>
                  <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">No vehicle</SelectItem>
                    {data.vehicles.filter((v) => v.status !== "retired").map((v) => (
                      <SelectItem key={v.id} value={v.id}>{v.code}{v.status !== "operational" ? ` · ${v.status.replace(/_/g, " ")}` : ""}{v.safetyHold ? " · safety hold" : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <FieldLabel label="Crew">
                <p>One row per seat; only active people with the chosen role are listed. A team short of the Team template turns the Crew chip red.</p>
              </FieldLabel>
              {form.crew.map((c, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Select value={c.role} onValueChange={(v) => setForm((f) => ({ ...f, crew: f.crew.map((x, j) => (j === i ? { ...x, role: v } : x)) }))}>
                    <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                    <SelectContent>{[...new Set([...data.teamRoles.map((r) => r.role), ...data.employees.map((e) => e.role)])].sort().map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                  </Select>
                  <Select value={c.employeeId || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, crew: f.crew.map((x, j) => (j === i ? { ...x, employeeId: v === "__none__" ? "" : v } : x)) }))}>
                    <SelectTrigger className="flex-1"><SelectValue placeholder="Nobody yet" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Nobody yet</SelectItem>
                      {data.employees.filter((e) => e.role === c.role).map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button variant="ghost" size="icon" className="size-8" aria-label="Remove crew row" onClick={() => setForm((f) => ({ ...f, crew: f.crew.filter((_, j) => j !== i) }))}><X className="size-3.5" /></Button>
                </div>
              ))}
              <Button variant="outline" size="sm" className="h-7 text-[11px]" onClick={() => setForm((f) => ({ ...f, crew: [...f.crew, { employeeId: "", role: data.teamRoles[0]?.role ?? "Driver" }] }))}><Plus className="size-3" /> Add crew</Button>
            </div>
            {editing !== "new" ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <FieldLabel label="Status">
                    <p>Not started yet → In progress (first check-in) → Finished (crew checked out); Attendance moves it itself. &ldquo;Didn&apos;t run&rdquo; needs a Lost reason and records 0 hours.</p>
                  </FieldLabel>
                  <Select value={form.completionStatus} onValueChange={(v) => setForm((f) => ({ ...f, completionStatus: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(STATUS).map(([s, { label }]) => <SelectItem key={s} value={s}>{label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <FieldLabel label="Delivered hours">
                    <p>Hours actually run, filled from check-outs; if none, a completed card counts the full planned {editing ? `${editing.plannedHours}h` : "hours"}. Fewer than planned needs a Lost reason.</p>
                  </FieldLabel>
                  <Input type="number" min={0} max={24} step={0.5} value={form.deliveredHours} placeholder="= planned"
                    onChange={(e) => setForm((f) => ({ ...f, deliveredHours: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <FieldLabel label="Lost reason">
                    <p>Required when a card is cancelled or delivered short. The dashboard&apos;s Lost Operational Hours panel groups lost hours by it.</p>
                  </FieldLabel>
                  <Select value={form.lostReason || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, lostReason: v === "__none__" ? "" : v }))}>
                    <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">—</SelectItem>
                      {Object.entries(LOST).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <FieldLabel label="Notes">
                <p>Free text kept on the card — not used in any figure.</p>
              </FieldLabel>
              <Input value={form.notes} maxLength={500} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
            <Button className="press-scale" onClick={save} disabled={busy === "save" || !form.shift}>
              {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : null} {editing === "new" ? "Add" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
