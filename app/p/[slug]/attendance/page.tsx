"use client";

import { PortalCheckLine } from "@/components/shared/portal-check-line";
import type { PortalCheck } from "@/lib/portal-check";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Save, Wand2, Loader2, Download, Clock3, Timer, GraduationCap, ShieldCheck, AlertTriangle, Search, X, ChevronDown, BookOpen, Undo2, FileSpreadsheet, CalendarRange } from "lucide-react";
import Link from "next/link";
import { useApi, apiSend } from "@/hooks/use-api";
import { Spinner } from "@/components/shared/fetch-progress";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { LeaveLoadBar } from "@/components/shared/leave-load-bar";
import { AutoMark, useDailyCheckPull } from "@/components/shared/daily-check";
import { UserAvatar } from "@/components/shared/user-avatar";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  Tooltip, TooltipContent, TooltipTrigger,
} from "@/components/ui/tooltip";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BlurFade } from "@/components/ui/blur-fade";
import { cn } from "@/lib/utils";
import { useFocusRow, FOCUS_RING } from "@/hooks/use-focus-row";
import { ATTENDANCE_LABELS, type AttendanceStatus } from "@/lib/constants";
import { deriveAttendanceStatus, fullDayTrainingHours, workedHours, normalizeShift, OVERTIME_AFTER_HOURS } from "@/lib/shift";
import { fmtDate } from "@/lib/format";
import { downloadCsv } from "@/lib/csv";
import { todayLocal, shiftDate, dateRange, weekdayIndex } from "./dates";
import { AttendanceSummaryView } from "./summary-view";
import { OvertimeView } from "./overtime-view";
import { AttendanceReportMenu, runReportDownload } from "./report-download";
import { planVsActual, planLabel, statusFromPlan, type PlanDay, type PlanMatch } from "@/lib/plan-match";

interface EmployeeRow {
  id: string; name: string; jobRole: string; car: string;
  shiftTiming: string; status: string; weeklyPattern?: string[];
}

/** One day's attendance, in progress or saved. present/late/half_day are
 *  derived from the clock times — see lib/shift.ts deriveAttendanceStatus.
 *  leave/week_off arrive from leave approvals and "Fill from schedule", never
 *  from this page's inputs. */
interface AttendanceEntry {
  status: AttendanceStatus;
  checkIn?: string; checkOut?: string;
  breakMinutes?: number; trainingMinutes?: number; otherMinutes?: number;
  /** "Full-day training" checkbox: Training is auto-filled from In/Out/Break
   *  instead of typed — see mergeClock below. */
  fullDayTraining?: boolean;
  /** Daily pre-shift checks — cleared with the clock fields on a non-shift day. */
  alertMeter?: "pass" | "fail";
  breathalyzerValue?: number;
  /** Typed by the manager, in hours — training is NOT included (see lib/shift.ts productiveOf). */
  productiveHours?: number;
  notes?: string;
  /** Raw row from Daily check for auto-filled entries. */
  dailyCheck?: Record<string, unknown>;
}

/** The rest of the Daily check row, in the order a person reads it. */
function dailyCheckLines(dc: Record<string, unknown> | undefined): string[] {
  if (!dc) return [];
  const s = (k: string) => (typeof dc[k] === "string" ? (dc[k] as string) : "");
  const n = (k: string) => (typeof dc[k] === "number" ? (dc[k] as number) : 0);
  const lines: string[] = [];
  if (s("chronoAt")) lines.push(`Chronomaster clock-in ${s("chronoAt")}`);
  if (s("photoAt")) lines.push(`Alertmeter photo ${s("photoAt")}${s("result") ? ` · ${s("result")}` : ""}${dc.early ? " · early" : ""}`);
  if (s("alertDoneAt")) lines.push(`Alertmeter completed ${s("alertDoneAt")}`);
  if (s("breathAt") || s("breathResult")) {
    lines.push(`Breathalyzer ${s("breathResult") || "done"}${s("breathAt") ? ` at ${s("breathAt")}` : ""}${s("breathBy") ? ` (${s("breathBy")})` : ""}`);
  }
  if (n("uploads") > 1) lines.push(`${n("uploads")} Alertmeter photos`);
  if (s("dup")) lines.push("Duplicate Alertmeter photo");
  if (s("attTime")) lines.push(`Lead entered arrival ${s("attTime")}`);
  if (s("attMarkedAt")) lines.push(`Marked in Daily check ${s("attMarkedAt")}`);
  if (dc.isDepot) lines.push("Depot specialist");
  return lines;
}

type MinuteField = "breakMinutes" | "trainingMinutes" | "otherMinutes";
type ClockPatch = Partial<Pick<AttendanceEntry, "checkIn" | "checkOut" | MinuteField | "fullDayTraining" | "productiveHours">>;
const MINUTE_FIELDS: { key: MinuteField; label: string }[] = [
  { key: "breakMinutes", label: "Break" },
  { key: "trainingMinutes", label: "Training" },
  { key: "otherMinutes", label: "Other" },
];

/** Productive + training over the daily limit. Values here are already in the
 *  new meaning (the API normalizes old rows), so no productiveOf conversion. */
function rowOvertime(st: AttendanceEntry | undefined): number | null {
  if (!st || (st.productiveHours == null && !st.trainingMinutes)) return null;
  return Math.max(0, (st.productiveHours ?? 0) + (st.trainingMinutes ?? 0) / 60 - OVERTIME_AFTER_HOURS);
}

/** Status colours: a dot for the overview chips and a left edge on each row. */
const STATUS_DOT: Record<AttendanceStatus, string> = {
  present: "bg-emerald-500", late: "bg-amber-500", half_day: "bg-sky-500",
  leave: "bg-violet-500", week_off: "bg-slate-400", absent: "bg-red-500",
};
const STATUS_EDGE: Record<AttendanceStatus | "unmarked", string> = {
  present: "border-l-emerald-500", late: "border-l-amber-500", half_day: "border-l-sky-500",
  leave: "border-l-violet-500", week_off: "border-l-slate-300 dark:border-l-slate-600", absent: "border-l-red-500",
  unmarked: "border-l-transparent",
};

const ALL_SHIFTS = "__all__";
const UNASSIGNED_SHIFT = "Unassigned shift";
/** Everyone whose roster shift is not one of the project's shift templates. */
const OTHER_SHIFT = "__other__";
const shiftLabel = (key: string) => (key === OTHER_SHIFT ? "Other shift" : key);
/** The shift a person is grouped and filtered under. The roster holds the same
 *  shift in more than one spelling ("8am-5pm" and "08:00-17:00"), so anything
 *  parseable is normalised to 24-hour "HH:mm-HH:mm" — one group per real
 *  shift. Unparseable text is kept as typed. */
function shiftKey(shift: string | undefined): string {
  return normalizeShift(shift) || UNASSIGNED_SHIFT;
}

function sameEntry(a: AttendanceEntry | undefined, b: AttendanceEntry | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.status === b.status && a.checkIn === b.checkIn && a.checkOut === b.checkOut
    && MINUTE_FIELDS.every((f) => (a[f.key] ?? 0) === (b[f.key] ?? 0))
    && !a.fullDayTraining === !b.fullDayTraining
    && (a.alertMeter ?? "") === (b.alertMeter ?? "")
    && (a.breathalyzerValue ?? null) === (b.breathalyzerValue ?? null)
    && (a.productiveHours ?? null) === (b.productiveHours ?? null)
    && (a.notes ?? "") === (b.notes ?? "");
}

export default function AttendancePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const [mode, setMode] = useState<"day" | "range" | "summary" | "overtime">("day");
  const focusId = useFocusRow();
  /** A blocker link carries the day it is about — open on that day, not today. */
  const [date, setDate] = useState(() => {
    if (typeof window === "undefined") return todayLocal();
    return new URLSearchParams(window.location.search).get("date") || todayLocal();
  });
  const { data: roster, error, loading, refresh: refreshRoster } = useApi<{ employees: EmployeeRow[] }>(
    `/api/projects/${slug}/employees`
  );
  const { data: attendance, fetching: attFetching, refresh } = useApi<{
    attendance: (AttendanceEntry & {
      employeeId: string; approvalStatus?: string; source?: string;
      checkInOffsetMinutes?: number; checkInReason?: string; earlyCheckOutWorkedMinutes?: number; earlyCheckOutReason?: string;
      /** Every portal check (Chronomaster, Alertmeter, breathalyzer, check-out) and what is missing. */
      check?: PortalCheck;
    })[];
    /** The Shift Roster Plan for this day (with approved leave laid over it). */
    plan?: ({ employeeId: string; date: string } & PlanDay)[];
  }>(
    `/api/projects/${slug}/attendance?date=${date}`
  );
  useDailyCheckPull(slug, () => refresh());
  const { data: summary } = useApi<{ role: string; project?: { shiftTemplates?: string[] } }>(`/api/projects/${slug}/summary`);
  const canMark = summary ? ["ADMIN", "PROGRAM_HEAD", "PROJECT_LEAD", "OPS_LEAD"].includes(summary.role) : false;

  const [draft, setDraft] = useState<Record<string, AttendanceEntry>>({});
  const [saving, setSaving] = useState(false);
  /** Bulk marking: everyone whose day looks the same gets filled in one go,
   *  then saved through the normal Save button like any other edit. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ checkIn: string; checkOut: string; brk: string; training: string; other: string; productive: string; fullDayTraining: boolean }>(
    { checkIn: "", checkOut: "", brk: "", training: "", other: "", productive: "", fullDayTraining: false }
  );

  /** Day-view filters: free text over name / role / car, and one status. */
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<AttendanceStatus | "unmarked" | "unsaved" | "offplan" | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [showLegend, setShowLegend] = useState(false);

  // Unsaved edits belong to the day they were made on. Switching day with
  // edits pending no longer drops them silently: it asks first (toast action).
  function changeDate(next: string, force = false) {
    if (next === date) return;
    const pending = Object.keys(draftRef.current).length;
    if (pending && !force) {
      toast.warning(`${pending} unsaved change${pending === 1 ? "" : "s"} on ${fmtDate(date)}`, {
        id: "attendance-unsaved",
        description: "Save them first, or discard them to switch day.",
        action: { label: "Discard & switch", onClick: () => changeDate(next, true) },
      });
      return;
    }
    setDate(next);
    setDraft({});
    setPicked(new Set());
  }

  const saved = useMemo(() => {
    const m = new Map<string, AttendanceEntry>();
    for (const a of attendance?.attendance ?? []) {
      m.set(a.employeeId, {
        status: a.status, checkIn: a.checkIn, checkOut: a.checkOut,
        breakMinutes: a.breakMinutes, trainingMinutes: a.trainingMinutes, otherMinutes: a.otherMinutes,
        fullDayTraining: a.fullDayTraining, alertMeter: a.alertMeter, breathalyzerValue: a.breathalyzerValue,
        productiveHours: a.productiveHours, notes: a.notes,
      });
    }
    return m;
  }, [attendance]);

  /** Entries filled from Daily check, with the note saying who marked them there. */
  const autoMarked = useMemo(
    () => new Map((attendance?.attendance ?? []).filter((a) => a.source === "daily-check")
      .map((a) => [a.employeeId, { note: a.notes, lines: dailyCheckLines(a.dailyCheck) }])),
    [attendance]
  );

  /** Marks the driver made in the portal (/checkin): every check, the late,
   *  early or early-check-out reasons, and what is missing. */
  const portalMarked = useMemo(
    () => new Map((attendance?.attendance ?? []).flatMap((a) => (a.source === "portal" && a.check ? [[a.employeeId, a.check] as const] : []))),
    [attendance]
  );

  const pendingReview = useMemo(() => {
    const s = new Set<string>();
    for (const a of attendance?.attendance ?? []) if (a.approvalStatus === "pending") s.add(a.employeeId);
    return s;
  }, [attendance]);

  const active = useMemo(
    () => (roster?.employees ?? []).filter((e) => e.status === "active"),
    [roster]
  );
  /** Each person's day in the Shift Roster Plan. */
  const planById = useMemo(
    () => new Map((attendance?.plan ?? []).map((p) => [p.employeeId, p as PlanDay])),
    [attendance]
  );
  /** The shift someone works on the day being marked: the roster plan's shift
   *  when they are rostered to work, else their fixed shift from Team & Roster.
   *  Range and Summary span many days, so they keep the fixed shift. */
  const dayShiftOf = useMemo(() => (e: EmployeeRow) => {
    const p = mode === "day" ? planById.get(e.id) : undefined;
    return p?.kind === "work" && p.shift ? p.shift : e.shiftTiming;
  }, [mode, planById]);
  /** Late / half-day are judged against the planned shift for the day. */
  const shiftById = useMemo(() => new Map(active.map((e) => [e.id, dayShiftOf(e)])), [active, dayShiftOf]);

  /** The project's own shifts (Settings → shift templates) — the same list the
   *  dashboard's Shift Status uses. Empty if the project has none set up, in
   *  which case shifts are taken from the roster as typed. */
  const templates = useMemo(
    () => [...new Set((summary?.project?.shiftTemplates ?? []).map((t) => normalizeShift(t)).filter(Boolean))],
    [summary]
  );
  /** Which filter / group a person falls under: their project shift, or
   *  "Other shift" when their roster shift isn't one of the project's. */
  const keyOf = useMemo(() => (e: EmployeeRow) => {
    const k = shiftKey(dayShiftOf(e));
    return templates.length && !templates.includes(k) ? OTHER_SHIFT : k;
  }, [templates, dayShiftOf]);
  const order = (k: string) => (k === OTHER_SHIFT ? Number.MAX_SAFE_INTEGER : templates.indexOf(k));
  const byOrder = ([a]: [string, unknown], [b]: [string, unknown]) =>
    templates.length ? order(a) - order(b) : a.localeCompare(b);

  /** Every shift with its headcount, for the filter bar: all project shifts in
   *  settings order, then "Other shift" only if someone is on one. */
  const shifts = useMemo(() => {
    const counts = new Map<string, number>(templates.map((t) => [t, 0]));
    for (const e of active) {
      const key = keyOf(e);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort(byOrder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, keyOf, templates]);
  /** People on a shift that isn't a project shift, and what those shifts are. */
  const offTemplate = useMemo(() => active.filter((e) => keyOf(e) === OTHER_SHIFT), [active, keyOf]);
  const offTemplateShifts = [...new Set(offTemplate.map((e) => shiftKey(dayShiftOf(e))))];

  /** "all" or one shift key. A shift that disappears from the roster falls
   *  back to everyone rather than showing an empty page. */
  const [shiftFilterRaw, setShiftFilter] = useState<string>(() => {
    if (typeof window === "undefined") return ALL_SHIFTS;
    return new URLSearchParams(window.location.search).get("shift") || ALL_SHIFTS;
  });
  const shiftFilter = shiftFilterRaw !== ALL_SHIFTS && shifts.some(([s]) => s === shiftFilterRaw)
    ? shiftFilterRaw : ALL_SHIFTS;

  /** The people the current shift filter lets through — what every view shows. */
  const visible = useMemo(
    () => (shiftFilter === ALL_SHIFTS ? active : active.filter((e) => keyOf(e) === shiftFilter)),
    [active, shiftFilter, keyOf]
  );

  function changeShift(next: string) {
    setShiftFilter(next);
    // A selection made on another shift would be invisible now — drop it so
    // bulk marking can only ever touch rows that are on screen.
    setPicked(new Set());
    const url = new URL(window.location.href);
    if (next === ALL_SHIFTS) url.searchParams.delete("shift"); else url.searchParams.set("shift", next);
    window.history.replaceState(null, "", url);
  }

  const byShift = useMemo(() => {
    const groups = new Map<string, EmployeeRow[]>();
    for (const e of visible) {
      const key = keyOf(e);
      groups.set(key, [...(groups.get(key) ?? []), e]);
    }
    return [...groups.entries()].sort(byOrder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, keyOf, templates]);

  const dirtyCount = Object.keys(draft).length;
  const current = (id: string): AttendanceEntry | undefined => draft[id] ?? saved.get(id);

  // Latest draft for event handlers that outlive a render (toast actions, key handler).
  const draftRef = useRef(draft);
  useEffect(() => { draftRef.current = draft; }, [draft]);

  // Closing the tab / reloading with unsaved marks: let the browser warn.
  useEffect(() => {
    if (!dirtyCount) return;
    const warn = (ev: BeforeUnloadEvent) => { ev.preventDefault(); ev.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyCount]);

  // Ctrl/Cmd+S saves instead of opening the browser's "save page" dialog.
  const saveRef = useRef<() => void>(() => {});
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); saveRef.current(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const statusOf = (id: string): AttendanceStatus | "unmarked" => current(id)?.status ?? "unmarked";
  const isPast = date < todayLocal();
  const matchOf = (id: string): PlanMatch | undefined => planVsActual(planById.get(id), current(id)?.status, isPast);
  const q = query.trim().toLowerCase();
  /** Does a row pass the search box and the status filter? */
  const matches = (e: EmployeeRow) =>
    (!q || [e.name, e.jobRole, e.car, e.shiftTiming].some((v) => v?.toLowerCase().includes(q)))
    && (!statusFilter || (statusFilter === "unsaved" ? draft[e.id] !== undefined
      : statusFilter === "offplan" ? matchOf(e.id)?.tone === "warn"
      // Match on the SAVED status, and never hide a row being edited — otherwise
      // typing a check-in under "Unmarked" makes the row vanish mid-entry.
      : draft[e.id] !== undefined || (saved.get(e.id)?.status ?? "unmarked") === statusFilter));
  const filtering = !!q || !!statusFilter;

  function commit(id: string, merged: AttendanceEntry | null) {
    setDraft((d) => {
      const next = { ...d };
      if (!merged || sameEntry(merged, saved.get(id))) delete next[id];
      else next[id] = merged;
      return next;
    });
  }

  /** Any clock/break change recomputes present/late/half-day from the
   *  resulting times. Clearing check-in clears everything downstream (can't
   *  check out before checking in) and, with nothing left to derive from,
   *  drops back to unmarked. Comments ride along untouched.
   *
   *  When "Full-day training" is on, Training is not typed — it's derived
   *  from In/Out/Break every time one of them changes, and Other is forced
   *  to 0 (the whole day is training, not some other duty too). */
  function mergeClock(
    id: string,
    base: AttendanceEntry | undefined,
    patch: ClockPatch
  ): AttendanceEntry | null {
    const merged: AttendanceEntry = { status: base?.status ?? "present", ...base, ...patch };
    if (!merged.checkIn) {
      merged.checkOut = undefined;
      for (const f of MINUTE_FIELDS) merged[f.key] = undefined;
      merged.fullDayTraining = undefined;
      merged.alertMeter = undefined;
      merged.breathalyzerValue = undefined;
      merged.productiveHours = undefined;
    } else if (merged.fullDayTraining) {
      const auto = fullDayTrainingHours(merged.checkIn, merged.checkOut, merged.breakMinutes ?? 0);
      merged.trainingMinutes = auto === null ? undefined : Math.round(auto * 60);
      merged.otherMinutes = 0;
    }
    const derived = deriveAttendanceStatus(shiftById.get(id), merged.checkIn, merged.checkOut, merged.breakMinutes ?? 0);
    return derived ? { ...merged, status: derived } : null;
  }

  function setClock(id: string, patch: ClockPatch) {
    commit(id, mergeClock(id, current(id), patch));
  }

  /** Apply one set of times to everyone selected. Status is derived per person
   *  against THEIR shift, so the same 08:00 start can be on-time for one and
   *  late for another — a bulk edit must not flatten that. */
  function applyBulk() {
    const ids = [...picked];
    if (!ids.length) return;
    const patch: ClockPatch = {};
    if (bulk.checkIn) patch.checkIn = bulk.checkIn;
    if (bulk.checkOut) patch.checkOut = bulk.checkOut;
    const hrs = (v: string) => (v === "" ? undefined : Math.round(Math.min(12, Math.max(0, Number(v))) * 60));
    if (bulk.brk !== "") patch.breakMinutes = hrs(bulk.brk);
    if (bulk.productive !== "") patch.productiveHours = hrs(bulk.productive)! / 60;
    // Full-day training overrides Training/Other itself (mergeClock derives
    // them from In/Out/Break), so typed values are only honoured otherwise.
    if (bulk.fullDayTraining) patch.fullDayTraining = true;
    else {
      if (bulk.training !== "") patch.trainingMinutes = hrs(bulk.training);
      if (bulk.other !== "") patch.otherMinutes = hrs(bulk.other);
    }
    if (!Object.keys(patch).length) {
      toast.error("Enter at least a check in before applying");
      return;
    }
    setDraft((d) => {
      const next = { ...d };
      for (const id of ids) {
        const merged = mergeClock(id, next[id] ?? saved.get(id), patch);
        if (!merged || sameEntry(merged, saved.get(id))) delete next[id];
        else next[id] = merged;
      }
      return next;
    });
    toast.success(`Applied to ${ids.length} team member${ids.length === 1 ? "" : "s"} — review and save.`);
    setPicked(new Set());
  }

  /** Mark everyone selected off for the day. Week off / leave carry no times,
   *  so they bypass the clock entirely. */
  function applyBulkStatus(status: "week_off" | "leave" | "absent") {
    const ids = [...picked];
    if (!ids.length) return;
    setDraft((d) => {
      const next = { ...d };
      for (const id of ids) {
        const merged: AttendanceEntry = { ...(next[id] ?? saved.get(id)), status };
        merged.checkIn = undefined; merged.checkOut = undefined;
        for (const f of MINUTE_FIELDS) merged[f.key] = undefined;
        merged.fullDayTraining = undefined;
        merged.productiveHours = undefined;
        if (sameEntry(merged, saved.get(id))) delete next[id];
        else next[id] = merged;
      }
      return next;
    });
    toast.success(`${ids.length} marked ${status.replace("_", " ")} — review and save.`);
    setPicked(new Set());
  }

  /** A comment on its own doesn't mark anyone present — it only sticks to a
   *  day that already has a status (saved or in progress). */
  function setNotes(id: string, text: string) {
    const base = current(id);
    if (!base) return;
    commit(id, { ...base, notes: text.trim() || undefined });
  }

  /** Pre-shift safety checks — don't touch status, same "no day, no field" rule as notes. */
  function setSafety(id: string, patch: Partial<Pick<AttendanceEntry, "alertMeter" | "breathalyzerValue">>) {
    const base = current(id);
    if (!base) return;
    commit(id, { ...base, ...patch });
  }

  /** Unmarked people get their day from the Shift Roster Plan (work →
   *  present, week off / holiday → week off, vacation / sick → leave); anyone
   *  the plan doesn't cover falls back to their weekly pattern. */
  function markScheduled() {
    const wd = weekdayIndex(date);
    let fromPlan = 0, fromPattern = 0;
    const next = { ...draft };
    for (const e of visible) {
      if (saved.get(e.id) || next[e.id]) continue;
      const plan = planById.get(e.id);
      if (plan) {
        const s = statusFromPlan(plan);
        next[e.id] = { status: s.status, ...(s.notes ? { notes: s.notes } : {}) };
        fromPlan++;
      } else {
        next[e.id] = { status: e.weeklyPattern?.[wd] === "WO" ? "week_off" : "present" };
        fromPattern++;
      }
    }
    setDraft(next);
    if (!fromPlan && !fromPattern) { toast.info("Everyone shown is already marked."); return; }
    toast.info(`Filled ${fromPlan + fromPattern} unmarked member${fromPlan + fromPattern === 1 ? "" : "s"}`
      + (fromPlan ? ` — ${fromPlan} from the Shift Roster Plan` : "")
      + (fromPattern ? `${fromPlan ? "," : " —"} ${fromPattern} from the weekly pattern` : "")
      + ". Review and save.");
  }

  /** Problems the server would reject the whole batch for, caught per row
   *  first so the message names the person instead of a schema path. */
  function invalidRows(entries: [string, AttendanceEntry][]): string[] {
    const name = (id: string) => active.find((e) => e.id === id)?.name ?? "Someone";
    const out: string[] = [];
    for (const [id, en] of entries) {
      if (en.breathalyzerValue != null && (en.breathalyzerValue < 0 || en.breathalyzerValue > 5)) out.push(`${name(id)}: breath reading must be 0–5`);
      if (en.productiveHours != null && en.productiveHours > 24) out.push(`${name(id)}: productive hours over 24`);
      if (en.checkOut && !en.checkIn) out.push(`${name(id)}: check-out without check-in`);
    }
    return out;
  }

  async function save() {
    if (!dirtyCount || saving) return;
    const sent = Object.entries(draft);
    const problems = invalidRows(sent);
    if (problems.length) {
      toast.error("Fix these before saving", { description: problems.slice(0, 4).join(" · ") + (problems.length > 4 ? ` · +${problems.length - 4} more` : "") });
      return;
    }
    setSaving(true);
    const savedDate = date;
    try {
      const entries = sent.map(([employeeId, entry]) => {
        const emp = active.find((e) => e.id === employeeId);
        // The shift actually rostered that day, so history keeps the right shift.
        return { employeeId, shift: (emp ? dayShiftOf(emp) : undefined)?.slice(0, 40) || undefined, ...entry };
      });
      await apiSend(`/api/projects/${slug}/attendance`, "POST", { date: savedDate, entries });
      toast.success(`Attendance saved for ${entries.length} member${entries.length === 1 ? "" : "s"}`);
      // Only clear what was actually sent: a row edited again while the
      // request was in flight keeps its newer value as unsaved.
      setDraft((d) => {
        const next = { ...d };
        for (const [id, entry] of sent) if (next[id] === entry) delete next[id];
        return next;
      });
      refresh();
    } catch (err) {
      toast.error("Couldn’t save attendance", { description: err instanceof Error ? err.message : "Check your connection and try again — your changes are still here." });
    } finally {
      setSaving(false);
    }
  }
  saveRef.current = () => { if (mode === "day" && canMark) void save(); };

  function discard() {
    setDraft({});
    toast.info("Unsaved changes discarded");
  }

  if (loading) return <PageSkeleton />;
  if (error || !roster) return <LoadError message={error ?? "Failed to load"} onRetry={refreshRoster} />;

  return (
    <div>
      <PageHeader
        title="Attendance"
        description={
          mode === "overtime" ? "Who did overtime, on which day and shift, and for how long — with CSV and Excel downloads."
            : mode === "summary" ? "What the period actually looked like — trends, punctuality and every person's numbers."
            : mode === "range" ? "Review attendance across a date range and export it."
            : canMark ? "Enter check in, check out and meal break — present, late and half-day are worked out automatically. Submissions await senior review before they're final."
            : "Read-only — you don't have permission to mark attendance."
        }
        info={
          mode === "overtime" ? (
            <p>Overtime shifts are days marked OT in the Shift Roster Plan; extra time is a normal shift that ran 15 min or more past its planned length. Up to 92 days.</p>
          ) : mode === "summary" ? (
            <p>Calculated from attendance saved between From and To (up to 92 days) for active team members, including marks awaiting senior review.</p>
          ) : mode === "range" ? (
            <p>Read-only grid of each active team member&apos;s saved status per day, From to To (up to 31 days).</p>
          ) : (
            <p>Status comes from the times: <b>Late</b> = in &gt;15 min after shift start; <b>Half day</b> = (Out − In − Break) under half the shift; else <b>Present</b>.</p>
          )
        }
        actions={
          mode === "day" ? (
            <>
              <AttendanceReportMenu slug={slug} date={date} shift={shiftFilter}
                shiftName={shiftFilter === ALL_SHIFTS ? "All shifts" : shiftLabel(shiftFilter)} />
              {canMark ? (<>
              <Button variant="outline" onClick={markScheduled}>
                <Wand2 className="size-4" /> <span className="hidden sm:inline">Fill from roster plan</span>
              </Button>
              <Button className="press-scale" onClick={save} disabled={!dirtyCount || saving}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Save{dirtyCount ? ` (${dirtyCount})` : ""}
              </Button>
              </>) : null}
            </>
          ) : undefined
        }
      />

      {/* Leave load for the day being marked, against the cap — so a
          short-handed day is obvious while attendance is being entered. */}
      {mode === "day" ? <LeaveLoadBar slug={slug} date={date} className="mb-4" /> : null}

      <Tabs value={mode} onValueChange={(v) => setMode(v as typeof mode)} className="mb-4">
        <TabsList>
          <TabsTrigger value="day">Day</TabsTrigger>
          <TabsTrigger value="range">Date range</TabsTrigger>
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="overtime">Overtime</TabsTrigger>
        </TabsList>
      </Tabs>

      {/* Shift filter — applies to Day, Date range and Summary alike, so a
          lead can look at just the people on their own shift. */}
      {shifts.length > 0 ? (
        <div className="mb-4 flex items-center gap-2">
          <span className="shrink-0 text-xs font-semibold text-muted-foreground">Shift</span>
          <div role="tablist" aria-label="Filter by shift" className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-0.5">
            {[[ALL_SHIFTS, active.length] as const, ...shifts].map(([key, count]) => {
              const on = shiftFilter === key;
              const other = key === OTHER_SHIFT;
              const marked = mode === "day"
                ? (key === ALL_SHIFTS ? active : active.filter((e) => keyOf(e) === key)).filter((e) => current(e.id)).length
                : null;
              return (
                <button key={key} type="button" role="tab" aria-selected={on}
                  onClick={() => changeShift(key)}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    on ? (other ? "border-amber-500 bg-amber-500 text-white" : "border-primary bg-primary text-primary-foreground")
                      : other ? "border-amber-500/50 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-400"
                      : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}>
                  {other ? <AlertTriangle className="size-3.5" /> : null}
                  {key === ALL_SHIFTS ? "All shifts" : shiftLabel(key)}
                  <span className={cn("rounded-full px-1.5 text-[10px] tabular-nums", on ? "bg-primary-foreground/20" : "bg-muted")}>
                    {marked === null ? count : `${marked}/${count}`}
                  </span>
                </button>
              );
            })}
          </div>
          <InfoHint title="Shift filter">
            <p>Show only the team members rostered on one of the project&rsquo;s shifts (the same shifts as the dashboard). {mode === "day" ? "Counts are marked / total for the day. " : ""}Fill from schedule and bulk marking only touch the shift shown.</p>
          </InfoHint>
        </div>
      ) : null}

      {/* People whose roster shift isn't a project shift still need marking,
          so they stay on the page — flagged, with where to fix it. */}
      {offTemplate.length && (shiftFilter === ALL_SHIFTS || shiftFilter === OTHER_SHIFT) ? (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <p>
            <b>{offTemplate.length} {offTemplate.length === 1 ? "person has" : "people have"} a roster shift that isn&rsquo;t one of this project&rsquo;s {templates.length} shifts</b>{" "}
            ({offTemplateShifts.join(", ")}), so the dashboard leaves them out. They&rsquo;re listed under <b>Other shift</b>.{" "}
            <Link href={`/p/${slug}/roster`} className="font-semibold underline underline-offset-2">Set their shift in Team &amp; Roster</Link> to move them onto the right shift.
          </p>
        </div>
      ) : null}

      {mode === "overtime" ? (
        <OvertimeView slug={slug} shift={shiftFilter}
          shiftName={shiftFilter === ALL_SHIFTS ? "All shifts" : shiftLabel(shiftFilter)} />
      ) : mode === "summary" ? (
        <AttendanceSummaryView slug={slug} active={visible} />
      ) : mode === "range" ? (
        <AttendanceRangeView slug={slug} active={visible} shift={shiftFilter}
          shiftName={shiftFilter === ALL_SHIFTS ? "All shifts" : shiftLabel(shiftFilter)} />
      ) : (
        <>
          {/* date navigator */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => changeDate(shiftDate(date, -1))}>
              <ChevronLeft className="size-4" />
            </Button>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={date}
                max={todayLocal()}
                onChange={(e) => e.target.value && changeDate(e.target.value)}
                className="h-9 rounded-md border border-input bg-card px-3 text-sm font-medium shadow-xs"
                aria-label="Attendance date"
              />
              {date === todayLocal() ? <Badge>Today</Badge> : (
                <Button variant="ghost" size="sm" onClick={() => changeDate(todayLocal())}>Jump to today</Button>
              )}
            </div>
            <Button variant="outline" size="icon" aria-label="Next day"
              disabled={date >= todayLocal()} onClick={() => changeDate(shiftDate(date, 1))}>
              <ChevronRight className="size-4" />
            </Button>
            <InfoHint title="Attendance date">
              <p>The day you are viewing{canMark ? " and marking" : ""}. {canMark ? "Changing day discards unsaved edits." : "Future dates can’t be picked."}</p>
            </InfoHint>
            {attFetching ? <Spinner label="Loading attendance…" /> : null}
                  <div className="flex w-full items-center gap-1.5 sm:ml-auto sm:w-auto">
                    {/* Fixed widths and an in-box clear button: nothing here
                        changes size while filtering, so the bar never jumps. */}
                    <label className="relative flex min-w-0 flex-1 items-center sm:w-52 sm:flex-none">
                      <Search className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
                      <input type="text" value={query} onChange={(ev) => setQuery(ev.target.value)}
                        onKeyDown={(ev) => ev.key === "Escape" && setQuery("")}
                        placeholder="Search name, role or car" aria-label="Search team members"
                        className="h-8 w-full rounded-md border bg-background pl-7 pr-7 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
                      {query ? (
                        <button type="button" aria-label="Clear search" onClick={() => setQuery("")}
                          className="absolute right-1.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                          <X className="size-3.5" />
                        </button>
                      ) : null}
                    </label>
                    <Button variant="outline" size="sm" className="h-8 text-xs" aria-expanded={showLegend} onClick={() => setShowLegend((v) => !v)}
                      title="How to fill a row">
                      <BookOpen className="size-3.5" /> Row guide
                    </Button>
                  </div>
          </div>

          {/* Bulk marking bar — sticky so it stays reachable while scrolling a
              73-person roster looking for the next person to tick. */}
          {canMark && picked.size ? (
            <div className="sticky top-2 z-20 mb-3 rounded-lg border border-primary/40 bg-card/95 px-3 py-2.5 shadow-sm backdrop-blur">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold">{picked.size} selected</span>
                <InfoHint title="Bulk marking">
                  <p>Fills the same values into every selected row; blank boxes are left unchanged. Status is still worked out per person against their own shift.</p>
                </InfoHint>
                <span className="text-[11px] text-muted-foreground">Same times for all of them:</span>
                <label className="flex items-center gap-1 rounded-md border bg-card px-1.5 py-1">
                  <span className="text-[10px] font-medium text-muted-foreground">In</span>
                  <input type="time" value={bulk.checkIn} aria-label="Bulk check in"
                    onChange={(ev) => setBulk((b) => ({ ...b, checkIn: ev.target.value }))}
                    className="w-[74px] bg-transparent text-xs outline-none tabular-nums" />
                </label>
                <label className="flex items-center gap-1 rounded-md border bg-card px-1.5 py-1">
                  <span className="text-[10px] font-medium text-muted-foreground">Out</span>
                  <input type="time" value={bulk.checkOut} aria-label="Bulk check out"
                    onChange={(ev) => setBulk((b) => ({ ...b, checkOut: ev.target.value }))}
                    className="w-[74px] bg-transparent text-xs outline-none tabular-nums" />
                </label>
                {([["brk", "Break"], ["training", "Training"], ["other", "Other"], ["productive", "Productive"]] as const).map(([k, label]) => (
                  <label key={k} className={cn("flex items-center gap-1 rounded-md border bg-card px-1.5 py-1", (k === "training" || k === "other") && bulk.fullDayTraining && "opacity-50")}>
                    <span className="text-[10px] font-medium text-muted-foreground">{label}</span>
                    <input type="number" min={0} max={12} step={0.25} placeholder="0"
                      aria-label={`Bulk ${label.toLowerCase()} hours`}
                      value={bulk[k]}
                      disabled={(k === "training" || k === "other") && bulk.fullDayTraining}
                      onChange={(ev) => setBulk((b) => ({ ...b, [k]: ev.target.value }))}
                      className="w-12 bg-transparent text-xs outline-none tabular-nums" />
                    <span className="text-[10px] text-muted-foreground">h</span>
                  </label>
                ))}
                <label title="Whole day was training for everyone selected — Training fills itself from In/Out/Break."
                  className={cn("flex cursor-pointer items-center gap-1 rounded-md border bg-card px-1.5 py-1 text-[10px] font-medium",
                    bulk.fullDayTraining && "border-primary/50 bg-primary/10 text-primary")}>
                  <input type="checkbox" className="size-3.5 accent-primary"
                    checked={bulk.fullDayTraining}
                    onChange={(ev) => setBulk((b) => ({ ...b, fullDayTraining: ev.target.checked }))} />
                  Full-day training
                </label>
                <Button size="sm" className="h-8 press-scale text-xs" onClick={applyBulk}>
                  Apply to {picked.size}
                </Button>
                <span className="mx-1 h-5 w-px bg-border" />
                {(["week_off", "leave", "absent"] as const).map((st) => (
                  <Button key={st} size="sm" variant="outline" className="h-8 text-xs"
                    onClick={() => applyBulkStatus(st)}>
                    Mark {st === "week_off" ? "week off" : st}
                  </Button>
                ))}
                <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setPicked(new Set())}>
                  Clear
                </Button>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Present / late / half day is still worked out per person against their own shift — nothing is
                flattened. Changes land in the rows below; hit <b>Save</b> to commit them.
              </p>
            </div>
          ) : null}

          {active.length === 0 ? (
            <EmptyState title="No active team members" description="Add people in Team & roster first." />
          ) : (
            <div className="space-y-4">
              {/* Day overview: every status count is also a filter, next to a
                  search box — so "who is still unmarked?" is one click. */}
              <div className="rounded-xl border bg-card p-3 shadow-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(() => {
                    const counts = new Map<string, number>();
                    for (const e of visible) counts.set(statusOf(e.id), (counts.get(statusOf(e.id)) ?? 0) + 1);
                    const marked = visible.length - (counts.get("unmarked") ?? 0);
                    const offPlan = visible.filter((e) => matchOf(e.id)?.tone === "warn").length;
                    const chips: { key: AttendanceStatus | "unmarked" | "unsaved" | "offplan"; label: string; n: number; dot: string }[] = [
                      { key: "unmarked", label: "Unmarked", n: counts.get("unmarked") ?? 0, dot: "bg-slate-400" },
                      ...(["present", "late", "half_day", "leave", "week_off", "absent"] as const).map((k) => ({ key: k, label: ATTENDANCE_LABELS[k], n: counts.get(k) ?? 0, dot: STATUS_DOT[k] })),
                      ...(dirtyCount ? [{ key: "unsaved" as const, label: "Unsaved", n: dirtyCount, dot: "bg-primary" }] : []),
                      ...(planById.size ? [{ key: "offplan" as const, label: "Off plan", n: offPlan, dot: "bg-[#d03b3b]" }] : []),
                    ];
                    return (
                      <>
                        <div className="mr-2 flex items-center gap-2">
                          <div className="relative size-9">
                            <svg viewBox="0 0 36 36" className="size-9 -rotate-90" aria-hidden>
                              <circle cx="18" cy="18" r="15" fill="none" strokeWidth="4" className="stroke-muted" />
                              <circle cx="18" cy="18" r="15" fill="none" strokeWidth="4" strokeLinecap="round" className="stroke-primary transition-[stroke-dasharray]"
                                strokeDasharray={`${visible.length ? (marked / visible.length) * 94.25 : 0} 94.25`} />
                            </svg>
                          </div>
                          <div className="leading-tight">
                            <div className="text-sm font-bold tabular-nums">{marked}<span className="font-medium text-muted-foreground">/{visible.length}</span></div>
                            <div className="text-[10px] text-muted-foreground">marked</div>
                          </div>
                        </div>
                        {chips.map((c) => {
                          const on = statusFilter === c.key;
                          return (
                            <button key={c.key} type="button" aria-pressed={on} disabled={!c.n && !on}
                              onClick={() => setStatusFilter(on ? null : c.key)}
                              className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40",
                                on ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary/40" : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground")}>
                              <span className={cn("size-2 rounded-full", c.dot)} />
                              {c.label}
                              <span className="tabular-nums font-semibold text-foreground">{c.n}</span>
                            </button>
                          );
                        })}
                      </>
                    );
                  })()}
                </div>
              </div>

              <PlanStrip slug={slug} date={date} people={visible} planById={planById}
                statusOf={(id) => current(id)?.status} isPast={isPast}
                onShowOffPlan={() => setStatusFilter("offplan")} />

              {/* One legend instead of an ⓘ on every one of ~70 rows — folded
                  away by default so it doesn't push the roster down. */}
              {showLegend ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground">Reading a row:</span>
                <LegendItem label="Status">
                  <p>Present, Late or Half day from the times; On leave from approved leave. Ring = unsaved change; amber clock = awaiting senior review.</p>
                </LegendItem>
                {canMark ? (
                  <>
                    <LegendItem label="In / Out">
                      <p>Check-in and check-out times; everything else on the row unlocks once In is set. Half day is judged once Out is in.</p>
                    </LegendItem>
                    <LegendItem label="Break · Training · Other">
                      <p>Typed in hours (0.25 = 15 min). Break comes off Shift hours; Training counts towards Overtime; Other is recorded only.</p>
                    </LegendItem>
                    <LegendItem icon={GraduationCap} label="Full-day training">
                      <p>Whole day was training: Training fills itself as (Out − In − Break) and Other is set to 0.</p>
                    </LegendItem>
                    <LegendItem icon={ShieldCheck} label="Alert meter">
                      <p>Pre-shift alertness check: Pass (green) or Fail (red). Recorded only — a Fail doesn&rsquo;t block or alert.</p>
                    </LegendItem>
                    <LegendItem label="Breath">
                      <p>Pre-shift breathalyzer reading, 0 to 5. Recorded only — the app doesn&rsquo;t judge it or alert.</p>
                    </LegendItem>
                    <LegendItem icon={Timer} label="Shift hours">
                      <p>Calculated: (Out − In) − Break. Blank until Out is entered.</p>
                    </LegendItem>
                    <LegendItem label="Productive">
                      <p>Typed by hand, in hours — the day&rsquo;s productive time, excluding Training. Used for productive hours in reports.</p>
                    </LegendItem>
                    <LegendItem label="Overtime">
                      <p>Calculated: Productive + Training over {OVERTIME_AFTER_HOURS}h. E.g. 7h + 2h training = 1h overtime.</p>
                    </LegendItem>
                    <LegendItem label="Comments">
                      <p>A note for the day, up to 300 characters, once the row has a status. Approved leave fills in its type and reason.</p>
                    </LegendItem>
                  </>
                ) : null}
                <span className="basis-full pt-1">
                  Coloured edge = status at a glance · no check-in = unmarked · tinted row = unsaved change · <b>Ctrl+S</b> saves.
                </span>
              </div>
              ) : null}

              {filtering && !byShift.some(([, people]) => people.some(matches)) ? (
                <div className="rounded-xl border border-dashed px-6 py-10 text-center">
                  <p className="text-sm font-medium">No one matches{q ? ` “${query.trim()}”` : ""}{statusFilter ? ` with status ${statusFilter === "unmarked" ? "Unmarked" : statusFilter === "unsaved" ? "Unsaved" : statusFilter === "offplan" ? "Off plan" : ATTENDANCE_LABELS[statusFilter]}` : ""}.</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={() => { setQuery(""); setStatusFilter(null); }}>Clear filters</Button>
                </div>
              ) : null}

              {byShift.map(([shift, people], gi) => {
                const shown = people.filter(matches);
                if (filtering && !shown.length) return null;
                const isOpen = !collapsed.has(shift);
                const markedHere = people.filter((e) => current(e.id)).length;
                // Driving = on shift, not full-day training; training = the
                // "Full-day training" toggle. Worked hours sums each row's
                // calculated shift hours; overtime sums each row's overtime.
                const stats = people.reduce((acc, e) => {
                  const st = current(e.id);
                  if (!st?.checkIn) return acc;
                  if (st.fullDayTraining) acc.training++; else acc.driving++;
                  acc.hours += workedHours(st.checkIn, st.checkOut, st.breakMinutes ?? 0) ?? 0;
                  acc.overtime += rowOvertime(st) ?? 0;
                  return acc;
                }, { driving: 0, training: 0, hours: 0, overtime: 0 });
                return (
                <BlurFade key={shift} delay={gi * 0.06}>
                  <Card className="overflow-hidden py-0">
                    <div className={cn("flex items-center gap-2 bg-muted/40 px-4 py-2 text-sm font-bold text-primary", isOpen && "border-b")}>
                      {canMark ? (
                        <input
                          type="checkbox"
                          aria-label={`Select everyone on ${shiftLabel(shift)}`}
                          className="size-4 cursor-pointer accent-primary"
                          checked={shown.length > 0 && shown.every((e) => picked.has(e.id))}
                          ref={(el) => {
                            if (el) {
                              const n = shown.filter((e) => picked.has(e.id)).length;
                              el.indeterminate = n > 0 && n < shown.length;
                            }
                          }}
                          onChange={(ev) => setPicked((prev) => {
                            // Only the rows on screen — a filter never lets bulk
                            // marking reach someone you can't see.
                            const next = new Set(prev);
                            for (const e of shown) { if (ev.target.checked) next.add(e.id); else next.delete(e.id); }
                            return next;
                          })}
                        />
                      ) : null}
                      <button type="button" aria-expanded={isOpen}
                        onClick={() => setCollapsed((prev) => { const n = new Set(prev); if (n.has(shift)) n.delete(shift); else n.add(shift); return n; })}
                        className={cn("inline-flex shrink-0 items-center gap-1 rounded hover:underline", shift === OTHER_SHIFT && "text-amber-700 dark:text-amber-400")}>
                        <ChevronDown className={cn("size-4 transition-transform", !isOpen && "-rotate-90")} />
                        {shift === OTHER_SHIFT ? <AlertTriangle className="size-3.5" /> : null}{shiftLabel(shift)}
                      </button>
                      <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums",
                        markedHere === people.length ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
                        {markedHere}/{people.length} marked
                      </span>
                      <span className="text-muted-foreground/50">·</span>
                      <span className="text-xs font-medium text-foreground/80">{stats.driving} driving · {stats.training} training · {stats.hours.toFixed(1)}h worked{stats.overtime ? <span className="text-[#d03b3b]"> · {stats.overtime.toFixed(1)}h overtime</span> : null}</span>
                      {filtering ? <span className="ml-1 text-xs font-medium text-muted-foreground">showing {shown.length} of {people.length}</span> : null}
                      <InfoHint title={shiftLabel(shift)}>
                        <p>{people.length} active on {shift === OTHER_SHIFT ? "a shift that isn’t one of the project’s shifts — each row shows theirs" : shift}. Checked in split into driving vs Full-day training; h worked and overtime are summed shift hours and overtime.</p>
                      </InfoHint>
                    </div>
                    {isOpen ? (
                    <div className="divide-y">
                      {shown.map((e) => {
                        const st = current(e.id);
                        const dirty = draft[e.id] !== undefined;
                        const rowShift = workedHours(st?.checkIn, st?.checkOut, st?.breakMinutes ?? 0);
                        const rowOt = rowOvertime(st);
                        return (
                          <div key={e.id} id={`focus-${e.id}`}
                            className={cn("flex flex-wrap items-center gap-2 border-l-4 px-3 py-2 sm:px-4", STATUS_EDGE[st?.status ?? "unmarked"],
                              dirty && "bg-primary/[0.05]", focusId === e.id && FOCUS_RING)}>
                            <div className="flex min-w-0 items-center gap-2.5 sm:w-56 sm:shrink-0">
                              {canMark ? (
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${e.name}`}
                                  className="size-4 shrink-0 cursor-pointer accent-primary"
                                  checked={picked.has(e.id)}
                                  onChange={(ev) => setPicked((prev) => {
                                    const next = new Set(prev);
                                    if (ev.target.checked) next.add(e.id); else next.delete(e.id);
                                    return next;
                                  })}
                                />
                              ) : null}
                              <UserAvatar name={e.name} />
                              <div className="min-w-0">
                                <div className="truncate text-sm font-medium">{e.name}</div>
                                <div className="text-[11px] text-muted-foreground">{e.jobRole}{e.car ? ` · ${e.car}` : ""}{keyOf(e) === OTHER_SHIFT ? <span className="text-amber-700 dark:text-amber-400"> · {dayShiftOf(e) || "no shift"}</span> : null}</div>
                              </div>
                            </div>

                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                              <StatusBadge status={st?.status ?? "unmarked"} className={dirty ? "ring-2 ring-ring ring-offset-1" : ""} />
                              {planById.size ? <PlanChip plan={planById.get(e.id)} match={matchOf(e.id)} /> : null}
                              {!dirty && autoMarked.has(e.id) ? <AutoMark note={autoMarked.get(e.id)?.note} lines={autoMarked.get(e.id)?.lines} /> : null}
                              {!dirty && portalMarked.has(e.id) ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className={cn("inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px text-[10px] font-semibold",
                                      portalMarked.get(e.id)!.flagged
                                        ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                                        : "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300")}>
                                      {portalMarked.get(e.id)!.flagged ? <AlertTriangle className="size-2.5" /> : null} Portal
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    <span className="block">Checked in by the driver in the attendance portal</span>
                                    {portalMarked.get(e.id)!.items.map((l) => <span key={l.label} className="mt-1 block max-w-72 text-[11px]">{l.text}</span>)}
                                    {portalMarked.get(e.id)!.missing.length ? <span className="mt-1 block text-[11px] font-semibold">Missing: {portalMarked.get(e.id)!.missing.join(", ")}</span> : null}
                                  </TooltipContent>
                                </Tooltip>
                              ) : null}
                              {pendingReview.has(e.id) ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Clock3 className="size-3.5 shrink-0 text-amber-500" />
                                  </TooltipTrigger>
                                  <TooltipContent>Awaiting senior review</TooltipContent>
                                </Tooltip>
                              ) : null}
                              {!canMark && st?.notes ? <span className="truncate text-[11px] text-muted-foreground">“{st.notes}”</span> : null}
                            </div>

                            {canMark ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <TimeField label="In" value={st?.checkIn} onChange={(v) => setClock(e.id, { checkIn: v || undefined })} />
                                <TimeField label="Out" value={st?.checkOut} disabled={!st?.checkIn}
                                  onChange={(v) => setClock(e.id, { checkOut: v || undefined })} />
                                {MINUTE_FIELDS.map((f) => (
                                  <HoursField key={f.key} label={f.label} value={st?.[f.key]}
                                    disabled={!st?.checkIn || (f.key !== "breakMinutes" && !!st?.fullDayTraining)}
                                    onChange={(v) => setClock(e.id, { [f.key]: v })} />
                                ))}
                                {/* Icon toggle rather than a labeled checkbox — this repeats
                                    73 times down the page, so "Full-day training" spelled out
                                    on every row is what was pushing rows onto a second line. */}
                                <button type="button" disabled={!st?.checkIn}
                                  aria-label={`Full-day training for ${e.name}`} aria-pressed={!!st?.fullDayTraining}
                                  title="Whole day was training — Training fills itself from In/Out/Break."
                                  onClick={() => setClock(e.id, { fullDayTraining: !st?.fullDayTraining || undefined })}
                                  className={cn("flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md border",
                                    !st?.checkIn ? "opacity-50" : "press-scale",
                                    st?.fullDayTraining ? "border-primary/50 bg-primary/10 text-primary" : "bg-card text-muted-foreground")}>
                                  <GraduationCap className="size-4" />
                                </button>
                                {/* Cycles unset -> Pass -> Fail -> unset. Pre-shift safety
                                    checks, same "no check-in, no field" rule as everything
                                    else on the row. */}
                                <button type="button" disabled={!st?.checkIn}
                                  aria-label={`Alert meter for ${e.name}`}
                                  title={st?.alertMeter === "pass" ? "Alert meter: Pass — click to mark Fail"
                                    : st?.alertMeter === "fail" ? "Alert meter: Fail — click to clear"
                                    : "Alert meter — click to mark Pass"}
                                  onClick={() => setSafety(e.id, { alertMeter: st?.alertMeter === "pass" ? "fail" : st?.alertMeter === "fail" ? undefined : "pass" })}
                                  className={cn("flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md border",
                                    !st?.checkIn ? "opacity-50" : "press-scale",
                                    st?.alertMeter === "pass" ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                      : st?.alertMeter === "fail" ? "border-[#d03b3b]/50 bg-[#d03b3b]/10 text-[#d03b3b]"
                                      : "bg-card text-muted-foreground")}>
                                  <ShieldCheck className="size-4" />
                                </button>
                                <label className={cn("flex items-center gap-1 rounded-md border bg-card px-1.5 py-1", !st?.checkIn && "opacity-50")}
                                  title="Breathalyzer reading">
                                  <span className="text-[10px] font-medium text-muted-foreground">Breath</span>
                                  <input type="number" min={0} max={5} step={0.001} placeholder="0.000"
                                    aria-label={`Breathalyzer value for ${e.name}`}
                                    disabled={!st?.checkIn}
                                    value={st?.breathalyzerValue ?? ""}
                                    onChange={(ev) => setSafety(e.id, { breathalyzerValue: ev.target.value === "" ? undefined : Math.min(5, Math.max(0, Number(ev.target.value))) })}
                                    className="w-16 bg-transparent text-xs outline-none tabular-nums" />
                                </label>
                                {/* Calculated from the times as they're typed. */}
                                <div className={cn(
                                  "flex h-[30px] shrink-0 items-center gap-1 rounded-md border px-2 text-xs tabular-nums",
                                  rowShift === null ? "border-dashed text-muted-foreground/60" : "border-primary/40 bg-primary/10 font-semibold text-primary"
                                )}
                                  title="Shift hours = (check-out − check-in) − break. Calculated, not typed.">
                                  <Timer className="size-3" />
                                  {rowShift === null ? "—" : `${rowShift.toFixed(2)}h`}
                                  <span className="font-normal text-muted-foreground">shift</span>
                                </div>
                                <HoursField label="Productive"
                                  value={st?.productiveHours == null ? undefined : Math.round(st.productiveHours * 60)}
                                  disabled={!st?.checkIn}
                                  onChange={(v) => setClock(e.id, { productiveHours: v === undefined ? undefined : v / 60 })} />
                                <div className={cn(
                                  "flex h-[30px] shrink-0 items-center gap-1 rounded-md border px-2 text-xs tabular-nums",
                                  !rowOt ? "border-dashed text-muted-foreground/60" : "border-[#d03b3b]/40 bg-[#d03b3b]/10 font-semibold text-[#d03b3b]"
                                )}
                                  title={`Overtime = Productive + Training over ${OVERTIME_AFTER_HOURS}h. Calculated, not typed.`}>
                                  {rowOt ? `${rowOt.toFixed(2)}h` : "0h"}
                                  <span className="font-normal text-muted-foreground">OT</span>
                                </div>
                                <input
                                  type="text" maxLength={300} placeholder="Comments"
                                  value={st?.notes ?? ""}
                                  disabled={!st}
                                  onChange={(ev) => setNotes(e.id, ev.target.value)}
                                  className="h-[30px] w-40 rounded-md border bg-card px-2 text-xs outline-none placeholder:text-muted-foreground/60 disabled:opacity-50"
                                />
                              </div>
                            ) : null}
                            {!dirty && portalMarked.has(e.id) ? (
                              <PortalCheckLine check={portalMarked.get(e.id)!} className="basis-full sm:pl-[calc(14rem+0.5rem)]" />
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                    ) : null}
                  </Card>
                </BlurFade>
                );
              })}
              {/* Save stays in reach at the bottom of a long roster. */}
              {canMark && dirtyCount ? (
                <div className="sticky bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-card/95 px-4 py-2.5 shadow-lg backdrop-blur">
                  <span className="size-2 animate-pulse rounded-full bg-primary" aria-hidden />
                  <span className="text-sm font-semibold">{dirtyCount} unsaved change{dirtyCount === 1 ? "" : "s"}</span>
                  <span className="hidden text-xs text-muted-foreground sm:inline">for {fmtDate(date)} · Ctrl+S to save</span>
                  <div className="ml-auto flex items-center gap-2">
                    <Button variant="ghost" size="sm" onClick={discard} disabled={saving}><Undo2 className="size-4" /> Discard</Button>
                    <Button size="sm" className="press-scale" onClick={save} disabled={saving}>
                      {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                      {saving ? "Saving…" : "Save"}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The person's day in the Shift Roster Plan, tinted by how it compares with
 *  what was marked: neutral when it matches, red when it doesn't. */
function PlanChip({ plan, match }: { plan: PlanDay | undefined; match: PlanMatch | undefined }) {
  const warn = match?.tone === "warn";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
          !plan ? "border-dashed text-muted-foreground/70"
            : warn ? "border-[#d03b3b]/40 bg-[#d03b3b]/10 text-[#d03b3b]"
            : "bg-muted/40 text-muted-foreground"
        )}>
          {warn ? <AlertTriangle className="size-3" /> : <CalendarRange className="size-3" />}
          {plan ? planLabel(plan) : "Not in plan"}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {plan ? <>Shift Roster Plan: <b>{planLabel(plan)}</b>{match ? <> · {match.label}</> : null}</>
          : "This person has no day set in the Shift Roster Plan."}
      </TooltipContent>
    </Tooltip>
  );
}

/** Plan vs actual for the day, with the way back to the Shift Roster Plan. */
function PlanStrip({
  slug, date, people, planById, statusOf, isPast, onShowOffPlan,
}: {
  slug: string; date: string; people: EmployeeRow[]; planById: Map<string, PlanDay>;
  statusOf: (id: string) => string | undefined; isPast: boolean; onShowOffPlan: () => void;
}) {
  const monday = shiftDate(date, -weekdayIndex(date));
  const href = `/p/${slug}/shift-plan?from=${monday}`;
  const planned = people.filter((e) => planById.has(e.id));
  if (!planned.length) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
        <CalendarRange className="size-4 shrink-0" />
        <span>No Shift Roster Plan for {fmtDate(date)} — shifts come from Team &amp; Roster and Fill uses weekly patterns.</span>
        <Link href={href} className="ml-auto font-semibold text-primary underline-offset-2 hover:underline">Plan this week →</Link>
      </div>
    );
  }
  let rostered = 0, attended = 0, gaps = 0, offDays = 0, unplannedWork = 0;
  for (const e of planned) {
    const p = planById.get(e.id)!;
    const m = planVsActual(p, statusOf(e.id), isPast);
    if (p.kind === "work") { rostered++; if (m?.tone === "ok") attended++; else if (m?.tone === "warn") gaps++; }
    else { offDays++; if (m?.tone === "warn") unplannedWork++; }
  }
  const notPlanned = people.length - planned.length;
  const warns = gaps + unplannedWork;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border bg-card px-3 py-2 text-xs shadow-xs">
      <span className="flex items-center gap-1.5 font-semibold"><CalendarRange className="size-4 text-primary" /> Roster plan vs attendance</span>
      <span><b className="tabular-nums">{attended}/{rostered}</b> <span className="text-muted-foreground">rostered on shift</span></span>
      <span><b className="tabular-nums">{offDays}</b> <span className="text-muted-foreground">planned off / leave</span></span>
      {gaps ? <span className="text-[#d03b3b]"><b className="tabular-nums">{gaps}</b> rostered but not working</span> : null}
      {unplannedWork ? <span className="text-[#d03b3b]"><b className="tabular-nums">{unplannedWork}</b> working while planned off</span> : null}
      {notPlanned ? <span className="text-muted-foreground"><b className="tabular-nums">{notPlanned}</b> not in the plan</span> : null}
      <InfoHint title="Roster plan vs attendance">
        <p>Each person&rsquo;s day in the Shift Roster Plan (approved leave included) against what is marked here. Rows are grouped under the shift they are rostered on today, and late / half day is judged against it. <b>Fill from roster plan</b> marks unmarked people from it.</p>
      </InfoHint>
      <span className="ml-auto flex items-center gap-2">
        {warns ? <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onShowOffPlan}><AlertTriangle className="size-3.5" /> Show {warns} off plan</Button> : null}
        <Link href={href} className="font-semibold text-primary underline-offset-2 hover:underline">Open Shift Roster Plan →</Link>
      </span>
    </div>
  );
}

/** One entry of the row legend: optional icon, the label, its ⓘ. */
function LegendItem({
  icon: Icon, label, children,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      {Icon ? <Icon className="size-3.5" /> : null}
      {label}
      <InfoHint title={label}>{children}</InfoHint>
    </span>
  );
}

/** Labeled hours box for Break / Training / Other. */
/** Entered and shown in HOURS (1.5 = an hour and a half); stored in whole
 *  minutes, which is the exact unit — 0.25h is 15 minutes with no rounding
 *  drift, and it keeps every existing row and validator valid. */
function HoursField({
  label, value, onChange, disabled,
}: {
  label: string;
  /** Stored value, in minutes. */
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  disabled?: boolean;
}) {
  const asHours = value === undefined || value === null ? "" : String(Math.round((value / 60) * 100) / 100);
  return (
    <label className={cn("flex items-center gap-1 rounded-md border bg-card px-1.5 py-1", disabled && "opacity-50")}>
      <span className="text-[10px] font-medium text-muted-foreground">{label}</span>
      <input
        type="number" min={0} max={12} step={0.25} placeholder="0"
        value={asHours}
        disabled={disabled}
        onChange={(ev) => onChange(
          ev.target.value === ""
            ? undefined
            : Math.round(Math.min(12, Math.max(0, Number(ev.target.value))) * 60)
        )}
        className="w-12 bg-transparent text-xs outline-none tabular-nums"
      />
      <span className="text-[10px] text-muted-foreground">h</span>
    </label>
  );
}

/** Small labeled `<input type="time">` — the building block for Check In /
 *  Check Out. Native time input: no picker library, works on mobile, gives
 *  back "HH:mm" directly. */
function TimeField({
  label, value, onChange, disabled, compact,
}: {
  label: string;
  value: string | undefined;
  onChange: (v: string) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <label className={cn("flex items-center gap-1 rounded-md border bg-card px-1.5 py-1", disabled && "opacity-50")}>
      <span className="text-[10px] font-medium text-muted-foreground">{label}</span>
      <input
        type="time"
        value={value ?? ""}
        disabled={disabled}
        onChange={(ev) => onChange(ev.target.value)}
        className={cn("bg-transparent text-xs outline-none", compact ? "w-[68px]" : "w-[76px]")}
      />
    </label>
  );
}

/** Read-only date-range grid — employees × dates — with CSV export. Editing
 *  a specific day still happens in Day mode (switch the date picker there);
 *  this view is for reviewing and reporting a period at a glance. */
function AttendanceRangeView({ slug, active, shift, shiftName }: { slug: string; active: EmployeeRow[]; shift: string; shiftName: string }) {
  const focusId = useFocusRow();
  const [from, setFrom] = useState(shiftDate(todayLocal(), -6));
  const [to, setTo] = useState(todayLocal());
  const dates = useMemo(() => dateRange(from, to), [from, to]);
  const tooLong = dates.length > 31;
  const [xlsxBusy, setXlsxBusy] = useState(false);
  async function exportXlsx() {
    setXlsxBusy(true);
    await runReportDownload(slug, from, to, shift, shiftName);
    setXlsxBusy(false);
  }

  const { data, error, loading, fetching, refresh } = useApi<{
    attendance: { employeeId: string; date: string; status: AttendanceStatus }[];
    plan?: ({ employeeId: string; date: string } & PlanDay)[];
  }>(
    tooLong ? null : `/api/projects/${slug}/attendance?from=${from}&to=${to}`
  );

  const grid = useMemo(() => {
    const m = new Map<string, Map<string, AttendanceStatus>>();
    for (const a of data?.attendance ?? []) {
      if (!m.has(a.employeeId)) m.set(a.employeeId, new Map());
      m.get(a.employeeId)!.set(a.date, a.status);
    }
    return m;
  }, [data]);
  const planGrid = useMemo(() => {
    const m = new Map<string, PlanDay>();
    for (const p of data?.plan ?? []) m.set(`${p.employeeId}|${p.date}`, p);
    return m;
  }, [data]);
  const today = todayLocal();

  function exportCsv() {
    const rows = active.map((e) => {
      const row: Record<string, string> = { Name: e.name, Role: e.jobRole, Car: e.car };
      for (const d of dates) row[d] = grid.get(e.id)?.get(d) ? ATTENDANCE_LABELS[grid.get(e.id)!.get(d)!] : "";
      return row;
    });
    downloadCsv(`${slug}-attendance-${from}-to-${to}.csv`, rows);
    toast.success("Attendance CSV downloaded");
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="range-from">From</label>
          <input id="range-from" type="date" value={from} max={to}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
            className="block h-9 rounded-md border border-input bg-card px-3 text-sm shadow-xs" />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="range-to">To</label>
          <input id="range-to" type="date" value={to} min={from} max={todayLocal()}
            onChange={(e) => e.target.value && setTo(e.target.value)}
            className="block h-9 rounded-md border border-input bg-card px-3 text-sm shadow-xs" />
        </div>
        <Button onClick={exportXlsx} disabled={xlsxBusy || from > to || dates.length > 92}
          title="Shiftwise Excel: summary per day and shift, every record with all fields, one sheet per shift">
          {xlsxBusy ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />} Export Excel
        </Button>
        <Button variant="outline" onClick={exportCsv} disabled={!data}>
          <Download className="size-4" /> Export CSV
        </Button>
        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
          {fetching && data ? <Spinner label="Updating…" className="mr-2" /> : null}
          {dates.length} day{dates.length === 1 ? "" : "s"}
          <InfoHint title="Date range">
            <p>Days from From to To inclusive, up to 31. Each cell is the saved status; a dashed label is the Shift Roster Plan for a day with nothing recorded; a red ring means attendance differs from the plan; — means neither.</p>
          </InfoHint>
        </span>
      </div>

      {tooLong ? (
        <EmptyState title="Range too large" description="Choose a range of 31 days or fewer." />
      ) : loading ? (
        <PageSkeleton />
      ) : error ? (
        <LoadError message={error} onRetry={refresh} />
      ) : active.length === 0 ? (
        <EmptyState title="No active team members" description="Add people in Team & roster first." />
      ) : (
        <Card className="overflow-hidden py-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <thead>
                <tr className="border-b bg-muted/40">
                  <th className="sticky left-0 z-10 bg-muted/40 px-3 py-2 text-left font-semibold backdrop-blur">
                    Team member
                  </th>
                  {dates.map((d) => (
                    <th key={d} className="px-2 py-2 text-center text-[11px] font-semibold">
                      {fmtDate(d).replace(/ \d{4}$/, "")}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {active.map((e) => (
                  <tr key={e.id} id={`focus-${e.id}`}
                    className={cn("border-b last:border-0 hover:bg-muted/20", focusId === e.id && FOCUS_RING)}>
                    <td className="sticky left-0 z-10 bg-card px-3 py-1.5">
                      <div className="text-[13px] font-medium">{e.name}</div>
                      <div className="text-[10px] text-muted-foreground">{e.jobRole}</div>
                    </td>
                    {dates.map((d) => {
                      const status = grid.get(e.id)?.get(d);
                      const plan = planGrid.get(`${e.id}|${d}`);
                      const match = planVsActual(plan, status, d < today);
                      return (
                        <td key={d} className="px-1.5 py-1.5 text-center"
                          title={plan ? `Roster plan: ${planLabel(plan)}${match ? ` · ${match.label}` : ""}` : undefined}>
                          <span className={cn("inline-flex rounded-full", match?.tone === "warn" && "ring-2 ring-[#d03b3b]/70 ring-offset-1")}>
                            {status ? <StatusBadge status={status} className="scale-90" />
                              : plan ? <span className="rounded-full border border-dashed px-1.5 text-[10px] text-muted-foreground">{plan.kind === "work" ? "Rostered" : planLabel(plan)}</span>
                              : <span className="text-xs text-muted-foreground/40">—</span>}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
