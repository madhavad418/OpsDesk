"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  CheckCircle2, AlertTriangle, Users, Car, ShieldCheck, TrendingUp, TrendingDown, Minus, Activity,
  CalendarDays, GraduationCap, Siren, Clock3, ArrowRight, Info, CalendarPlus, Wrench, RefreshCw, ChevronRight,
} from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { toast } from "sonner";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import { Donut } from "@/components/shared/donut";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { fmtDate } from "@/lib/format";
import { addDays } from "@/lib/compliance";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";
import { Spinner } from "@/components/shared/fetch-progress";
import { ShiftDrawer, type ShiftPerson } from "./shift-drawer";

/* Shape mirrors lib/ops.ts computeOps() and lib/readiness.ts Blocker. */
type RAG = "GREEN" | "AMBER" | "RED" | "NONE";
interface Blocker {
  type: string; severity: "RED" | "AMBER"; entityType: string; entityId: string; entityName: string;
  reason: string; owner: string; dueAt?: string; affectedShiftId: string; affectedShiftCode: string; date: string; shift: string;
}
interface Ops {
  today: string; realToday: string; isHistorical: boolean; nowHour: number; lastRefreshedAt: string;
  project: { name: string; city?: string; client: string; timezone: string };
  readiness: {
    hasPlan: boolean; operationalPct: number | null; rag: RAG; teamsReady: number; teamsPlanned: number;
    attendance: { present: number; scheduled: number; pct: number; deltaVsYesterday: number; recorded: boolean };
    compliance: { compliant: number; required: number; pct: number; rag: RAG };
    fleet: { ready: number; required: number; total: number; pct: number; rag: RAG };
    criticalBlockers: number; topBlockers: Blocker[];
    crew: { present: number; planned: number };
    deltas: { readinessPct: number | null; blockers: number | null; compliancePct: number };
    confidence: { pct: number | null; rag: RAG; ready: number; planned: number };
  };
  shiftStatus: { shift: string; plannedHc: number; present: number; teamsReady: number; teamsPlanned: number; carsReady: number; carsRequired: number; started: boolean; ended: boolean; rag: RAG; impact: string; blockers: Blocker[]; reserve: { total: number; present: number };
    breakdown: { absent: number; unmarked: number; weekOff: number; leave: number }; people: ShiftPerson[] }[];
  nextShift: null | { shift: string; date: string; planned: number; ready: number; source: "plan" | "roster"; requirements: { name: string; needed: number; ready: number; gap: number; severity: RAG; drilldown: string }[]; blockers: Blocker[]; risks: Blocker[] };
  funnel: { activeHc: number; available: number; trained: number; compliant: number; deployable: number; trainingTracked: boolean };
  leaveCapacity: { capPercent: number; cap: number; weekStart: string; custom?: boolean; days: { date: string; onLeave: number; pct: number; overCap: boolean; roleMinimumBreached: boolean; breaches: string[]; rag: RAG; byShift: Record<string, number>; byShiftPct: { shift: string; hc: number; off: number; pct: number }[]; week: "this" | "next"; isToday: boolean; isPast: boolean }[] };
  complianceStatus: { id: string; name: string; expiryBased: boolean; adHoc: boolean; valid: number; expiring: number; expired: number; missing: number; total: number }[];
  trainingReadiness: { controls: { id: string; name: string }[]; byCohort: { cohort: string; hc: number; perControl: { id: string; done: number }[]; productionReady: number; notApplicable: number; readyPct: number; rag: RAG }[] };
  fleet: { total: number; operational: number; requiredFromPlan: boolean; maintenanceDue: { code: string; on: string; overdue: boolean }[]; maintenance: number; inspection: number; brokenDown: number; onHold: number; availabilityPct: number; required: number; rag: RAG; utilisationPct: number; affectedShifts: { code: string; date: string; shift: string }[] };
  safety: { tracked: boolean; incidents30d: number; nearMisses30d: number; ratePer1000h: number | null; operatingHours30d: number; critical30d: number; daysSinceLast: number | null; openInvestigations: number; actionsOverdue: number; overdueActions: { title: string; owner: string; due?: string }[]; rag: RAG };
  delivery: { tracked: boolean; planned: number; completed: number; cancelled: number; pct: number | null; rag: RAG; plannedHours: number; deliveredHours: number; varianceHours: number };
  lostHours: { total: number; breakdown: { reason: string; label: string; owner: string; action: string; hours: number; pct: number }[] };
  activity: { people: number; roles: string[]; plannedHours: number; actualHours: number; daysWorked: number; productiveCoveragePct: number | null; areasAssigned: number | null; areasCompleted: number | null; validSubmissionsPct: number | null };
  wouldBlock: { employeeId: string; name: string; control: string; kind: "compliance" | "training"; reason: string }[];
  workforceRisk: { complianceExpiries: number; leaveCapacityRisks: number; licenceRenewals: number; projectedHcShortages: number; shortages: { role: string; need: number; have: number }[]; upcomingExpiries: { name: string; control: string; on: string; daysLeft: number; severity: RAG }[]; licenceTracked: boolean };
  rosterExceptions: { label: string; count: number; severity: RAG; items: Blocker[] }[];
  recentAlerts: { id: string; when: string; summary: string; action: string; severity: "danger" | "warn" | "info"; owner: string; status: "open" | "planned" | "in_progress" | "done"; note: string }[];
  banner: { tone: "ok" | "warn" | "danger" | "none"; headline: string; detail: string };
}

/* Status palette from the validated dataviz reference. */
const GOOD = "#0ca30c", WARN = "#fab219", BAD = "#d03b3b", SERIOUS = "#ec835a", NEUTRAL = "#898781";
const SERIES = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4"];
/** "Nothing on file": neutral diagonal texture, so it reads as data rather
 *  than as the empty end of a track. */
const MISSING_FILL = `repeating-linear-gradient(135deg, ${NEUTRAL}66 0 2px, ${NEUTRAL}26 2px 5px)`;
const ragColor = (r: RAG) => (r === "GREEN" ? GOOD : r === "AMBER" ? WARN : r === "RED" ? BAD : NEUTRAL);
const ragLabel = (r: RAG) => (r === "GREEN" ? "On track" : r === "AMBER" ? "Monitor" : r === "RED" ? "At risk" : "—");

/** "2h ago" / "3d ago" — the reference dashboard's alert timestamps. */
function ago(iso: string, now = Date.now()) {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function Dot({ rag }: { rag: RAG }) {
  return <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: ragColor(rag) }} aria-hidden />;
}

function Kpi({ label, value, sub, rag, delta, deltaLabel, deltaSuffix = "", onClick, info }: {
  label: string; value: string; sub: string; rag: RAG; delta?: number; deltaLabel?: string; deltaSuffix?: string;
  onClick?: () => void; info?: React.ReactNode;
}) {
  const DeltaIcon = delta === undefined ? null : delta > 0 ? TrendingUp : delta < 0 ? TrendingDown : Minus;
  return (
    <Card className={cn("gap-1 px-4 py-3", onClick && "cursor-pointer transition-colors hover:bg-accent/40")}
      onClick={onClick} role={onClick ? "button" : undefined}>
      <div className="flex min-h-9 items-start justify-between gap-1 text-[11px] font-semibold leading-tight text-muted-foreground">
        <span className="flex min-w-0 items-start gap-1"><span>{label}</span>{info ? <InfoHint title={label} className="mt-px">{info}</InfoHint> : null}</span>
        <Dot rag={rag} />
      </div>
      <div className="text-2xl font-bold leading-tight tabular-nums">{value}</div>
      <div className="text-[11px] text-muted-foreground">{sub}</div>
      {DeltaIcon && delta !== undefined ? (
        <div className={cn("flex items-center gap-1 text-[10px]", delta > 0 ? "text-[#0ca30c]" : delta < 0 ? "text-[#d03b3b]" : "text-muted-foreground")}>
          <DeltaIcon className="size-3" /> {delta > 0 ? "+" : ""}{delta}{deltaSuffix} {deltaLabel}
        </div>
      ) : null}
    </Card>
  );
}

/** Section heading with an anchor the jump bar scrolls to. */
function SectionHead({ id, title, hint }: { id: string; title: string; hint?: string }) {
  return (
    <div id={id} className="flex scroll-mt-20 items-center gap-3 pt-3">
      <h2 className="shrink-0 text-xs font-bold uppercase tracking-wider text-muted-foreground">{title}</h2>
      {hint ? <span className="hidden shrink-0 text-[11px] text-muted-foreground/70 md:inline">{hint}</span> : null}
      <span className="h-px flex-1 bg-border" aria-hidden />
    </div>
  );
}

const SECTIONS = [
  { id: "dash-today", label: "Today" },
  { id: "dash-people", label: "People & leave" },
  { id: "dash-fleet", label: "Fleet, training & safety" },
  { id: "dash-delivery", label: "Delivery" },
  { id: "dash-risks", label: "Risks & alerts" },
];

function Panel({ title, icon: Icon, children, action, info }: { title: string; icon?: typeof Users; children: React.ReactNode; action?: React.ReactNode; info?: React.ReactNode }) {
  return (
    <Card className="h-full gap-2 px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-bold leading-tight">
          {Icon ? <Icon className="size-4 shrink-0 text-primary" /> : null}
          <span className="truncate" title={title}>{title}</span>
          {info ? <InfoHint title={title}>{info}</InfoHint> : null}
        </span>
        {action ? <span className="shrink-0 text-right">{action}</span> : null}
      </div>
      {children}
    </Card>
  );
}

function Tbl({ head, rows, onRow, minWidth, wrap = [], hints = [] }: {
  head: string[]; rows: React.ReactNode[][]; onRow?: (i: number) => void;
  /** Column indexes allowed to wrap — free text like impact or drill-down. */
  wrap?: number[];
  /** Wrapping headers are what knocks these little tables out of line — give
   *  the table a floor and let the panel scroll instead. */
  minWidth?: number;
  /** The ⓘ per column header, same order as `head`. */
  hints?: React.ReactNode[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-xs" style={minWidth ? { minWidth } : undefined}>
        <thead><tr className="border-b text-[10px] text-muted-foreground">
          {head.map((h, i) => <th key={h + i} className={cn("whitespace-nowrap px-1 py-1 font-semibold align-bottom", i === 0 ? "text-left" : "text-right")}>
            {hints[i] ? <span className="inline-flex items-center gap-0.5">{h}<InfoHint title={h}>{hints[i]}</InfoHint></span> : h}
          </th>)}
        </tr></thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} className={cn("border-b last:border-0", onRow && "cursor-pointer hover:bg-accent/40")} onClick={onRow ? () => onRow(ri) : undefined}>
              {r.map((c, ci) => <td key={ci} className={cn("px-1 py-1.5 tabular-nums", wrap.includes(ci) ? "min-w-[90px] leading-snug" : "whitespace-nowrap", ci === 0 ? "font-medium" : "text-right")}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Empty state: fills whatever height the panel has, so a panel with nothing
 *  to show still lines up with its neighbours instead of leaving a gap. */
function Empty({ text, href, cta }: { text: string; href?: string; cta?: string }) {
  return (
    <div className="flex min-h-24 flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/20 px-4 py-5 text-center text-[11px] leading-relaxed text-muted-foreground">
      <span className="flex size-8 items-center justify-center rounded-full bg-muted"><Info className="size-4" /></span>
      <span className="max-w-sm">{text}</span>
      {href && cta ? (
        <Link href={href} className="inline-flex items-center gap-1 rounded-md border bg-card px-2.5 py-1 font-semibold text-primary transition-colors hover:border-primary/40 hover:bg-primary/5">
          {cta} <ArrowRight className="size-3" />
        </Link>
      ) : null}
    </div>
  );
}

/** One number with its label — the single tile style for the lower panels. */
function StatTile({ label, value, info, tone, sub }: {
  label: string; value: React.ReactNode; info?: React.ReactNode; tone?: RAG; sub?: React.ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-lg border bg-muted/20 px-3 py-2.5">
      <div className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
        <span className="truncate" title={label}>{label}</span>{info ? <InfoHint title={label}>{info}</InfoHint> : null}
      </div>
      <div className={cn("mt-0.5 text-xl font-bold leading-tight tabular-nums",
        tone === "RED" ? "text-[#d03b3b]" : tone === "AMBER" ? "text-[#b07800]" : tone === "GREEN" ? "text-[#0a7a0a] dark:text-[#5fd35f]" : "")}>{value}</div>
      {sub ? <div className="truncate text-[10px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

/** Lost-hours reasons: categorical slots in fixed order, "Other" always neutral.
 *  Donut and legend read from the same map so they can never disagree. */
const LOST_STROKE: Record<string, string> = {
  "#2a78d6": "stroke-[#2a78d6]", "#eb6834": "stroke-[#eb6834]", "#1baf7a": "stroke-[#1baf7a]",
  "#eda100": "stroke-[#eda100]", "#e87ba4": "stroke-[#e87ba4]", "#898781": "stroke-[#898781]",
};
const lostColor = (b: { reason: string; label: string }, i: number) =>
  /^other$/i.test(b.reason) || /^other$/i.test(b.label) ? NEUTRAL : SERIES[i % SERIES.length]!;

/** The drill-down: every red or amber figure opens this with the blockers
 *  behind it — person or vehicle, reason, owner, affected shift. */
/** Where each kind of blocker gets fixed — shown on the row so the link is
 *  never a surprise. */
const FIX_ON: Record<string, string> = {
  compliance: "Fix in Compliance", training: "Fix in Training", attendance: "Fix in Attendance",
  employee_block: "Open in Team & Roster", roster: "Open in Team & Roster",
  vehicle_status: "Fix in Fleet", safety_hold: "Fix in Fleet",
  crew: "Fix in Auto-Assign Shift Plan", vehicle: "Fix in Auto-Assign Shift Plan",
};

interface DrawerData {
  title: string; blockers: Blocker[]; risks?: Blocker[];
  /** Not blocking anything yet — usually because nothing is planned. */
  extra?: { title: string; items: { id: string; name: string; reason: string; href: string }[] };
  /** The numbers behind the card - shown whether or not anything is blocking. */
  context?: { label: string; value: string }[];
  note?: string;
  link?: { href: string; label: string };
}

/** Sub-heading inside the drill-down popup — same treatment for every group. */
function GroupHead({ children, n, info }: { children: React.ReactNode; n?: number; info?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
      <span>{children}</span>
      {n !== undefined ? <span className="rounded-full bg-muted px-1.5 text-[10px] font-semibold tabular-nums text-foreground">{n}</span> : null}
      {info}
      <span className="h-px flex-1 bg-border" aria-hidden />
    </div>
  );
}

function BlockerDrawer({ open, onClose, title, blockers, risks, slug, context, note, link, extra }: {
  open: boolean; onClose: () => void; title: string; blockers: Blocker[]; risks?: Blocker[]; slug: string;
} & Pick<DrawerData, "context" | "note" | "link" | "extra">) {
  const owners = [...new Set(blockers.map((b) => b.owner))];
  /** Land on the page that actually clears the blocker, with the person or
   *  vehicle already picked out — not just the page they happen to live on. */
  const href = (b: Blocker) => {
    const focus = `focus=${encodeURIComponent(b.entityId)}`;
    switch (b.type) {
      case "compliance": return `/p/${slug}/compliance?${focus}`;
      case "training": return `/p/${slug}/training?${focus}`;
      case "attendance": return `/p/${slug}/attendance?date=${b.date}&${focus}`;
      case "employee_block": return `/p/${slug}/roster?${focus}`;
      case "vehicle_status":
      case "safety_hold": return `/p/${slug}/analytics?tab=fleet&${focus}`;
      case "roster": return b.entityType === "employee" ? `/p/${slug}/roster?${focus}` : `/p/${slug}/planning?date=${b.date}`;
      default: return `/p/${slug}/planning?date=${b.date}`;
    }
  };
  const clear = !blockers.length && !risks?.length;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {/* Centred popup, same frame as the shift popup: header stays put, the body scrolls. */}
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2 text-base leading-snug">
            {clear ? <CheckCircle2 className="size-4 shrink-0 text-[#0ca30c]" /> : <AlertTriangle className="size-4 shrink-0 text-[#d03b3b]" />}
            {title}
          </DialogTitle>
          <DialogDescription>
            {blockers.length} blocker{blockers.length === 1 ? "" : "s"}{risks?.length ? ` · ${risks.length} risk${risks.length === 1 ? "" : "s"}` : ""} — each names what to fix and who owns it.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {context?.length ? (
            <div className={cn("grid gap-2", context.length === 1 ? "grid-cols-1" : context.length === 3 ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4")}>
              {context.map((c) => (
                <div key={c.label} className="min-w-0 rounded-lg border bg-card px-3 py-2">
                  <div className="truncate text-[10px] font-semibold uppercase tracking-wide text-muted-foreground" title={c.label}>{c.label}</div>
                  <div className={cn("font-bold tabular-nums leading-tight", c.value.length > 18 ? "text-xs font-semibold" : "text-lg")}>{c.value}</div>
                </div>
              ))}
            </div>
          ) : null}
          {clear ? (
            <div className="flex items-center gap-2 rounded-lg border border-[#0ca30c]/30 bg-[#0ca30c]/5 px-3 py-2.5 text-sm text-[#0a7a0a] dark:text-[#5fd35f]">
              <CheckCircle2 className="size-4 shrink-0" /> Nothing is blocking this.
            </div>
          ) : null}
          {owners.map((owner) => (
            <div key={owner}>
              <GroupHead n={blockers.filter((b) => b.owner === owner).length} info={<InfoHint title={owner}>
                <p>Blockers the {owner} team fixes, set by problem type (e.g. compliance → Compliance, vehicles → Fleet). “Fix by” is the start of the affected shift.</p>
              </InfoHint>}>{owner}</GroupHead>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {blockers.filter((b) => b.owner === owner).map((b, i) => (
                  <Link key={i} href={href(b)} onClick={onClose}
                    className="group block rounded-lg border border-l-4 border-l-[#d03b3b] bg-card px-3 py-2 text-xs transition-colors hover:bg-[#d03b3b]/5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate font-semibold">{b.entityName}</span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">{b.affectedShiftCode} · {fmtDate(b.date)}</span>
                    </div>
                    <div className="mt-0.5 text-[#b02b2b] dark:text-[#f08585]">{b.reason}</div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                      <span>{b.dueAt ? `Fix by ${b.dueAt}` : `Owner: ${b.owner}`}</span>
                      <span className="inline-flex items-center gap-0.5 font-semibold text-primary">{FIX_ON[b.type] ?? "Open shift plan"}<ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" /></span>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ))}
          {risks?.length ? (
            <div>
              <GroupHead n={risks.length} info={<InfoHint title="Risks — not blocking yet">
                <p>Amber warnings: a compliance or training item lapsing within 7 days of the shift, or attendance still unmarked after it started. Not blocking yet.</p>
              </InfoHint>}>Risks — not blocking yet</GroupHead>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {risks.map((b, i) => (
                  <div key={i} className="rounded-lg border border-l-4 border-l-[#fab219] bg-card px-3 py-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate font-semibold">{b.entityName}</span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">{b.owner} · {b.affectedShiftCode}</span>
                    </div>
                    <div className="mt-0.5 text-[#8a5e00] dark:text-[#fab219]">{b.reason}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {extra?.items.length ? (
            <div>
              <GroupHead n={extra.items.length}>{extra.title}</GroupHead>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {extra.items.slice(0, 40).map((x, i) => (
                  <Link key={`${x.id}_${i}`} href={x.href} onClick={onClose}
                    className="block rounded-lg border border-l-4 border-l-[#fab219] bg-card px-3 py-2 text-xs transition-colors hover:bg-[#fab219]/10">
                    <div className="truncate font-semibold">{x.name}</div>
                    <div className="mt-0.5 text-[#8a5e00] dark:text-[#fab219]">{x.reason}</div>
                  </Link>
                ))}
              </div>
              {extra.items.length > 40 ? (
                <p className="pt-2 text-[11px] text-muted-foreground">…and {extra.items.length - 40} more.</p>
              ) : null}
            </div>
          ) : null}
        </div>

        {note || link ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t bg-muted/30 px-5 py-3">
            {note ? <p className="min-w-0 flex-1 basis-64 text-[11px] leading-relaxed text-muted-foreground">{note}</p> : <span className="flex-1" />}
            {link ? (
              <Button asChild size="sm" className="press-scale shrink-0">
                <Link href={link.href} onClick={onClose}>{link.label} <ArrowRight className="size-3.5" /></Link>
              </Button>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface LeaveDayEntry {
  id: string; employeeName: string; jobRole: string; ldap: string; shiftTiming: string;
  category: string; plannedType: "planned" | "unplanned" | null;
  startDate: string; endDate: string; status: "pending" | "approved";
}
type LeaveDayStats = Ops["leaveCapacity"]["days"][number];

/** Why a day on the Leave Capacity chart spiked: everyone approved (and
 *  anyone still pending) off that day, by name — not just the percentage. */
function LeaveDayDrawer({ slug, date, dayStats, onClose }: {
  slug: string; date: string | null; dayStats?: LeaveDayStats; onClose: () => void;
}) {
  const { data, loading } = useApi<{ entries: LeaveDayEntry[] }>(date ? `/api/projects/${slug}/leave-calendar?from=${date}&to=${date}` : null);
  const onDay = (data?.entries ?? []).filter((e) => e.startDate <= (date ?? "") && e.endDate >= (date ?? ""));
  const approved = onDay.filter((e) => e.status === "approved");
  const pending = onDay.filter((e) => e.status === "pending");

  return (
    <Sheet open={!!date} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{date ? fmtDate(date) : ""} — who&apos;s on leave</SheetTitle>
          <SheetDescription>
            {dayStats ? `${dayStats.onLeave} of the active roster off (${dayStats.pct}%)${dayStats.roleMinimumBreached ? " — a role minimum is breached" : ""}.` : "Approved leave for this day."}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-6">
          {dayStats?.breaches.length ? (
            <div className="space-y-1 rounded-lg border border-[#d03b3b]/40 bg-[#d03b3b]/5 px-3 py-2 text-xs text-[#b02b2b] dark:text-[#f08585]">
              {dayStats.breaches.map((b, i) => <div key={i}>{b}</div>)}
            </div>
          ) : null}
          {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
          {!loading && approved.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-[#0ca30c]"><CheckCircle2 className="size-4" /> Nobody approved off this day.</div>
          ) : (
            <div className="space-y-1.5">
              {approved.map((e) => (
                <div key={e.id} className="rounded-md border px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">{e.employeeName}</span>
                    {e.ldap ? <span className="text-muted-foreground">@{e.ldap}</span> : null}
                    <Badge variant="secondary" className="font-normal">{e.category}</Badge>
                    {e.plannedType ? (
                      <Badge variant="outline" className={cn("font-normal", e.plannedType === "planned" ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "border-[#b07800]/40 text-[#8a5e00] dark:text-[#fab219]")}>
                        {e.plannedType === "planned" ? "Planned" : "Unplanned"}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {e.jobRole}{e.shiftTiming ? ` · ${e.shiftTiming}` : ""} · {fmtDate(e.startDate)}{e.startDate !== e.endDate ? ` → ${fmtDate(e.endDate)}` : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
          {pending.length ? (
            <div>
              <div className="mb-1.5 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                <span>Also pending ({pending.length}) — not yet counted above</span>
                <InfoHint title="Also pending">
                  <p>Requests covering this day still awaiting a decision. Only approved leave counts towards the percentage.</p>
                </InfoHint>
              </div>
              <div className="space-y-1.5">
                {pending.map((e) => (
                  <div key={e.id} className="rounded-md border border-[#b07800]/40 bg-[#b07800]/5 px-3 py-2 text-xs">
                    <span className="font-semibold">{e.employeeName}</span> <span className="text-muted-foreground">— {e.category}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          <Button asChild variant="outline" size="sm" className="w-full">
            <Link href={`/p/${slug}/leave`} onClick={onClose}>Open Leave <ArrowRight className="size-3.5" /></Link>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** What each Roster Exceptions row counts — mirrors lib/ops.ts label(). */
const EXCEPTION_HOW: Record<string, string> = {
  "Insufficient staffing": "A planned team-shift is missing a role it needs (e.g. needs 1 Driver, has 0). Add crew on the Auto-Assign Shift Plan.",
  "Invalid compliance": "Someone on a planned crew has a mandatory compliance item expired, overdue or not on file on that shift’s date. Fix it in Compliance or swap them out.",
  "Not production-qualified": "Someone on a planned crew hasn’t passed a training stage that applies to their role. Record it on Training or swap them out.",
  "Leave / roster conflict": "Someone is on approved leave on a day they are still rostered onto a team-shift. Replace them on the Auto-Assign Shift Plan.",
  "Duplicate vehicle assignment": "The same vehicle is on two team-shifts on the same date and shift.",
  "Overlapping assignment": "The same person is on two team-shifts on the same date and shift.",
  "Role mismatch": "Someone is rostered in a role that isn’t their job role (e.g. placed as Driver but is Depot Ops).",
  "Weekly-hour issue": "Senior-approved attendance in the last 7 days adds up to more than the 48-hour weekly limit (EU Working Time Directive).",
  "Unavailable vehicle": "A planned team-shift has no vehicle assigned, or its vehicle is retired. Assign one on the Auto-Assign Shift Plan.",
};

const ALERT_STATUS: Record<string, { label: string; cls: string }> = {
  open: { label: "Open", cls: "border-[#d03b3b]/40 text-[#b02b2b] dark:text-[#f08585]" },
  planned: { label: "Planned", cls: "border-[#2a78d6]/40 text-[#1f5ea8] dark:text-[#7fb2f0]" },
  in_progress: { label: "In progress", cls: "border-[#b07800]/40 text-[#8a5e00] dark:text-[#fab219]" },
  done: { label: "Done", cls: "border-[#0ca30c]/40 text-[#0a7a0a] dark:text-[#5fd35f]" },
};

export function OpsBoard({ slug }: { slug: string }) {
  const router = useRouter();
  const search = useSearchParams();
  // ?date=YYYY-MM-DD reviews that day instead of today — every panel below
  // recomputes as of it. Omitted (or today itself) is the live view.
  const viewDate = search.get("date");
  // ?leaveFrom&leaveTo redraw only the Leave Capacity panel over those days.
  const leaveFrom = search.get("leaveFrom");
  const leaveTo = search.get("leaveTo");
  const apiQs = new URLSearchParams();
  if (viewDate) apiQs.set("date", viewDate);
  if (leaveFrom && leaveTo) { apiQs.set("leaveFrom", leaveFrom); apiQs.set("leaveTo", leaveTo); }
  const { data, error, loading, fetching, refresh } = useApi<Ops>(`/api/projects/${slug}/ops${apiQs.size ? `?${apiQs}` : ""}`);
  function setViewDate(next: string) {
    const params = new URLSearchParams(search.toString());
    if (next) params.set("date", next); else params.delete("date");
    router.replace(`/p/${slug}/analytics?${params.toString()}`);
  }
  function setLeaveRange(from: string | null, to: string | null) {
    const params = new URLSearchParams(search.toString());
    if (from && to) {
      const [a, b] = from <= to ? [from, to] : [to, from];
      params.set("leaveFrom", a); params.set("leaveTo", b);
    } else { params.delete("leaveFrom"); params.delete("leaveTo"); }
    router.replace(`/p/${slug}/analytics?${params.toString()}`, { scroll: false });
  }
  const [pickingLeave, setPickingLeave] = useState(false);
  const [leaveWeek, setLeaveWeek] = useState(0);
  const [showDone, setShowDone] = useState(false);
  const [leaveDay, setLeaveDay] = useState<string | null>(null);
  async function setAlertStatus(id: string, status: string) {
    try {
      await apiSend(`/api/projects/${slug}/alerts/${id}`, "PATCH", { status });
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't update the alert");
    }
  }
  const [drawer, setDrawer] = useState<DrawerData | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** Which shift's detail drawer is open (index into shiftStatus). */
  const [shiftOpen, setShiftOpen] = useState<number | null>(null);
  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;
  const d = data; const r = d.readiness;
  const allTodayBlockers = d.shiftStatus.flatMap((s) => s.blockers);
  /** Said in every drawer: a blocker exists against a planned team-shift, so
   *  these lists are never the whole roster. */
  const when = d.isHistorical ? `${fmtDate(d.today)}` : "today";
  const scopeNote = `Blockers are raised against planned team-shifts, so this covers the ${r.teamsPlanned} team${r.teamsPlanned === 1 ? "" : "s"} planned ${when}${!d.isHistorical && d.nextShift ? " and the next shift" : ""} — not everyone on the roster.`;
  const opsValue = r.operationalPct === null ? "—" : `${r.operationalPct}%`;

  /** "Needs attention": the few things worth acting on, worst first — pulled
   *  together from panels further down so nobody has to scan the whole board. */
  const attention: { key: string; rag: "RED" | "AMBER"; title: string; detail: string; go: () => void }[] = [];
  const goTo = (href: string) => () => router.push(href);
  if (r.criticalBlockers) attention.push({ key: "blockers", rag: "RED", title: `${r.criticalBlockers} critical blocker${r.criticalBlockers === 1 ? "" : "s"}`, detail: "Stopping planned teams", go: () => setDrawer({ title: "Action plan — everything blocking today and the next shift", blockers: [...allTodayBlockers, ...(d.nextShift?.blockers ?? [])], risks: d.nextShift?.risks }) });
  const notPresentStarted = d.shiftStatus.filter((s) => s.started && !s.ended).reduce((n, s) => n + (s.plannedHc - s.present), 0);
  if (!d.isHistorical && notPresentStarted > 0) attention.push({ key: "absent", rag: r.attendance.pct < 85 ? "RED" : "AMBER", title: `${notPresentStarted} not present`, detail: "On shifts already running", go: goTo(`/p/${slug}/attendance`) });
  for (const q of d.nextShift?.requirements ?? []) if (q.gap > 0 && q.name !== "Compliance-qualified") attention.push({ key: `next-${q.name}`, rag: "RED", title: `${q.gap} ${q.name.toLowerCase()} short`, detail: `For ${d.nextShift!.shift}`, go: goTo(`/p/${slug}/planning`) });
  if (r.compliance.required && r.compliance.compliant < r.compliance.required) attention.push({ key: "compliance", rag: r.compliance.rag === "RED" ? "RED" : "AMBER", title: `${r.compliance.required - r.compliance.compliant} not fully compliant`, detail: `${r.compliance.pct}% of ${r.compliance.required} ready`, go: goTo(`/p/${slug}/compliance`) });
  if (d.workforceRisk.complianceExpiries) attention.push({ key: "expiries", rag: "AMBER", title: `${d.workforceRisk.complianceExpiries} compliance expir${d.workforceRisk.complianceExpiries === 1 ? "y" : "ies"}`, detail: "In the next 30 days", go: goTo(`/p/${slug}/compliance`) });
  if (d.workforceRisk.projectedHcShortages) attention.push({ key: "hc", rag: "AMBER", title: `${d.workforceRisk.projectedHcShortages} headcount shortage${d.workforceRisk.projectedHcShortages === 1 ? "" : "s"}`, detail: d.workforceRisk.shortages.slice(0, 2).map((x) => `${x.role} ${x.have}/${x.need}`).join(" · ") || "Roles below plan", go: goTo(`/p/${slug}/hiring`) });
  const leaveRed = d.leaveCapacity.days.filter((x) => !x.isPast && x.rag === "RED").length;
  if (leaveRed) attention.push({ key: "leave", rag: "AMBER", title: `${leaveRed} day${leaveRed === 1 ? "" : "s"} over leave cap`, detail: `Above ${d.leaveCapacity.capPercent}% or role minimum`, go: () => document.getElementById("dash-leave")?.scrollIntoView({ behavior: "smooth" }) });
  if (r.fleet.ready < r.fleet.required) attention.push({ key: "fleet", rag: "RED", title: `${r.fleet.required - r.fleet.ready} vehicle${r.fleet.required - r.fleet.ready === 1 ? "" : "s"} short`, detail: "Against today’s plan", go: goTo(`/p/${slug}/analytics?tab=fleet`) });
  const exceptions = d.rosterExceptions.reduce((n, x) => n + x.count, 0);
  if (exceptions) attention.push({ key: "exceptions", rag: d.rosterExceptions.some((x) => x.count && x.severity === "RED") ? "RED" : "AMBER", title: `${exceptions} roster exception${exceptions === 1 ? "" : "s"}`, detail: "Next 7 days", go: () => document.getElementById("dash-risks")?.scrollIntoView({ behavior: "smooth" }) });
  const openAlerts = d.recentAlerts.filter((a) => a.status === "open" && a.severity === "danger").length;
  if (openAlerts) attention.push({ key: "alerts", rag: "RED", title: `${openAlerts} open red alert${openAlerts === 1 ? "" : "s"}`, detail: "In Recent alerts", go: () => document.getElementById("dash-risks")?.scrollIntoView({ behavior: "smooth" }) });
  attention.sort((a, b) => (a.rag === b.rag ? 0 : a.rag === "RED" ? -1 : 1));

  return (
    <div className="calm-hints space-y-4">
      {/* Reviewing any day is one control: pick a date to recompute the whole
          board as of it, or Today to snap back to the live view. */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1.5 text-xs">
          <CalendarDays className="size-3.5 text-muted-foreground" />
          <span className="text-muted-foreground">Viewing</span>
          <input type="date" value={d.today} max={d.realToday}
            onChange={(ev) => ev.target.value && setViewDate(ev.target.value)}
            className="bg-transparent tabular-nums outline-none" />
        </label>
        <InfoHint title="Viewing">
          <p>The day the whole board is worked out for. Pick a past day to recompute every panel as of that date; future dates can&rsquo;t be picked.</p>
        </InfoHint>
        {fetching ? <Spinner label="Updating…" /> : null}
        {d.isHistorical ? (
          <>
            <Badge variant="outline" className="border-primary/40 text-primary">History</Badge>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setViewDate("")}>Back to today</Button>
          </>
        ) : null}
        <span className="text-[11px] text-muted-foreground">
          Updated {new Date(d.lastRefreshedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
        </span>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={refreshing}
          onClick={async () => { setRefreshing(true); try { await refresh(); } finally { setRefreshing(false); } }}>
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} /> Refresh
        </Button>
        {/* Jump bar — the board is long; get to a section in one click. */}
        <nav aria-label="Dashboard sections" className="ml-auto flex flex-wrap items-center gap-1">
          {SECTIONS.map((sct) => (
            <a key={sct.id} href={`#${sct.id}`}
              onClick={(ev) => { ev.preventDefault(); document.getElementById(sct.id)?.scrollIntoView({ behavior: "smooth" }); }}
              className="rounded-full border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-foreground">
              {sct.label}
            </a>
          ))}
        </nav>
      </div>

      {!r.hasPlan ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed px-4 py-3 text-sm">
          <CalendarPlus className="size-5 text-primary" />
          <div className="min-w-0 flex-1">
            <b>No planned operation {when}.</b>
            <span className="text-muted-foreground"> Readiness is measured team-shift by team-shift against the plan.{d.isHistorical ? " Nothing was generated for this day." : " Generate today's plan from the roster and every panel fills in."}</span>
          </div>
          {!d.isHistorical ? (
            <Button asChild size="sm" className="press-scale"><Link href={`/p/${slug}/planning`}>Plan the day <ArrowRight className="size-3.5" /></Link></Button>
          ) : null}
        </div>
      ) : (
        /* The day's verdict, up top where it is read first (was at the bottom). */
        <div className={cn("flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3",
          d.banner.tone === "ok" ? "border-[#0ca30c]/40 bg-[#0ca30c]/10" : d.banner.tone === "warn" ? "border-[#b07800]/40 bg-[#b07800]/10" : d.banner.tone === "danger" ? "border-[#d03b3b]/40 bg-[#d03b3b]/10" : "border-dashed")}>
          {d.banner.tone === "ok" ? <CheckCircle2 className="size-6 text-[#0ca30c]" /> : d.banner.tone === "none" ? <CalendarPlus className="size-6 text-muted-foreground" /> : <AlertTriangle className={cn("size-6", d.banner.tone === "warn" ? "text-[#b07800]" : "text-[#d03b3b]")} />}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-sm font-bold"><span>{d.banner.headline}</span><InfoHint title="Summary">
              <p>The one-line verdict for {when}: green when readiness is green and nothing blocks, amber when readiness is amber, red otherwise. “Watch:” lists what needs attention.</p>
            </InfoHint></div>
            <div className="text-xs text-muted-foreground">{d.banner.detail}</div>
          </div>
          <Button size="sm" className="press-scale" onClick={() => setDrawer({ title: "Action plan — everything blocking today and the next shift", blockers: [...allTodayBlockers, ...(d.nextShift?.blockers ?? [])], risks: d.nextShift?.risks })}>
            View Action Plan <ArrowRight className="size-3.5" />
          </Button>
        </div>
      )}

      {/* Needs attention — the to-do list for the day, worst first. */}
      <div className="rounded-xl border bg-card px-4 py-3 shadow-xs">
        <div className="mb-2 flex items-center gap-2">
          {attention.length ? <AlertTriangle className="size-4 text-[#d03b3b]" /> : <CheckCircle2 className="size-4 text-[#0ca30c]" />}
          <span className="text-sm font-bold">{attention.length ? "Needs attention" : "All clear"}</span>
          <span className="text-xs text-muted-foreground">
            {attention.length ? `${attention.length} item${attention.length === 1 ? "" : "s"} · click one to act on it` : `Nothing needs action ${when}.`}
          </span>
        </div>
        {attention.length ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {attention.map((a) => (
              <button key={a.key} type="button" onClick={a.go}
                className={cn("group flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                  a.rag === "RED" ? "border-[#d03b3b]/30 bg-[#d03b3b]/5 hover:bg-[#d03b3b]/10" : "border-[#fab219]/40 bg-[#fab219]/10 hover:bg-[#fab219]/20")}>
                <span className={cn("h-8 w-1 shrink-0 rounded-full", a.rag === "RED" ? "bg-[#d03b3b]" : "bg-[#fab219]")} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold">{a.title}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{a.detail}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <SectionHead id="dash-today" title="Today" hint="Headline numbers and how each shift is doing — click a card for detail" />
      {/* ---- command KPIs (KPI-001 … 007) ---- */}
      <BlurFade>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Kpi label="Operational Readiness" value={opsValue} rag={r.rag}
            delta={r.deltas.readinessPct ?? undefined} deltaSuffix="%" deltaLabel="from yesterday"
            info={<p>Share of team-shifts planned for {when} that can go out — every check passes (crew, attendance, training, compliance, car, safety). Green ≥ 95%, amber ≥ 90%.</p>}
            sub={r.hasPlan ? `${r.teamsReady} / ${r.teamsPlanned} teams deployable` : "No planned operation"}
            onClick={() => setDrawer({
              title: "What is blocking today's teams", blockers: allTodayBlockers,
              context: [
                { label: "Teams ready", value: `${r.teamsReady} / ${r.teamsPlanned}` },
                { label: "Crew present", value: `${r.crew.present} / ${r.crew.planned}` },
                { label: "Compliant (roster)", value: `${r.compliance.compliant} / ${r.compliance.required}` },
                { label: "Vehicles ready", value: `${r.fleet.ready} / ${r.fleet.required}` },
              ],
              extra: r.teamsPlanned ? undefined : {
                title: "Would block a shift if one were planned today",
                items: d.wouldBlock.map((w) => ({
                  id: w.employeeId, name: w.name, reason: w.reason,
                  href: `/p/${slug}/${w.kind === "training" ? "training" : "compliance"}?focus=${w.employeeId}`,
                })),
              },
              note: scopeNote,
              link: { href: `/p/${slug}/planning`, label: "Open the shift plan" },
            })} />
          <Kpi label="Attendance" value={`${r.attendance.present} / ${r.attendance.scheduled}`}
            info={<p>Present ÷ scheduled for {when}: scheduled = active roster minus approved leave and anyone marked Week off; present = marked present, late or half-day. Green ≥ 95%, amber ≥ 85%.</p>}
            rag={!r.attendance.recorded ? "NONE" : r.attendance.pct >= 95 ? "GREEN" : r.attendance.pct >= 85 ? "AMBER" : "RED"}
            sub={r.attendance.recorded ? `${r.attendance.pct}% present${r.hasPlan ? ` · crews ${r.crew.present}/${r.crew.planned}` : ""}` : "not recorded yet today"}
            delta={r.attendance.recorded ? r.attendance.deltaVsYesterday : undefined} deltaLabel="from yesterday"
            onClick={() => setDrawer({
              title: "Attendance today", blockers: allTodayBlockers.filter((b) => b.type === "attendance"),
              risks: (d.nextShift?.risks ?? []).filter((b) => b.type === "attendance"),
              context: [
                { label: "Present", value: `${r.attendance.present} / ${r.attendance.scheduled}` },
                { label: "Not marked present", value: String(Math.max(0, r.attendance.scheduled - r.attendance.present)) },
                { label: "Crew present", value: `${r.crew.present} / ${r.crew.planned}` },
                { label: "vs yesterday", value: `${r.attendance.deltaVsYesterday > 0 ? "+" : ""}${r.attendance.deltaVsYesterday}` },
              ],
              note: r.attendance.recorded
                ? `Someone is only a blocker if they are on a planned team-shift and recorded absent. People not on today's plan, and anyone still unmarked, are counted in the numbers above but cannot block a team. ${scopeNote}`
                : "Attendance has not been marked yet today, so nothing can be blocked by it.",
              link: { href: `/p/${slug}/attendance`, label: "Open attendance for today" },
            })} />
          <Kpi label="Compliance Ready" delta={r.deltas.compliancePct || undefined} deltaSuffix="%" deltaLabel="from last week" value={`${r.compliance.compliant} / ${r.compliance.required}`} rag={r.compliance.rag}
            info={<p>People valid on every mandatory compliance control for their role as of {when} ÷ people who need one (senior-approved records only). Green ≥ 95%, amber ≥ 90%.</p>}
            sub={`${r.compliance.pct}% fully compliant`}
            onClick={() => setDrawer({
              title: "Compliance on planned shifts",
              blockers: [...allTodayBlockers, ...(d.nextShift?.blockers ?? [])].filter((b) => b.type === "compliance"),
              context: [
                { label: "Compliant (roster)", value: `${r.compliance.compliant} / ${r.compliance.required}` },
                { label: "Expired or overdue", value: String(d.complianceStatus.reduce((n, c) => n + c.expired, 0)) },
                { label: "Expiring < 60 days", value: String(d.complianceStatus.reduce((n, c) => n + c.expiring, 0)) },
                { label: "Never recorded", value: String(d.complianceStatus.reduce((n, c) => n + c.missing, 0)) },
              ],
              extra: {
                title: r.teamsPlanned ? "Also not deployable (not on today's plan)" : "Would block a shift if one were planned today",
                items: d.wouldBlock.filter((w) => w.kind === "compliance").map((w) => ({
                  id: w.employeeId, name: w.name, reason: w.reason, href: `/p/${slug}/compliance?focus=${w.employeeId}`,
                })),
              },
              note: scopeNote,
              link: { href: `/p/${slug}/compliance`, label: "Open the compliance matrix" },
            })} />
          <Kpi label="Fleet Ready"
            value={r.fleet.ready < r.fleet.required ? `${r.fleet.ready} / ${r.fleet.required}` : String(r.fleet.ready)}
            rag={r.fleet.rag}
            info={<p>Vehicles operational with no safety hold, against one per planned team-shift{r.hasPlan ? ` (${r.fleet.required} ${when})` : ""}. A shortfall turns red and blocks the teams without a car.</p>}
            sub={!d.fleet.requiredFromPlan
              ? `ready to deploy · target ${r.fleet.required} (no plan today)`
              : r.fleet.ready < r.fleet.required
                ? `${r.fleet.required - r.fleet.ready} short of the ${r.fleet.required} the plan needs`
                : `ready to deploy · plan needs ${r.fleet.required}${r.fleet.ready > r.fleet.required ? ` (${r.fleet.ready - r.fleet.required} spare)` : ""}`}
            onClick={() => setDrawer({
              title: "Fleet readiness",
              blockers: [...allTodayBlockers, ...(d.nextShift?.blockers ?? [])].filter((b) => /vehicle|safety/.test(b.type)),
              context: [
                { label: "Ready to deploy", value: String(d.fleet.operational) },
                { label: d.fleet.requiredFromPlan ? "Plan needs" : "Vehicle target", value: String(d.fleet.required) },
                { label: "Maintenance / inspection", value: String(d.fleet.maintenance + d.fleet.inspection) },
                { label: "Broken down / on hold", value: String(d.fleet.brokenDown + d.fleet.onHold) },
              ],
              note: `Ready means operational with no safety hold. Spare vehicles above what the plan needs are fine — only a shortfall blocks a team. ${scopeNote}`,
              link: { href: `/p/${slug}/analytics?tab=fleet`, label: "Open the fleet" },
            })} />
          <Kpi label="Critical Blockers" delta={r.deltas.blockers ?? undefined} deltaLabel="from yesterday" value={String(r.criticalBlockers)} rag={r.criticalBlockers ? "RED" : r.hasPlan ? "GREEN" : "NONE"}
            info={<p>Red hard stops on team-shifts of shifts not yet ended today, plus the next shift — the same problem on the same person or vehicle counted once.</p>}
            sub={r.criticalBlockers ? "Requires action" : r.hasPlan ? "Nothing blocking" : "No planned operation"}
            onClick={() => setDrawer({
              title: "Critical blockers — current and next shift",
              blockers: [...allTodayBlockers, ...(d.nextShift?.blockers ?? [])], risks: d.nextShift?.risks,
              context: [
                { label: "Teams affected", value: `${r.teamsPlanned - r.teamsReady} / ${r.teamsPlanned}` },
                { label: "Owners involved", value: String(new Set([...allTodayBlockers, ...(d.nextShift?.blockers ?? [])].map((b) => b.owner)).size) },
              ],
              note: scopeNote,
              link: { href: `/p/${slug}/planning`, label: "Open the shift plan" },
            })} />
          <Kpi label="7-Day Delivery Confidence" value={r.confidence.pct === null ? "—" : `${r.confidence.pct}%`} rag={r.confidence.rag}
            info={<p>The same readiness test over every team-shift planned from {when} through the next six days, each judged on its own date. Green ≥ 95%, amber ≥ 90%.</p>}
            sub={r.confidence.planned ? `${r.confidence.ready} / ${r.confidence.planned} expected ready team-shifts` : "Nothing planned in the next 7 days"} />
        </div>
      </BlurFade>

      {/* ---- shift status / next shift / blockers ---- */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,0.95fr)_minmax(0,0.6fr)]">
        <BlurFade delay={0.03}>
          <Panel info={<p>One row per shift for {when}: people expected vs present and not present, deployable teams and ready cars. Click a shift for everyone on it, their times and why anyone is not working. Reserve = rostered on the shift but on no planned team.</p>} title="Shift Status – Today" icon={Activity}
            action={<span className="text-[10px] text-muted-foreground">Click a shift for details</span>}>
            <Tbl head={["Shift", "Planned HC", "Present", "Not Present", "Teams", "Cars", "Started", "Status"]}
              hints={[
                <p key="s">The shift template (start–end time) set in project settings.</p>,
                <p key="h">Active people whose roster shift is this one, minus anyone on approved leave or marked Week off that day — “off” underneath counts those.</p>,
                <p key="p">Of those, how many are marked present, late or half-day on the Attendance page.</p>,
                <p key="np">Planned HC minus Present, split into marked <b>absent</b> and <b>not marked</b> yet. Red once the shift has started. Click the row for names and reasons.</p>,
                <p key="r">Team-shifts on this shift passing every readiness check / team-shifts planned. — means nothing is planned.</p>,
                <p key="c">Planned team-shifts whose assigned vehicle is operational with no safety hold / team-shifts planned — one car per team. Red when short.</p>,
                <p key="t">“Yes” once project local time passes the shift start, “Ended” after its end, — before it starts.</p>,
                <p key="st">Share of this shift&rsquo;s teams ready: On track ≥ 95%, Monitor ≥ 90%, At risk below. Reserve row: “Can cover” when present reserves ≥ teams not ready.</p>,
              ]}
              onRow={(i) => d.shiftStatus[i]
                ? setShiftOpen(i)
                : setDrawer({
                    title: "Reserve — today",
                    blockers: [],
                    context: d.shiftStatus.map((s) => ({ label: s.shift, value: `${s.reserve.present} / ${s.reserve.total} present` })),
                    note: "Reserves are people rostered on the shift but not on any planned team. When a crew member is absent, swap a present reserve into the team on the Auto-Assign Shift Plan — attendance falls, readiness does not.",
                    link: { href: `/p/${slug}/planning`, label: "Open the shift plan" },
                  })}
              rows={[
                ...d.shiftStatus.map((s) => [
                  <span key="sh" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">{s.shift}<ChevronRight className="size-3 opacity-60" /></span>,
                  <span key="hc" className="inline-flex flex-col items-end leading-tight">
                    {s.plannedHc}
                    {s.breakdown.weekOff + s.breakdown.leave ? <span className="text-[9px] font-normal text-muted-foreground" title={`${s.breakdown.weekOff} week off · ${s.breakdown.leave} on leave`}>+{s.breakdown.weekOff + s.breakdown.leave} off</span> : null}
                  </span>,
                  s.present,
                  <span key="np" className="inline-flex flex-col items-end leading-tight">
                    <span className={cn(s.plannedHc - s.present > 0 && (s.started ? "font-semibold text-[#d03b3b]" : "text-muted-foreground"))}>{s.plannedHc - s.present}</span>
                    {s.plannedHc - s.present > 0 ? (
                      <span className="whitespace-nowrap text-[9px] font-normal text-muted-foreground">
                        {s.breakdown.absent ? <span className="text-[#d03b3b]">{s.breakdown.absent} absent</span> : null}
                        {s.breakdown.absent && s.breakdown.unmarked ? " · " : null}
                        {s.breakdown.unmarked ? `${s.breakdown.unmarked} not marked` : null}
                      </span>
                    ) : null}
                  </span>,
                  s.teamsPlanned ? <span key="t" className={cn("font-semibold", s.teamsReady < s.teamsPlanned ? "text-[#d03b3b]" : "text-[#0ca30c]")}>{s.teamsReady} / {s.teamsPlanned}</span> : "—",
                  s.teamsPlanned ? <span key="c" className={cn(s.carsReady < s.carsRequired && "text-[#d03b3b]")}>{s.carsReady} / {s.carsRequired}</span> : "—",
                  s.ended ? "Ended" : s.started ? "Yes" : "—",
                  <span key="s" className="inline-flex items-center gap-1.5 whitespace-nowrap"><Dot rag={s.rag} />{ragLabel(s.rag)}</span>,
                ]),
                ...(d.readiness.hasPlan ? [(() => {
                  const total = d.shiftStatus.reduce((n, s) => n + s.reserve.total, 0);
                  const present = d.shiftStatus.reduce((n, s) => n + s.reserve.present, 0);
                  const atRisk = d.shiftStatus.reduce((n, s) => n + (s.teamsPlanned - s.teamsReady), 0);
                  const rag: RAG = !total ? "AMBER" : present >= atRisk ? "GREEN" : "AMBER";
                  return [
                    <span key="r" className="inline-flex items-center gap-1 text-muted-foreground">Reserve<InfoHint title="Reserve">
                      <p>People rostered on a shift today (not on leave) but on no planned team, summed across shifts. Present = reserves marked present, late or half-day.</p>
                    </InfoHint></span>, total, present, total - present, "—", "—", "—",
                    <span key="s" className="inline-flex items-center gap-1.5 whitespace-nowrap"><Dot rag={rag} />{total ? (present >= atRisk ? "Can cover" : "Monitoring") : "None"}</span>,
                  ];
                })()] : []),
              ]} />
            {!d.shiftStatus.length ? (
              <div className="flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-[11px] text-muted-foreground">
                <Info className="mt-0.5 size-3.5 shrink-0" />
                <span>No shift templates on this project yet. <Link href={`/p/${slug}/settings`} className="font-semibold text-primary hover:underline">Add shifts →</Link></span>
              </div>
            ) : null}
          </Panel>
        </BlurFade>
        <BlurFade delay={0.05} className="h-full">
          <Panel title={d.nextShift ? `Next Shift Readiness – ${d.nextShift.shift}` : "Next Shift Readiness"} icon={Clock3}
            info={<p>The next shift to start. Each row compares what its planned teams need with what is ready now (“from roster” if not planned yet); any gap is red.</p>}
            action={d.nextShift ? <span className="text-[10px] text-muted-foreground">{fmtDate(d.nextShift.date)}{d.nextShift.source === "plan" ? ` · ${d.nextShift.ready}/${d.nextShift.planned} teams` : " · from roster"}</span> : undefined}>
            {d.nextShift ? (
              <Tbl head={["Requirement", "Needed", "Ready", "Gap"]}
                hints={[
                  <p key="q">One row per crew role each team needs, then Vehicles, Compliance-qualified and (once stages exist) Training-qualified.</p>,
                  <p key="n">Planned teams × people of that role per team; for Vehicles, Compliance and Training, the number of planned teams. From roster, the shift&rsquo;s vehicle target replaces planned teams.</p>,
                  <p key="r">Assigned people in that role not blocked (leave, absence, wrong role, double-booking); for Vehicles, operational cars; for Compliance / Training, teams whose whole crew passes.</p>,
                  <p key="g">Needed minus ready. Anything above 0 is red.</p>,
                ]}
                onRow={(i) => setDrawer({
                  title: `${d.nextShift!.shift} — ${d.nextShift!.requirements[i]!.name}`,
                  blockers: d.nextShift!.blockers, risks: d.nextShift!.risks,
                  context: [
                    { label: "Needed", value: String(d.nextShift!.requirements[i]!.needed) },
                    { label: "Ready", value: String(d.nextShift!.requirements[i]!.ready) },
                    { label: "Gap", value: String(d.nextShift!.requirements[i]!.gap) },
                    { label: "Detail", value: d.nextShift!.requirements[i]!.drilldown },
                  ],
                })}
                rows={d.nextShift.requirements.map((q) => [
                  q.name, q.needed, q.ready,
                  q.gap ? <span key="g" className="inline-flex size-5 items-center justify-center rounded-full bg-[#d03b3b]/15 font-bold text-[#d03b3b]">{q.gap}</span> : <span key="g" className="text-[#0ca30c]">0</span>,
                ])} />
            ) : <Empty text="Add shift templates to plan the next shift." />}
          </Panel>
        </BlurFade>
        <BlurFade delay={0.07} className="h-full">
          <Panel info={<p>People, vehicles and teams that will stop the next shift if nothing changes — the first five, up to three reasons each. Fills in once the next shift is planned.</p>} title="Next Shift Blockers" icon={AlertTriangle}
            action={d.nextShift?.blockers.length ? <Button variant="ghost" size="sm" className="h-6 text-[10px]" onClick={() => setDrawer({ title: `${d.nextShift!.shift} blockers`, blockers: d.nextShift!.blockers, risks: d.nextShift!.risks })}>View all</Button> : undefined}>
            {d.nextShift?.blockers.length ? (
              <div className="space-y-2.5">
                {[...new Map(d.nextShift.blockers.map((b) => [b.entityId, b])).values()].slice(0, 5).map((b) => {
                  const mine = d.nextShift!.blockers.filter((x) => x.entityId === b.entityId);
                  return (
                    <button key={b.entityId} type="button" className="flex w-full items-start gap-2 text-left hover:bg-accent/40 rounded-md"
                      onClick={() => setDrawer({ title: b.entityName, blockers: mine })}>
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#d03b3b]/10 text-[10px] font-bold text-[#d03b3b]">
                        {b.entityName.split(" ").slice(0, 2).map((w) => w[0]).join("")}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">{b.entityName}</div>
                        {mine.slice(0, 3).map((x) => <div key={x.reason} className="text-[10px] leading-snug text-[#d03b3b]">• {x.reason}</div>)}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : d.nextShift?.source === "roster" ? (
              <Empty text="Nothing is planned for the next shift yet, so nothing can be blocked. Plan it to see real blockers." href={`/p/${slug}/planning`} cta="Plan" />
            ) : (
              <div className="flex items-center gap-2 text-xs text-[#0ca30c]"><CheckCircle2 className="size-4" /> Nobody is blocked for the next shift.</div>
            )}
          </Panel>
        </BlurFade>
      </div>

      <SectionHead id="dash-people" title="People & leave" hint="Who can be deployed, compliance and upcoming leave" />
      {/* ---- funnel / compliance ---- */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)]">
        <BlurFade delay={0.08} className="h-full">
          <Panel info={<p>Headcount from roster to deployable {when}: each bar is the part of the one before that also passes the next test. The % is its share of Active HC; the figure under it is how many dropped out at that step.</p>} title="Staffing Funnel" icon={Users}>
            {/* One hue: these are stages of one population, not separate categories. */}
            <div className="flex flex-1 flex-col justify-end pt-1">
              <div className="flex h-40 items-end gap-[2px] border-b border-border">
                {([
                  ["Active HC", d.funnel.activeHc, "Everyone on the roster with status active."],
                  ["Available", d.funnel.available, "Active people not on approved leave that day."],
                  ["Trained", d.funnel.trained, d.funnel.trainingTracked ? "Available people who have passed every training stage that applies to their role (due soon still counts as passed)." : "Available people. No training stages exist yet, so everyone counts as trained."],
                  ["Compliant", d.funnel.compliant, "Trained people who are also valid on every mandatory compliance control for their role that day (senior-approved records only)."],
                  ["Deployable", d.funnel.deployable, "Compliant people with no active deployment block on their profile in Team & Roster."],
                ] as [string, number, string][]).map(([label, v, how], i, all) => {
                  const pct = d.funnel.activeHc ? (v / d.funnel.activeHc) * 100 : 0;
                  const h = Math.max(4, Math.round(pct * 1.2)); // 120px = 100%
                  const lost = i ? all[i - 1]![1] - v : 0;
                  return (
                    <div key={label} className="group flex h-full flex-1 flex-col items-center justify-end gap-1 px-1"
                      title={`${label}: ${v} (${Math.round(pct)}% of Active HC)${lost ? ` · −${lost} from ${all[i - 1]![0]}` : ""}`}>
                      <div className="inline-flex items-center gap-0.5 text-sm font-bold tabular-nums">{v}<InfoHint title={label}><p>{how}</p></InfoHint></div>
                      <div className="w-full max-w-20 rounded-t-[4px] bg-[#2a78d6] transition-opacity group-hover:opacity-85" style={{ height: h }} />
                    </div>
                  );
                })}
              </div>
              <div className="flex gap-[2px] pt-1.5">
                {([
                  ["Active HC", d.funnel.activeHc], ["Available", d.funnel.available], ["Trained", d.funnel.trained],
                  ["Compliant", d.funnel.compliant], ["Deployable", d.funnel.deployable],
                ] as [string, number][]).map(([label, v], i, all) => {
                  const lost = i ? all[i - 1]![1] - v : 0;
                  return (
                    <div key={label} className="flex-1 px-1 text-center leading-tight">
                      <div className="text-[11px] font-medium">{label}</div>
                      <div className="text-[10px] tabular-nums text-muted-foreground">
                        {d.funnel.activeHc ? Math.round((v / d.funnel.activeHc) * 100) : 0}%{lost > 0 ? <span> · −{lost}</span> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            {!d.funnel.trainingTracked ? <p className="pt-1 text-[10px] text-muted-foreground">Trained = everyone until training controls exist.</p> : null}
          </Panel>
        </BlurFade>
        <BlurFade delay={0.12} className="h-full">
          <Panel info={<p>One bar per compliance control (ad-hoc checks left out) across the active roster as of {when}, senior-approved records only. Right figure = valid / people counted.</p>} title="Compliance Status" icon={ShieldCheck}>
            <div className="flex flex-1 flex-col justify-between gap-3 pt-1">
              <div className="space-y-3">
                {d.complianceStatus.filter((c) => !c.adHoc).map((c) => {
                  const t = c.total || 1;
                  const segs = [
                    { n: c.valid, color: GOOD, label: "valid" },
                    { n: c.expiring, color: WARN, label: c.expiryBased ? "expiring" : "due soon" },
                    { n: c.expired, color: BAD, label: c.expiryBased ? "expired" : "overdue" },
                    { n: c.missing, color: MISSING_FILL, label: "not on file" },
                  ].filter((s) => s.n > 0);
                  return (
                    <div key={c.id}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex min-w-0 items-center gap-1 font-medium">{c.name}<InfoHint title={c.name}>
                          <p>{c.valid} valid · {c.expiring} {c.expiryBased ? "expiring" : "due soon"} · {c.expired} {c.expiryBased ? "expired" : "overdue"} · {c.missing} never recorded — of {c.total}. {c.expiryBased ? "Judged on each document’s expiry date." : "Judged on the last approved check and the control’s schedule."}</p>
                        </InfoHint></span>
                        <span className="shrink-0 tabular-nums text-muted-foreground"><b className="font-semibold text-foreground">{c.valid}</b>/{c.total} · {Math.round((c.valid / t) * 100)}%</span>
                      </div>
                      {/* 2px surface gap between segments; the grey tail is people with nothing on file. */}
                      <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full"
                        title={segs.map((s) => `${s.label} ${s.n}`).join(" · ")}>
                        {segs.map((s) => <div key={s.label} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(s.n / t) * 100}%`, background: s.color }} />)}
                        {!segs.length ? <div className="h-full w-full rounded-full bg-muted" /> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-[10px] text-muted-foreground">
                <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm" style={{ background: GOOD }} />Valid<InfoHint title="Valid"><p>The latest senior-approved record passes and is not yet inside the control&rsquo;s warning window.</p></InfoHint></span>
                <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm" style={{ background: WARN }} />Expiring / due soon<InfoHint title="Expiring / due soon"><p>Expiry-dated controls (e.g. driving licence) expiring inside the warning window — 60 days by default — or recurring checks due inside theirs (3 days by default). Still compliant until the date passes.</p></InfoHint></span>
                <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm" style={{ background: BAD }} />Expired / overdue<InfoHint title="Expired / overdue"><p>The expiry or due date has passed, or the latest approved result was a fail. Not compliant — blocks any team-shift they are on.</p></InfoHint></span>
                <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm" style={{ background: MISSING_FILL }} />Not on file<InfoHint title="Not on file"><p>No senior-approved record for this control yet. Not compliant until one is recorded.</p></InfoHint></span>
              </div>
            </div>
          </Panel>
        </BlurFade>
      </div>

      {/* ---- leave capacity (full width: shift grid + whole-roster chart) ---- */}
      <BlurFade delay={0.1}>
        <div id="dash-leave" className="scroll-mt-20" />
        <Panel info={<p>Approved leave per day for one week. Left: each shift&rsquo;s share of its own active people. Right: the whole active roster across every shift. Red over {d.leaveCapacity.capPercent}% (or a role minimum breached); amber from {Math.round(d.leaveCapacity.capPercent * 0.75)}%. Click any day for who is off.</p>} title="Leave Capacity (Next 7 Days)" icon={CalendarDays}
          action={<span className="inline-flex items-center gap-1">
            {fetching ? <Spinner className="mr-1" /> : null}
            <span className="rounded border border-[#d03b3b]/50 bg-[#d03b3b]/5 px-1.5 py-0.5 text-[10px] font-semibold text-[#d03b3b]">{d.leaveCapacity.capPercent}% threshold</span>
            <InfoHint title={`${d.leaveCapacity.capPercent}% threshold`}>
              <p>No more than {d.leaveCapacity.capPercent}% of the active roster — about {d.leaveCapacity.cap} of {d.funnel.activeHc} people — should be on leave on any one day. A warning, not a block.</p>
            </InfoHint>
          </span>}>
          {(() => {
            const cap = d.leaveCapacity.capPercent;
            const all = d.leaveCapacity.days;
            const last7 = { from: addDays(d.today, -6), to: d.today };
            const isLast7 = leaveFrom === last7.from && leaveTo === last7.to;
            const custom = !!d.leaveCapacity.custom && !isLast7;
            // Default window is this Monday → next Sunday (14 days); show one week of it at a time.
            const week = d.leaveCapacity.custom ? 0 : Math.min(leaveWeek, Math.max(0, Math.ceil(all.length / 7) - 1));
            const days = d.leaveCapacity.custom ? all : all.slice(week * 7, week * 7 + 7);
            const short = (s: string) => fmtDate(s).replace(/ \d{4}$/, "");
            const weekday = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
            const level = (p: number): RAG => (p > cap ? "RED" : p >= cap * 0.75 ? "AMBER" : "GREEN");
            const chip = (active: boolean) => cn("press-scale rounded-full border px-2.5 py-0.5 text-[10px] font-semibold", active ? "border-primary bg-primary/10 text-foreground" : "bg-card text-muted-foreground hover:bg-accent");
            // A year typed digit-by-digit passes through 0002, 0020... — skip those.
            const pick = (from: string, to: string) => { if (from.slice(0, 4) >= "2000" && to.slice(0, 4) >= "2000") setLeaveRange(from, to); };
            // Moving one end past the other shifts the other end, keeping a week, rather than swapping.
            const curFrom = all[0]?.date ?? d.today, curTo = all[all.length - 1]?.date ?? d.today;
            const pickFrom = (v: string) => pick(v, v > curTo ? addDays(v, 6) : curTo);
            const pickTo = (v: string) => pick(v < curFrom ? addDays(v, -6) : curFrom, v);
            const shiftRows = [...new Map(days.flatMap((x) => x.byShiftPct).map((b) => [b.shift, b.hc])).entries()];
            const peak = days.length ? Math.max(...days.map((x) => x.pct)) : 0;
            const top = Math.max(cap + 10, Math.ceil((peak + 5) / 5) * 5);
            const H = 150;
            const capY = `${100 - (cap / top) * 100}%`;
            const totalOff = days.reduce((n, x) => n + x.onLeave, 0);
            return (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-1.5">
                  <button type="button" className={chip(!d.leaveCapacity.custom && !pickingLeave && week === 0)} onClick={() => { setPickingLeave(false); setLeaveWeek(0); setLeaveRange(null, null); }}>This week</button>
                  <button type="button" className={chip(!d.leaveCapacity.custom && !pickingLeave && week === 1)} onClick={() => { setPickingLeave(false); setLeaveWeek(1); setLeaveRange(null, null); }}>Next week</button>
                  <button type="button" className={chip(isLast7)} onClick={() => { setPickingLeave(false); setLeaveRange(last7.from, last7.to); }}>Last 7 days</button>
                  <button type="button" className={chip(custom || pickingLeave)} onClick={() => setPickingLeave(true)}>Pick dates</button>
                  <InfoHint title="This week · Next week · Last 7 days · Pick dates">
                    <p><b>This week</b> and <b>Next week</b> run Monday to Sunday. <b>Last 7 days</b> ends today; <b>Pick dates</b> takes up to 31 days. Only this panel changes.</p>
                  </InfoHint>
                  {custom || pickingLeave ? (
                    <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                      <input type="date" aria-label="From" defaultValue={all[0]?.date} key={`f${all[0]?.date}`}
                        className="h-6 rounded border bg-card px-1 text-[10px] tabular-nums text-foreground"
                        onChange={(ev) => ev.target.value && pickFrom(ev.target.value)} />
                      to
                      <input type="date" aria-label="To" defaultValue={all[all.length - 1]?.date} key={`t${all[all.length - 1]?.date}`}
                        className="h-6 rounded border bg-card px-1 text-[10px] tabular-nums text-foreground"
                        onChange={(ev) => ev.target.value && pickTo(ev.target.value)} />
                    </span>
                  ) : null}
                  {days.length ? (
                    <span className="ml-auto text-[10px] text-muted-foreground">{short(days[0]!.date)} – {short(days[days.length - 1]!.date)}</span>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                  {/* ---- left: by shift, per day ---- */}
                  <div className="min-w-0">
                    <div className="mb-1.5 flex items-baseline justify-between">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold">By shift<InfoHint title="By shift">
                        <p>Each cell: share of that shift&rsquo;s active people on approved leave that day, with the count (off / people on the shift). Amber from {Math.round(cap * 0.75)}%, red over {cap}%.</p>
                      </InfoHint></span>
                      <span className="text-[10px] text-muted-foreground">% on leave · off / headcount</span>
                    </div>
                    {shiftRows.length ? (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[520px] border-separate border-spacing-1 text-center">
                          <thead>
                            <tr>
                              <th className="w-24 text-left text-[10px] font-semibold text-muted-foreground">Shift</th>
                              {days.map((x) => (
                                <th key={x.date} className={cn("rounded-md px-0.5 py-1 text-[10px] font-semibold leading-tight", x.isToday ? "bg-primary/10 text-foreground" : "text-muted-foreground")}>
                                  <button type="button" className="press-scale hover:text-primary" onClick={() => setLeaveDay(x.date)}>
                                    {weekday(x.date)}<br /><span className="font-normal tabular-nums">{short(x.date)}</span>
                                  </button>
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {shiftRows.map(([shift, hc]) => (
                              <tr key={shift}>
                                <td className="text-left">
                                  <div className="text-[11px] font-semibold tabular-nums">{shift}</div>
                                  <div className="text-[9px] text-muted-foreground">{hc} people</div>
                                </td>
                                {days.map((x) => {
                                  const b = x.byShiftPct.find((s) => s.shift === shift);
                                  const off = b?.off ?? 0, p = b?.pct ?? 0;
                                  const rag = level(p);
                                  return (
                                    <td key={x.date} className="p-0">
                                      <button type="button" onClick={() => setLeaveDay(x.date)}
                                        title={`${shift} · ${fmtDate(x.date)}: ${off} of ${b?.hc ?? hc} on leave (${p}%)`}
                                        className={cn("press-scale flex h-11 w-full flex-col items-center justify-center rounded-md border tabular-nums transition-colors",
                                          !off ? "border-dashed bg-muted/20 text-muted-foreground/60"
                                            : rag === "RED" ? "border-[#d03b3b]/40 bg-[#d03b3b]/12 text-[#d03b3b]"
                                            : rag === "AMBER" ? "border-[#fab219]/50 bg-[#fab219]/15 text-[#9a6a00] dark:text-[#fab219]"
                                            : "border-[#0ca30c]/30 bg-[#0ca30c]/10 text-[#0a7d0a] dark:text-[#4cd04c]",
                                          x.isPast && !d.leaveCapacity.custom && "opacity-50")}>
                                        <span className="text-[12px] font-bold leading-none">{off ? `${p}%` : "0%"}</span>
                                        <span className="mt-0.5 text-[9px] leading-none opacity-80">{off}/{b?.hc ?? hc}</span>
                                      </button>
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : <p className="py-6 text-center text-[11px] text-muted-foreground">No shift templates yet — add shifts in project settings to split leave by shift.</p>}
                  </div>

                  {/* ---- right: whole roster, all shifts ---- */}
                  <div className="min-w-0 lg:border-l lg:pl-5">
                    <div className="mb-1.5 flex items-baseline justify-between">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold">All drivers · all shifts<InfoHint title="All drivers · all shifts">
                        <p>Everyone on the active roster ({d.funnel.activeHc} people), every shift together: the share on approved leave each day and how many. The dashed line is the {cap}% threshold.</p>
                      </InfoHint></span>
                      <span className={cn("text-[10px]", peak > cap ? "font-semibold text-[#d03b3b]" : "text-muted-foreground")}>
                        peak {peak}%{peak > cap ? " — over threshold" : ""} · {totalOff} person-days
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      <div className="relative w-8 shrink-0 text-right text-[9px] tabular-nums text-muted-foreground" style={{ height: H }}>
                        <span className="absolute right-0 top-0 -translate-y-1/2">{top}%</span>
                        <span className="absolute right-0 -translate-y-1/2 font-semibold text-[#d03b3b]" style={{ top: capY }}>{cap}%</span>
                        <span className="absolute bottom-0 right-0 translate-y-1/2">0%</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="relative border-b border-l" style={{ height: H }}>
                          <div className="absolute inset-x-0 z-10 border-t-2 border-dashed border-[#d03b3b]/70" style={{ top: capY }} aria-hidden />
                          <div className="absolute inset-0 flex items-end justify-around gap-1.5 px-1.5">
                            {days.map((x) => {
                              const rag = x.roleMinimumBreached ? "RED" : level(x.pct);
                              return (
                                <button key={x.date} type="button" onClick={() => setLeaveDay(x.date)}
                                  title={[`${fmtDate(x.date)} — ${x.onLeave} of ${d.funnel.activeHc} on leave (${x.pct}%)`, ...x.byShiftPct.map((b) => `${b.shift}: ${b.off}/${b.hc} off`), ...x.breaches].join("\n")}
                                  className={cn("group relative flex h-full max-w-[44px] flex-1 flex-col items-center justify-end rounded-t hover:bg-accent/60",
                                    x.isToday && "bg-primary/10", x.isPast && !d.leaveCapacity.custom && "opacity-50")}>
                                  <span className={cn("mb-0.5 text-[10px] font-bold leading-none tabular-nums", rag === "RED" ? "text-[#d03b3b]" : "text-foreground")}>{x.pct}%</span>
                                  <span className="mb-1 text-[9px] leading-none tabular-nums text-muted-foreground">{x.onLeave}</span>
                                  <div className="w-full rounded-t-[3px] transition-[height]"
                                    style={{ height: `${x.pct ? Math.max(2, (x.pct / top) * 100) : 0}%`, background: ragColor(rag) }} />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <div className="flex justify-around gap-1.5 px-1.5 pt-1">
                          {days.map((x) => (
                            <button key={x.date} type="button" onClick={() => setLeaveDay(x.date)}
                              className={cn("press-scale max-w-[44px] flex-1 text-center text-[9px] leading-tight tabular-nums hover:text-primary", x.isToday ? "font-bold text-foreground" : "text-muted-foreground")}>
                              {weekday(x.date)}<br />{short(x.date)}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm" style={{ background: GOOD }} />Under {Math.round(cap * 0.75)}%</span>
                      <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm" style={{ background: WARN }} />{Math.round(cap * 0.75)}–{cap}%</span>
                      <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm" style={{ background: BAD }} />Over {cap}% or role minimum</span>
                      <span className="inline-flex items-center gap-1"><span className="inline-block w-3 border-t-2 border-dashed border-[#d03b3b]/70" />Threshold</span>
                    </div>
                  </div>
                </div>

                {days.some((x) => x.roleMinimumBreached) ? (
                  <p className="pt-2 text-[10px] text-[#d03b3b]">Role minimum breached: {days.find((x) => x.roleMinimumBreached)!.breaches[0]} <InfoHint title="Role minimum" className="inline-flex align-middle">
                    <p>Teams planned (or the shift&rsquo;s vehicle target) × people needed per role, against that role&rsquo;s people on the shift not on leave. Short turns the day red.</p>
                  </InfoHint></p>
                ) : null}
              </>
            );
          })()}
        </Panel>
      </BlurFade>
      <SectionHead id="dash-fleet" title="Fleet, training & safety" />
      {/* ---- training / fleet / safety ---- */}
      {/* Panels in a row share one height; an empty one centres its message in that space. */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)]">
        <BlurFade delay={0.13} className="h-full">
          <Panel info={<p>By cohort, people who have passed each training stage and how many are production-ready (every stage for their role passed). Roles with no stage count as ready.</p>} title="Training Readiness" icon={GraduationCap}>
            {d.trainingReadiness.controls.length ? (
              <Tbl
                head={["Cohort", "HC", ...d.trainingReadiness.controls.map((c) => c.name.replace(/\s*\(LM\)\s*/, " (LM)")), "Production Ready"]}
                hints={[
                  <p key="c">The intake group on each person&rsquo;s profile (“Unassigned” if none).</p>,
                  <p key="h">Active people in this cohort.</p>,
                  ...d.trainingReadiness.controls.map((c) => <p key={c.id}>People in this cohort with a passed {c.name} on file (senior-approved; due soon counts as passed), as of {when}.</p>),
                  <p key="pr">People who passed every training stage for their role, and that as a % of the cohort. Green ≥ 90%, amber ≥ 60%.</p>,
                ]}
                rows={d.trainingReadiness.byCohort.map((c) => [
                  c.cohort, c.hc, ...c.perControl.map((p) => p.done),
                  <span key="r" className={cn("font-semibold", c.rag === "GREEN" ? "text-[#0a7a0a]" : c.rag === "AMBER" ? "text-[#8a5e00]" : "text-[#b02b2b]")}>{c.productionReady} ({c.readyPct}%)</span>,
                ])} />
            ) : (
              <Empty text="No training controls yet. Create controls with “Counts towards: Training readiness” (e.g. Induction, Vehicle training, Assessment)." href={`/p/${slug}/training`} cta="Open Training" />
            )}
          </Panel>
        </BlurFade>
        <BlurFade delay={0.15} className="h-full">
          <Panel info={<p>Every non-retired vehicle by status, as set on the Fleet page. The header is ready vehicles / {d.fleet.requiredFromPlan ? "one per team-shift planned" : "the vehicle target"} {when}.</p>} title="Fleet Availability" icon={Car}
            action={<span className="inline-flex items-center gap-1 text-[10px]"><Dot rag={d.fleet.rag} />{d.fleet.operational}/{d.fleet.required} {d.fleet.requiredFromPlan ? "required" : "target"}</span>}>
            {d.fleet.total ? (
              <div className="flex flex-1 flex-col gap-3 pt-1">
              <div className="flex items-center gap-4">
                <div className="shrink-0"><Donut size={112}
                  slices={[
                    { key: "op", label: "Operational", value: d.fleet.operational, className: "stroke-[#0ca30c]" },
                    { key: "mt", label: "In Maintenance", value: d.fleet.maintenance, className: "stroke-[#fab219]" },
                    { key: "bd", label: "Out of Service", value: d.fleet.brokenDown, className: "stroke-[#d03b3b]" },
                    { key: "in", label: "In Inspection", value: d.fleet.inspection, className: "stroke-[#2a78d6]" },
                    { key: "sh", label: "Accident / Safety hold", value: d.fleet.onHold, className: "stroke-[#ec835a]" },
                  ]}
                  total={d.fleet.total} centerValue={String(d.fleet.total)} centerLabel="Total Vehicles" /></div>
                <ul className="min-w-0 flex-1 divide-y divide-border/60 text-[11px]">
                  {([
                    ["Operational", d.fleet.operational, GOOD, "Status operational and no safety hold — ready to deploy."],
                    ["In Maintenance", d.fleet.maintenance, WARN, "Status set to maintenance on the Fleet page."],
                    ["Out of Service", d.fleet.brokenDown, BAD, "Status set to broken down on the Fleet page."],
                    ["In Inspection", d.fleet.inspection, "#2a78d6", "Status set to inspection on the Fleet page."],
                    ["Accident / Safety hold", d.fleet.onHold, SERIOUS, "A safety hold is on the vehicle (e.g. after an accident), keeping it off the road. Can overlap with maintenance or inspection."],
                  ] as [string, number, string, string][]).map(([l, v, c, how]) => (
                    <li key={l} className="flex items-center gap-1.5 py-1">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: c }} />
                      <span className={cn("min-w-0 flex-1 truncate", !v && "text-muted-foreground")}>{l}</span>
                      <InfoHint title={l}><p>{how}</p></InfoHint>
                      <b className={cn("w-7 shrink-0 text-right tabular-nums", !v && "font-medium text-muted-foreground")}>{v}</b>
                    </li>
                  ))}
                </ul>
              </div>
                <div className="grid grid-cols-2 gap-2">
                  <StatTile label="Availability" value={`${d.fleet.availabilityPct}%`}
                    tone={d.fleet.availabilityPct >= 95 ? "GREEN" : d.fleet.availabilityPct >= 85 ? "AMBER" : "RED"}
                    sub={`${d.fleet.operational} of ${d.fleet.total} vehicles`}
                    info={<p>Operational vehicles with no safety hold ÷ every vehicle that isn&rsquo;t retired ({d.fleet.operational} of {d.fleet.total}).</p>} />
                  <StatTile label="Utilization today" value={`${d.fleet.utilisationPct}%`} sub="of ready vehicles in use"
                    info={<p>Share of ready vehicles in use {when}: on a planned team-shift with a crew member present, or the car of someone marked present.</p>} />
                </div>
                <div className="mt-auto flex w-full items-center gap-1">
                <Link href={`/p/${slug}/analytics?tab=fleet`}
                  className={cn("min-w-0 flex-1 rounded-md border px-2.5 py-1.5 text-[11px] hover:bg-accent/40",
                    d.fleet.maintenanceDue.some((v) => v.overdue) ? "border-[#d03b3b]/40 text-[#d03b3b]" : d.fleet.maintenanceDue.length ? "border-[#b07800]/40 text-[#8a5e00] dark:text-[#fab219]" : "text-muted-foreground")}>
                  <Wrench className="mr-1 inline size-3" />
                  {d.fleet.maintenanceDue.length
                    ? `Maintenance due: ${d.fleet.maintenanceDue.slice(0, 3).map((v) => `${v.code} ${v.overdue ? "overdue" : fmtDate(v.on).replace(/ \d{4}$/, "")}`).join(" · ")}${d.fleet.maintenanceDue.length > 3 ? ` +${d.fleet.maintenanceDue.length - 3}` : ""}`
                    : "No maintenance due in the next 14 days"}
                  {d.fleet.affectedShifts.length ? ` · ${d.fleet.affectedShifts.length} planned team-shift${d.fleet.affectedShifts.length === 1 ? "" : "s"} affected` : ""}
                </Link>
                <InfoHint title="Maintenance due">
                  <p>Vehicles due a service in the next 14 days (past the date shows “overdue”). “Affected” = team-shifts planned in the next 7 days whose vehicle isn&rsquo;t ready.</p>
                </InfoHint>
                </div>
              </div>
            ) : <Empty text="No vehicles in the fleet yet." href={`/p/${slug}/analytics?tab=fleet`} cta="Add vehicles" />}
          </Panel>
        </BlurFade>
        <BlurFade delay={0.17} className="h-full lg:col-span-2 xl:col-span-1">
          <Panel info={<p>Incidents in the last 30 days, days since the last one, open investigations and overdue actions. At risk on a critical incident or overdue action; Monitor on any incident.</p>} title="Safety & Incidents" icon={Siren} action={<span className="inline-flex items-center gap-1 text-[10px]"><Dot rag={d.safety.rag} />{ragLabel(d.safety.rag)}</span>}>
            <div className="grid grid-cols-2 gap-2 pt-1">
              {([
                ["Incidents · 30d", String(d.safety.incidents30d), d.safety.incidents30d ? "RED" : undefined, "Incidents dated in the last 30 days, near misses left out. Any at all shows red."],
                ["Days since last", d.safety.daysSinceLast === null ? "—" : String(d.safety.daysSinceLast), undefined, "Days since the most recent incident (near misses left out). — if none has ever been logged."],
                ["Open investigations", String(d.safety.openInvestigations), d.safety.openInvestigations ? "AMBER" : undefined, "Incidents and near misses of any date whose status is not yet closed."],
                ["Actions overdue", String(d.safety.actionsOverdue), d.safety.actionsOverdue ? "RED" : undefined, "Open incidents whose corrective action due date has passed."],
              ] as [string, string, RAG | undefined, string][]).map(([l, v, t, how]) => (
                <StatTile key={l} label={l} value={v} tone={t} info={<p>{how}</p>} />
              ))}
            </div>
            <p className="mt-auto border-t pt-2 text-[11px] leading-relaxed text-muted-foreground">
              {d.safety.nearMisses30d} near miss{d.safety.nearMisses30d === 1 ? "" : "es"} · rate {d.safety.ratePer1000h === null ? "—" : d.safety.ratePer1000h} per 1,000 op. hours ({d.safety.operatingHours30d}h delivered).{" "}
              <InfoHint title="Near misses and rate" className="inline-flex align-middle">
                <p>Near misses logged in the last 30 days. Rate = incidents (30 days) ÷ hours delivered by completed team-shifts in the 30 days before {when} × 1,000.</p>
              </InfoHint>{" "}
              <Link href={`/p/${slug}/safety`} className="font-semibold text-primary hover:underline">Safety log →</Link>
            </p>
          </Panel>
        </BlurFade>
      </div>

      <SectionHead id="dash-delivery" title="Delivery" hint="Last 7 days" />
      {/* ---- delivery / lost hours ---- */}
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <BlurFade delay={0.18} className="h-full">
          <Panel info={<p>Team-shifts planned over the last 7 days against those closed as completed; {when}&rsquo;s count only once closed. A past shift never closed counts as not delivered.</p>} title="Planned vs Delivered Vehicle Shifts" icon={TrendingUp}>
            {d.delivery.tracked ? (
              <div className="space-y-2.5 pt-1">
                {([
                  ["Planned", d.delivery.planned, SERIES[0], "", "Every planned team-shift in the window, including cancelled ones — the denominator."],
                  ["Delivered", d.delivery.completed, GOOD, d.delivery.pct === null ? "" : `${d.delivery.pct}%`, "Team-shifts closed as completed. The % is delivered ÷ planned — red below 95%."],
                ] as [string, number, string, string, string][]).map(([l, v, c, tag, how]) => (
                  <div key={l} className="flex items-center gap-2 text-[11px]">
                    <span className="inline-flex w-20 shrink-0 items-center gap-1 text-muted-foreground">{l}<InfoHint title={l}><p>{how}</p></InfoHint></span>
                    <span className="relative h-4 flex-1 overflow-hidden rounded bg-muted">
                      <span className="absolute inset-y-0 left-0 rounded" style={{ width: `${d.delivery.planned ? (v / d.delivery.planned) * 100 : 0}%`, background: c }} />
                    </span>
                    <span className="w-8 shrink-0 text-right font-semibold tabular-nums">{v}</span>
                    <span className={cn("w-9 shrink-0 text-right text-[10px] font-semibold", (d.delivery.pct ?? 100) < 95 ? "text-[#d03b3b]" : "text-[#0a7a0a]")}>{tag}</span>
                  </div>
                ))}
                <p className="text-[10px] text-muted-foreground">{d.delivery.plannedHours}h planned · {d.delivery.deliveredHours}h delivered · {d.delivery.cancelled} cancelled <InfoHint title="Hours" className="inline-flex align-middle">
                  <p>Planned hours of every team-shift above; delivered = hours entered when closing completed ones (planned hours if none). Cancelled = closed as cancelled.</p>
                </InfoHint></p>
              </div>
            ) : <Empty text="No completed or cancelled team-shifts in the last 7 days yet. Close shifts on the Auto-Assign Shift Plan and delivery fills in." href={`/p/${slug}/planning`} cta="Auto-Assign Shift Plan" />}
          </Panel>
        </BlurFade>
        <BlurFade delay={0.2} className="h-full">
          <Panel info={<p>Hours lost over the same 7 days: all planned hours of a cancelled or never-closed team-shift, or planned minus delivered for a completed one. Grouped by close reason.</p>} title="Lost Operational Hours (Last 7 Days)" icon={Clock3}>
            <div className="flex flex-1 flex-wrap items-center gap-5 pt-1">
              <div className="shrink-0">
                <Donut size={112}
                  slices={d.lostHours.total ? d.lostHours.breakdown.map((b, i) => ({
                    key: b.reason, label: b.label, value: b.hours, className: LOST_STROKE[lostColor(b, i)] ?? "stroke-[#898781]",
                  })) : []}
                  total={d.lostHours.total} centerValue={String(d.lostHours.total)} centerLabel="Hours Lost" />
              </div>
              <ul className="min-w-48 flex-1 divide-y divide-border/60 text-[11px]">
                {d.lostHours.breakdown.map((b, i) => (
                  <li key={b.reason} className="flex items-center gap-1.5 py-1" title={`${b.owner} — ${b.action}`}>
                    <span className="size-2 shrink-0 rounded-full" style={{ background: lostColor(b, i) }} />
                    <span className={cn("min-w-0 flex-1 truncate", !b.hours && "text-muted-foreground")}>{b.label}</span>
                    <InfoHint title={b.label}><p>{b.hours ? `${b.hours}h lost — ${b.pct}% of all lost hours.` : "No hours lost to this reason in the last 7 days."} Owner: {b.owner} — {b.action}.</p></InfoHint>
                    <span className={cn("w-10 shrink-0 text-right tabular-nums", b.hours ? "font-semibold" : "text-muted-foreground")}>{b.hours}h</span>
                    <span className="w-9 shrink-0 text-right tabular-nums text-muted-foreground">{b.pct}%</span>
                  </li>
                ))}
              </ul>
            </div>
          </Panel>
        </BlurFade>
      </div>

      <SectionHead id="dash-risks" title="Risks & alerts" hint="What could go wrong next, and what the system flagged" />
      {/* ---- risk / exceptions / alerts ---- */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
        <BlurFade delay={0.23} className="h-full">
          <Panel info={<p>What will stop people being deployable soon: compliance expiring within 30 days, leave-cap or role-minimum breaches, licences to renew within 60 days and roles below planned headcount.</p>} title="Workforce Risk (Next 30 Days)" icon={AlertTriangle}>
            <div className="grid grid-cols-2 gap-2 pt-1">
              {([
                ["Compliance Expiries", d.workforceRisk.complianceExpiries, () => setDrawer({
                  title: "Compliance expiring in the next 30 days", blockers: [],
                  extra: { title: "Expiring", items: d.workforceRisk.upcomingExpiries.map((x) => ({ id: x.name + x.control, name: x.name, reason: `${x.control} — ${x.daysLeft} day${x.daysLeft === 1 ? "" : "s"} (${fmtDate(x.on)})`, href: `/p/${slug}/compliance` })) },
                  link: { href: `/p/${slug}/compliance`, label: "Open Compliance" },
                })],
                ["Leave Capacity Risks", d.workforceRisk.leaveCapacityRisks, () => setDrawer({
                  title: "Leave capacity risks — next 30 days", blockers: [],
                  context: d.leaveCapacity.days.filter((x) => x.rag !== "GREEN").map((x) => ({ label: fmtDate(x.date), value: `${x.pct}% · ${x.onLeave} off${x.roleMinimumBreached ? " · role minimum" : ""}` })),
                  note: `Days where approved leave passes the ${d.leaveCapacity.capPercent}% threshold or leaves a role under its minimum for the teams planned.`,
                  link: { href: `/p/${slug}/leave`, label: "Open Leave" },
                })],
                ["Licence Renewals", d.workforceRisk.licenceRenewals, () => setDrawer({
                  title: "Licences to renew within 60 days", blockers: [],
                  extra: { title: "Renewals", items: d.workforceRisk.upcomingExpiries.filter((x) => /licen/i.test(x.control)).map((x) => ({ id: x.name, name: x.name, reason: `${x.control} — ${x.daysLeft} days`, href: `/p/${slug}/compliance` })) },
                  link: { href: `/p/${slug}/compliance`, label: "Open Compliance" },
                })],
                ["Projected HC Shortages", d.workforceRisk.projectedHcShortages, () => setDrawer({
                  title: "Headcount against plan, by role", blockers: [],
                  context: d.workforceRisk.shortages.map((x) => ({ label: x.role, value: `${x.have} / ${x.need}` })),
                  note: `Demand comes from the project plan. A role below its number cannot staff every planned team, so it shows up as a crew blocker the moment those shifts are planned. ${scopeNote}`,
                  link: { href: `/p/${slug}/roster`, label: "Open Team & Roster" },
                })],
              ] as [string, number, () => void][]).map(([l, v, open]) => (
                <div key={l} className="relative">
                  <button type="button" onClick={open}
                    className={cn("press-scale flex size-full flex-col justify-between gap-2 rounded-lg border border-l-4 bg-card px-3 py-2.5 text-left transition-colors",
                      v ? "border-l-[#d03b3b] hover:bg-[#d03b3b]/5" : "border-l-[#0ca30c] hover:bg-[#0ca30c]/5")}>
                    <span className="pr-5 text-[11px] font-medium leading-tight">{l}</span>
                    <span className="flex items-end justify-between gap-2">
                      <span className={cn("text-2xl font-bold leading-none tabular-nums", v ? "text-[#d03b3b]" : "text-[#0a7a0a] dark:text-[#5fd35f]")}>{v}</span>
                      <span className={cn("inline-flex items-center gap-1 text-[10px] font-medium", v ? "text-[#b02b2b] dark:text-[#f08585]" : "text-[#0a7a0a] dark:text-[#5fd35f]")}>
                        {v ? <AlertTriangle className="size-3" /> : <CheckCircle2 className="size-3" />}{v ? "Review" : "Clear"}
                      </span>
                    </span>
                  </button>
                  <InfoHint title={l} className="absolute right-2 top-2">
                    {l === "Compliance Expiries" ? <p>Mandatory compliance items that lapse in the next 1–30 days — expiry dates and recurring checks alike. Senior-approved records only.</p>
                      : l === "Leave Capacity Risks" ? <p>Days from {when} through the next 30 when approved leave puts more than {d.leaveCapacity.cap} people ({d.leaveCapacity.capPercent}%) off, or leaves a role on a shift under its minimum.</p>
                      : l === "Licence Renewals" ? <p>Items on expiry-dated controls (e.g. driving licence, permits) that expire in the next 60 days.</p>
                      : <p>Roles whose active headcount is below the role target in the project plan.</p>}
                  </InfoHint>
                </div>
              ))}
            </div>
            {/* What is actually coming up — the soonest lapses behind the tiles. */}
            <div className="flex flex-1 flex-col pt-1">
              <div className="mb-1 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                <span>Coming up</span><span className="h-px flex-1 bg-border" aria-hidden />
              </div>
              {d.workforceRisk.upcomingExpiries.length ? (
                <ul className="divide-y divide-border/60">
                  {[...d.workforceRisk.upcomingExpiries].sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 4).map((x, i) => (
                    <li key={`${x.name}_${x.control}_${i}`}>
                      <Link href={`/p/${slug}/compliance`} className="flex items-center gap-2 rounded px-1 py-1.5 text-[11px] hover:bg-accent/40">
                        <Dot rag={x.severity} />
                        <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{x.name}</b> <span className="text-muted-foreground">· {x.control}</span></span>
                        <span className={cn("shrink-0 tabular-nums", x.daysLeft <= 7 ? "font-semibold text-[#b02b2b] dark:text-[#f08585]" : "text-muted-foreground")}>
                          {x.daysLeft <= 0 ? "today" : `${x.daysLeft}d`}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="flex flex-1 items-center justify-center gap-1.5 py-3 text-[11px] text-[#0a7a0a] dark:text-[#5fd35f]"><CheckCircle2 className="size-3.5" /> Nothing lapses in the next 30 days.</p>
              )}
            </div>
          </Panel>
        </BlurFade>
        <BlurFade delay={0.25} className="h-full">
          <Panel info={<p>Where plan and roster disagree on team-shifts planned from {when} through the next 6 days, plus anyone over 48 approved hours in 7 days. Red dot = on {when}&rsquo;s plan.</p>} title="Roster Exceptions" icon={Users}>
            {(() => {
              const total = d.rosterExceptions.reduce((n, x) => n + x.count, 0);
              return (
                <div className="flex flex-1 flex-col gap-2 pt-1">
                  <div className="flex items-baseline gap-2 rounded-lg border bg-muted/20 px-3 py-2">
                    <span className={cn("text-3xl font-bold leading-none tabular-nums", total ? "text-[#d03b3b]" : "text-[#0a7a0a] dark:text-[#5fd35f]")}>{total}</span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      {total ? `exception${total === 1 ? "" : "s"} in the next 7 days` : "No exceptions in the next 7 days"}
                      <InfoHint title="Total exceptions"><p>Sum of the rows below; each distinct problem (kind, person or vehicle, reason) is counted once.</p></InfoHint>
                    </span>
                  </div>
                  <div className="divide-y divide-border/60">
                    {d.rosterExceptions.map((x) => (
                      <div key={x.label} className="flex items-center gap-1">
                        <button type="button" className="group flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1.5 text-left text-[11px] enabled:hover:bg-accent/40 disabled:cursor-default" disabled={!x.count}
                          onClick={() => setDrawer({ title: x.label, blockers: x.items })}>
                          <Dot rag={x.count ? x.severity : "GREEN"} />
                          <span className={cn("min-w-0 flex-1 truncate", !x.count && "text-muted-foreground")}>{x.label}</span>
                          <span className={cn("tabular-nums", x.count ? "font-bold" : "text-muted-foreground")}>{x.count}</span>
                          {x.count ? <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5" /> : <span className="w-3.5" />}
                        </button>
                        <InfoHint title={x.label}><p>{EXCEPTION_HOW[x.label] ?? "A roster problem found by the rule engine on the planned team-shifts."}</p></InfoHint>
                      </div>
                    ))}
                  </div>
                  <p className="mt-auto border-t pt-2 text-[11px] text-muted-foreground">Rule engine over the next 7 days of planned team-shifts. Click a row to see who.</p>
                </div>
              );
            })()}
          </Panel>
        </BlurFade>
        <BlurFade delay={0.27} className="h-full lg:col-span-2 xl:col-span-1">
          <Panel info={<p>Latest audit-log entries, newest first, owned by the team whose module raised them. Red for words like expired or failed, amber for pending or due.</p>} title="Recent Alerts" icon={Siren}
            action={<span className="flex items-center gap-1">
              {d.recentAlerts.some((a) => a.status === "done") ? <Button variant="ghost" size="sm" className="h-6 text-[10px]" onClick={() => setShowDone((v) => !v)}>{showDone ? "Hide done" : `Done (${d.recentAlerts.filter((a) => a.status === "done").length})`}</Button> : null}
              <Button asChild variant="ghost" size="sm" className="h-6 text-[10px]"><Link href={`/p/${slug}/audit`}>View All <ArrowRight className="size-3" /></Link></Button>
            </span>}>
            <div className="space-y-1.5">
              {d.recentAlerts.filter((a) => showDone || a.status !== "done").slice(0, 7).map((a) => (
                <div key={a.id} className="flex items-start gap-2 border-b border-border/50 pb-1.5 text-[11px] last:border-0">
                  <Dot rag={a.severity === "danger" ? "RED" : a.severity === "warn" ? "AMBER" : "NONE"} />
                  <span className="line-clamp-2 min-w-0 flex-1 leading-snug" title={a.summary}>{a.summary}</span>
                  <span className="hidden w-16 shrink-0 truncate text-[10px] text-muted-foreground 2xl:inline">{a.owner}</span>
                  <span className="shrink-0 text-[10px] text-muted-foreground" title={fmtDate(a.when)}>{ago(a.when, new Date(d.lastRefreshedAt).getTime())}</span>
                  <select aria-label={`Status of: ${a.summary}`} value={a.status} onChange={(e) => setAlertStatus(a.id, e.target.value)}
                    className={cn("h-5 shrink-0 cursor-pointer rounded border bg-card px-1 text-[10px] font-semibold outline-none", ALERT_STATUS[a.status]!.cls)}>
                    {Object.entries(ALERT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </select>
                </div>
              ))}
              {!d.recentAlerts.length ? <Empty text="Nothing in the audit log yet." /> : null}
            </div>
          </Panel>
        </BlurFade>
      </div>

      <ShiftDrawer slug={slug} date={d.today}
        row={shiftOpen === null || !d.shiftStatus[shiftOpen] ? null : (() => {
          const s = d.shiftStatus[shiftOpen]!;
          return { ...s, ragLabel: s.teamsPlanned ? ragLabel(s.rag) : "No plan", ragColor: ragColor(s.rag), blockerCount: s.blockers.length };
        })()}
        onClose={() => setShiftOpen(null)}
        onShowBlockers={() => {
          const s = d.shiftStatus[shiftOpen!]!;
          setShiftOpen(null);
          setDrawer({ title: `${s.shift} — blockers`, blockers: s.blockers, context: [{ label: "Impact", value: s.impact }] });
        }} />
      <BlockerDrawer open={!!drawer} onClose={() => setDrawer(null)} title={drawer?.title ?? ""}
        blockers={drawer?.blockers ?? []} risks={drawer?.risks} slug={slug}
        context={drawer?.context} note={drawer?.note} link={drawer?.link} extra={drawer?.extra} />
      <LeaveDayDrawer slug={slug} date={leaveDay} dayStats={d.leaveCapacity.days.find((x) => x.date === leaveDay)} onClose={() => setLeaveDay(null)} />
    </div>
  );
}
