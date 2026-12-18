"use client";

import { use, useMemo, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ChevronLeft, ChevronRight, Wand2, Wrench, Download, Upload, Settings2, Sparkles,
  Loader2, X, CalendarRange, Users, AlertTriangle, Trash2, CircleHelp, ClipboardCheck,
} from "lucide-react";
import Link from "next/link";
import { planVsActual, type PlanDay } from "@/lib/plan-match";
import { useDailyCheckPull } from "@/components/shared/daily-check";
import { useApi, apiSend, apiUpload } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { InfoHint } from "@/components/shared/info-hint";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { fmtDate } from "@/lib/format";
import { downloadUrl } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { todayLocal, shiftDate, dateRange } from "../attendance/dates";
import { RosterGrid } from "./roster-grid";
import { RosterSettingsDialog } from "./roster-settings";
import { RosterChangeDialog } from "./roster-change";
import type { RosterResponse, RosterGroup, RosterPerson, RosterKind } from "./types";

const KIND_LABEL: Record<RosterKind, string> = {
  work: "Working a shift", off: "Week off", holiday: "Public holiday (closed)",
  vacation: "On vacation", sick: "Sick leave",
};

/** Monday of the week holding a date, computed locally (no UTC drift). */
function mondayOfLocal(date: string): string {
  return shiftDate(date, -((new Date(date + "T12:00:00").getDay() + 6) % 7));
}

export default function ShiftPlanPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const search = useSearchParams();
  const router = useRouter();

  const from = search.get("from") ?? mondayOfLocal(todayLocal());
  const weeks = Math.min(16, Math.max(1, Number(search.get("weeks") ?? 4)));
  const setUrl = (f: string, w: number) => router.replace(`/p/${slug}/shift-plan?from=${f}&weeks=${w}`);

  const to = useMemo(() => shiftDate(from, weeks * 7 - 1), [from, weeks]);
  const days = useMemo(() => dateRange(from, to), [from, to]);

  const { data, error, loading, refresh } = useApi<RosterResponse>(
    `/api/projects/${slug}/roster?from=${from}&to=${to}`
  );
  const canManage = data?.canManage ?? false;
  // Opening the plan pulls today's Daily check marks too (same shared
  // 10-minute throttle as Attendance), so plan vs attendance is current.
  useDailyCheckPull(slug, () => refresh());

  const [tab, setTab] = useState("__all__");
  const [busy, setBusy] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [howTo, setHowTo] = useState(false);
  const [cell, setCell] = useState<{ group: RosterGroup; person: RosterPerson; date: string } | null>(null);
  const [cellForm, setCellForm] = useState<{ kind: RosterKind | null; shift: string; ot: boolean }>({ kind: null, shift: "", ot: false });
  const fileRef = useRef<HTMLInputElement>(null);

  const groups = useMemo(() => data?.groups ?? [], [data]);
  const activeGroup = tab === "__all__" ? undefined : tab;
  const visible = activeGroup ? groups.filter((g) => g.key === activeGroup) : groups;

  const totals = useMemo(() => {
    let need = 0, have = 0, issues = 0, people = 0;
    for (const g of groups) {
      people += g.people.length;
      for (const c of g.coverage) { need += c.need; have += Math.min(c.have, c.need); }
      for (const p of g.people) issues += p.issues.length;
    }
    return { need, have, issues, people, pct: need ? Math.round((have / need) * 100) : 100 };
  }, [groups]);

  /** Plan vs attendance over the days of the window already reached. */
  const adherence = useMemo(() => {
    const actual = data?.actual;
    const today = data?.today;
    if (!actual || !today) return null;
    let rostered = 0, attended = 0, warn = 0;
    for (const g of groups) for (const p of g.people) for (const [date, c] of Object.entries(p.cells)) {
      if (date > today || date < from || date > to) continue;
      const m = planVsActual(c as PlanDay, actual[p.id]?.[date]?.status, date < today);
      if (c.kind === "work" && m?.tone !== "pending") { rostered++; if (m?.tone === "ok") attended++; }
      if (m?.tone === "warn") warn++;
    }
    return { rostered, attended, warn, pct: rostered ? Math.round((attended / rostered) * 100) : null };
  }, [data, groups, from, to]);

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of groups) for (const p of g.people) m.set(p.id, p.name);
    return m;
  }, [groups]);

  const pins = data?.settings.pins ?? [];
  const overrides = data?.settings.demandOverrides ?? [];

  function openCell(group: RosterGroup, person: RosterPerson, date: string) {
    if (!canManage) return;
    const c = person.cells[date];
    setCell({ group, person, date });
    setCellForm({
      kind: c ? c.kind : null,
      shift: c?.shift ?? group.shifts[0] ?? "",
      ot: !!c?.ot,
    });
  }

  async function saveCell() {
    if (!cell) return;
    const { person, date } = cell;
    const kind = cellForm.kind;
    if (kind === "work" && !cellForm.shift) { toast.error("Choose the shift being worked"); return; }
    setBusy("cell");
    try {
      await apiSend(`/api/projects/${slug}/roster/cells`, "PATCH", {
        edits: [{
          employeeId: person.id, date, kind,
          ...(kind === "work" ? { shift: cellForm.shift, ot: cellForm.ot } : {}),
        }],
      });
      toast.success(kind === null ? `Cleared ${fmtDate(date)} for ${person.name}` : `${person.name} · ${fmtDate(date)} set`);
      setCell(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save the day");
    } finally { setBusy(null); }
  }

  async function generate(mode: "fresh" | "repair") {
    const scope = activeGroup ? `"${activeGroup}"` : "every group";
    const warn = mode === "fresh"
      ? `Build a brand-new plan for ${scope} from ${fmtDate(from)} for ${weeks} week${weeks === 1 ? "" : "s"}? This replaces what is currently on the grid for those days.`
      : `Repair ${scope} from ${fmtDate(from)} for ${weeks} week${weeks === 1 ? "" : "s"}? This keeps the current plan and makes the smallest changes that fix rule breaks and gaps.`;
    if (!confirm(warn)) return;
    setBusy(mode);
    try {
      const res = (await apiSend(`/api/projects/${slug}/roster/generate`, "POST", {
        from, weeks, mode, ...(activeGroup ? { group: activeGroup } : {}),
      })) as unknown as { updated: number; filled: number; needed: number; issues: number };
      toast.success(
        `${mode === "fresh" ? "Planned" : "Repaired"} ${scope}: ${res.updated} person-day${res.updated === 1 ? "" : "s"}, ` +
        `${res.filled}/${res.needed} slots filled${res.issues ? `, ${res.issues} rule break${res.issues === 1 ? "" : "s"} left` : ""}`
      );
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Planning failed");
    } finally { setBusy(null); }
  }

  async function onImportFile(file: File) {
    const form = new FormData();
    form.append("file", file);
    if (activeGroup) form.append("group", activeGroup);
    setBusy("import");
    try {
      const res = (await apiUpload(`/api/projects/${slug}/roster/import`, form)) as unknown as
        { sheet: string; matched: number; daysWritten: number; unmatched: { name: string }[] };
      toast.success(`Imported "${res.sheet}": ${res.matched} people, ${res.daysWritten} day${res.daysWritten === 1 ? "" : "s"}` +
        (res.unmatched.length ? ` — ${res.unmatched.length} not on the roster` : ""));
      if (res.unmatched.length) {
        toast.message(`Unmatched: ${res.unmatched.slice(0, 6).map((u) => u.name).join(", ")}${res.unmatched.length > 6 ? "…" : ""}`, { duration: 8000 });
      }
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function exportXlsx() {
    downloadUrl(`/api/projects/${slug}/roster/export?from=${from}&to=${to}`);
    toast.success("Fleet roster downloading");
  }

  async function deletePin(id: string) {
    setBusy(`pin-${id}`);
    try {
      await apiSend(`/api/projects/${slug}/roster/settings`, "PUT", { pins: pins.filter((p) => p.id !== id) });
      toast.success("Request removed — repair the plan to apply");
      refresh();
    } catch (err) { toast.error(err instanceof Error ? err.message : "Failed"); }
    finally { setBusy(null); }
  }

  async function deleteOverride(id: string) {
    setBusy(`ovr-${id}`);
    try {
      await apiSend(`/api/projects/${slug}/roster/settings`, "PUT", { demandOverrides: overrides.filter((o) => o.id !== id) });
      toast.success("Demand override removed — repair the plan to apply");
      refresh();
    } catch (err) { toast.error(err instanceof Error ? err.message : "Failed"); }
    finally { setBusy(null); }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Shift Roster Plan"
        description={`${totals.people} people across ${groups.length} group${groups.length === 1 ? "" : "s"} · ${fmtDate(from)} to ${fmtDate(to)}`}
        info={
          <p>
            Everyone works one shift for a 14-day stint, then steps to the <b>next</b> shift in sequence
            (S1&rarr;S2&rarr;S3&rarr;S4&rarr;S1) after two bridging days off, with 2 days off a week and at least
            {groups[0]?.rules.minRestHours ?? 12}h between shifts. <b>Generate</b> builds a fresh plan; <b>Repair</b> keeps
            the current one and makes the smallest change that fixes breaks and gaps. Click any day to override it.
          </p>
        }
        actions={
          <>
            <Button variant="ghost" onClick={() => setHowTo(true)}><CircleHelp className="size-4" /> How it works</Button>
            {data?.canViewAttendance ? (
              <Button variant="outline" asChild>
                <Link href={`/p/${slug}/attendance?date=${data.today <= to && data.today >= from ? data.today : to < data.today ? to : data.today}`}>
                  <ClipboardCheck className="size-4" /> <span className="hidden sm:inline">Attendance</span>
                </Link>
              </Button>
            ) : null}
            <Button variant="outline" onClick={exportXlsx}><Download className="size-4" /> <span className="hidden sm:inline">Export</span></Button>
            {canManage ? (
              <>
                <input
                  ref={fileRef} type="file" accept=".xlsx" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImportFile(f); }}
                />
                <Button variant="outline" disabled={busy === "import"} onClick={() => fileRef.current?.click()}>
                  {busy === "import" ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                  <span className="hidden sm:inline">Import</span>
                </Button>
                <Button variant="outline" onClick={() => setSettingsOpen(true)}><Settings2 className="size-4" /> <span className="hidden sm:inline">Settings</span></Button>
                <Button variant="outline" onClick={() => setChangeOpen(true)}><Sparkles className="size-4" /> <span className="hidden sm:inline">Ask for a change</span></Button>
                <Button variant="outline" disabled={busy === "repair"} onClick={() => generate("repair")}>
                  {busy === "repair" ? <Loader2 className="size-4 animate-spin" /> : <Wrench className="size-4" />} Repair
                </Button>
                <Button className="press-scale" disabled={busy === "fresh"} onClick={() => generate("fresh")}>
                  {busy === "fresh" ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} Generate plan
                </Button>
              </>
            ) : null}
          </>
        }
      />

      {/* Window picker */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Previous week" onClick={() => setUrl(shiftDate(from, -7), weeks)}><ChevronLeft className="size-4" /></Button>
        <Input type="date" className="w-40" value={from} onChange={(e) => e.target.value && setUrl(mondayOfLocal(e.target.value), weeks)} />
        <Button variant={from === mondayOfLocal(todayLocal()) ? "default" : "outline"} size="sm" onClick={() => setUrl(mondayOfLocal(todayLocal()), weeks)}>This week</Button>
        <Button variant="outline" size="icon" aria-label="Next week" onClick={() => setUrl(shiftDate(from, 7), weeks)}><ChevronRight className="size-4" /></Button>
        <div className="flex items-center gap-1.5">
          <Label className="text-xs text-muted-foreground">Weeks</Label>
          <Select value={String(weeks)} onValueChange={(v) => setUrl(from, Number(v))}>
            <SelectTrigger className="h-9 w-20"><SelectValue /></SelectTrigger>
            <SelectContent>{[2, 4, 6, 8, 12].map((w) => <SelectItem key={w} value={String(w)}>{w}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <span className="ml-auto text-sm text-muted-foreground">{fmtDate(from)} – {fmtDate(to)}</span>
      </div>

      {/* Summary */}
      <div className={cn("grid grid-cols-2 gap-3", adherence ? "md:grid-cols-5" : "md:grid-cols-4")}>
        {([
          ["People", String(totals.people), `${groups.length} planning group${groups.length === 1 ? "" : "s"}`,
            <p key="i">Everyone active on this project, grouped by role and cohort. Rotational cover and ride-along trainees are planned after the main drivers.</p>],
          ["Demand coverage", `${totals.pct}%`, `${totals.have} of ${totals.need} shift-slots`,
            <p key="i">How many of the needed shift-slots across the window have someone on them. Under 100% means some shift-days are short — generate or repair to fill them.</p>],
          ["Rule breaks", String(totals.issues), totals.issues ? "click the ⚠ on a person" : "all rules met",
            <p key="i">Times the current grid breaks a rule: not enough rest between shifts, too few days off, a non-sequential switch, or a switch not bridged by the two days off.</p>],
          ["Window", `${weeks} wk`, `${days.length} days`,
            <p key="i">The dates on the grid. A stint is 14 days, so two weeks shows one full rotation step; four weeks shows two.</p>],
          ...(adherence ? [["Attendance vs plan", adherence.pct === null ? "—" : `${adherence.pct}%`,
            adherence.rostered ? `${adherence.attended}/${adherence.rostered} rostered days worked${adherence.warn ? ` · ${adherence.warn} off plan` : ""}` : "no rostered days reached yet",
            <p key="i">From the Attendance tab, for days in this window up to today: how many rostered shift-days were actually worked (present, late or half day). Off plan counts rostered-but-absent/unmarked days and days worked while planned off. Red-outlined cells on the grid show where; click a date to open its attendance.</p>]] : []),
        ] as [string, string, string, React.ReactNode][]).map(([l, v, s, info]) => (
          <Card key={l} className="gap-0.5 px-4 py-3">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">{l}<InfoHint title={l}>{info}</InfoHint></div>
            <div className="text-xl font-bold tabular-nums">{v}</div>
            <div className="text-[11px] text-muted-foreground">{s}</div>
          </Card>
        ))}
      </div>

      {!groups.length ? (
        <EmptyState
          icon={Users} title="No planning groups yet"
          description="Add active team members on Team & Roster — each role/cohort becomes a group you can plan here."
        />
      ) : (
        <>
          {groups.length > 1 ? (
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList>
                <TabsTrigger value="__all__">All groups</TabsTrigger>
                {groups.map((g) => (
                  <TabsTrigger key={g.key} value={g.key}>
                    {g.key} <span className="ml-1 text-[10px] text-muted-foreground">{g.people.length}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          ) : null}

          <div className="space-y-4">
            {visible.map((g) => (
              <div key={g.key} className="space-y-1.5">
                {groups.length > 1 && activeGroup === undefined ? (
                  <div className="flex items-center gap-2 px-0.5">
                    <span className="text-sm font-semibold">{g.key}</span>
                    {g.rideAlong ? <Badge variant="outline" className="text-[10px]">Ride-along{g.capBy ? ` · capped by ${g.capBy}` : ""}</Badge> : null}
                    {g.relief.length ? <Badge variant="outline" className="text-[10px]">{g.relief.length} relief</Badge> : null}
                  </div>
                ) : null}
                <RosterGrid
                  group={g} days={days} today={todayLocal()} disabled={!canManage}
                  slug={slug} actual={data.actual}
                  onEdit={(person, date) => openCell(g, person, date)}
                />
              </div>
            ))}
          </div>
        </>
      )}

      {/* Standing requests the planner keeps honouring */}
      {pins.length || overrides.length ? (
        <Card className="gap-2 px-4 py-3">
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <CalendarRange className="size-4 text-muted-foreground" /> Saved requests &amp; demand overrides
            <InfoHint title="Saved requests">
              <p>Standing instructions the planner honours every time it runs — days off, hold or avoid a shift, and
              per-shift demand changes. Remove one, then Repair to re-plan without it.</p>
            </InfoHint>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {pins.map((p) => (
              <Badge key={p.id} variant="secondary" className="gap-1.5 py-1 text-[11px] font-normal">
                <span className="font-medium">{nameOf.get(p.employeeId) ?? "Someone"}</span>
                {p.type === "off" ? "off" : p.type === "avoid" ? `avoids ${p.shift}` : `on ${p.shift}`}
                <span className="text-muted-foreground">{fmtDate(p.from)}–{fmtDate(p.to)}</span>
                {canManage ? (
                  <button type="button" aria-label="Remove request" disabled={busy === `pin-${p.id}`} onClick={() => deletePin(p.id)}>
                    <Trash2 className="size-3 text-destructive" />
                  </button>
                ) : null}
              </Badge>
            ))}
            {overrides.map((o) => (
              <Badge key={o.id} variant="secondary" className="gap-1.5 py-1 text-[11px] font-normal">
                <span className="font-medium">{o.group}</span> {o.shift} needs {o.count}
                <span className="text-muted-foreground">{fmtDate(o.from)}–{fmtDate(o.to)}</span>
                {canManage ? (
                  <button type="button" aria-label="Remove override" disabled={busy === `ovr-${o.id}`} onClick={() => deleteOverride(o.id)}>
                    <Trash2 className="size-3 text-destructive" />
                  </button>
                ) : null}
              </Badge>
            ))}
          </div>
        </Card>
      ) : null}

      {/* How it works */}
      <Dialog open={howTo} onOpenChange={setHowTo}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>How the shift roster plan works</DialogTitle>
            <DialogDescription>One grid, a fortnight per shift, sequenced.</DialogDescription>
          </DialogHeader>
          <ol className="space-y-3 text-sm">
            {[
              ["Set the demand", "In Settings, give each group its shifts (S1..Sn) and how many people each shift needs per day. Mark who is rotational week-off cover, and mark ride-along trainees with the group that caps them."],
              ["Generate", "Builds a fresh fortnight-by-fortnight plan: everyone holds one shift for 14 days, then steps to the next shift in sequence after two bridging days off — 2 days off a week, never the same shift twice in a row, and enough rest between shifts."],
              ["Repair", "Keeps the plan you have and makes the smallest change that fixes rule breaks and fills gaps. Use it after leave is approved or a request is added."],
              ["Ask for a change", "Type it in plain words — “Juan next week off”, “Maria avoids nights”, “need 6 on S2 in week one”. It becomes a standing request and only the affected people are re-planned."],
              ["Override a day", "Click any cell to set that person's day by hand — work a specific shift, week off, holiday, vacation or sick. Manual days are kept when you Repair."],
              ["Import / Export", "Import the client's OPERATIONAL FLEET ROSTER workbook to load an existing plan (matched by LDAP); Export writes the current grid back out in the same layout."],
            ].map(([t, d], i) => (
              <li key={t} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{i + 1}</span>
                <div><div className="font-semibold">{t}</div><div className="text-muted-foreground">{d}</div></div>
              </li>
            ))}
          </ol>
          <DialogFooter><Button onClick={() => setHowTo(false)}>Got it</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cell editor */}
      <Dialog open={!!cell} onOpenChange={(o) => !o && busy !== "cell" && setCell(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{cell?.person.name} · {cell ? fmtDate(cell.date) : ""}</DialogTitle>
            <DialogDescription>
              {cell?.person.cells[cell.date] ? "Change this day." : "Set this day by hand."} A manual day is kept when you Repair.
            </DialogDescription>
          </DialogHeader>
          {cell && data.actual && cell.date <= data.today ? (() => {
            const att = data.actual[cell.person.id]?.[cell.date];
            const m = planVsActual(cell.person.cells[cell.date] as PlanDay | undefined, att?.status, cell.date < data.today);
            return (
              <div className={cn("flex items-center gap-2 rounded-md border px-3 py-2 text-xs",
                m?.tone === "warn" ? "border-[#d03b3b]/40 bg-[#d03b3b]/5" : "bg-muted/30")}>
                <ClipboardCheck className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <b>Attendance:</b> {att ? `${att.status.replace("_", " ")}${att.checkIn ? ` · ${att.checkIn}${att.checkOut ? `–${att.checkOut}` : ""}` : ""}` : "not marked"}
                  {m ? <span className={m.tone === "warn" ? "text-[#d03b3b]" : "text-muted-foreground"}> — {m.label}</span> : null}
                </span>
                <Link href={`/p/${slug}/attendance?date=${cell.date}&focus=${cell.person.id}`} className="shrink-0 font-semibold text-primary hover:underline">Open →</Link>
              </div>
            );
          })() : null}
          {cell ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs">What are they doing?</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(["work", "off", "holiday", "vacation", "sick"] as RosterKind[]).map((k) => (
                    <button
                      key={k} type="button"
                      onClick={() => setCellForm((f) => ({ ...f, kind: k, shift: f.shift || cell.group.shifts[0] || "" }))}
                      className={cn(
                        "press-scale rounded-md border px-3 py-2 text-left text-xs transition-colors",
                        cellForm.kind === k ? "border-primary bg-primary/10 font-semibold" : "bg-card hover:bg-accent"
                      )}
                    >{KIND_LABEL[k]}</button>
                  ))}
                </div>
              </div>
              {cellForm.kind === "work" ? (
                <div className="space-y-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Shift</Label>
                    <Select value={cellForm.shift} onValueChange={(v) => setCellForm((f) => ({ ...f, shift: v }))}>
                      <SelectTrigger><SelectValue placeholder="Choose a shift" /></SelectTrigger>
                      <SelectContent>
                        {cell.group.shifts.map((s, i) => <SelectItem key={s} value={s}>S{i + 1} · {s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch checked={cellForm.ot} onCheckedChange={(v) => setCellForm((f) => ({ ...f, ot: v }))} />
                    <Label className="text-xs">Overtime</Label>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            {cell?.person.cells[cell.date] ? (
              <Button
                variant="ghost" className="mr-auto text-destructive" disabled={busy === "cell"}
                onClick={() => setCellForm({ kind: null, shift: "", ot: false })}
              ><X className="size-4" /> Clear day</Button>
            ) : null}
            <Button variant="ghost" onClick={() => setCell(null)} disabled={busy === "cell"}>Cancel</Button>
            <Button className="press-scale" disabled={busy === "cell"} onClick={saveCell}>
              {busy === "cell" ? <Loader2 className="size-4 animate-spin" /> : null} Save day
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {data && settingsOpen ? (
        <RosterSettingsDialog
          slug={slug} onClose={() => setSettingsOpen(false)}
          groups={groups} closed={data.closed} onSaved={refresh}
        />
      ) : null}
      {data ? (
        <RosterChangeDialog
          slug={slug} open={changeOpen} onOpenChange={setChangeOpen}
          groups={groups} from={from} weeks={weeks} onDone={refresh}
        />
      ) : null}

      {totals.issues ? (
        <p className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <AlertTriangle className="size-3.5 text-destructive" />
          {totals.issues} rule break{totals.issues === 1 ? "" : "s"} on the grid — hover a person&rsquo;s ⚠ to see them, or run Repair to fix what can be.
        </p>
      ) : null}
    </div>
  );
}
