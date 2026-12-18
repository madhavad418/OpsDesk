import { Types } from "mongoose";
import {
  Employee, LeaveRequest, Project, RosterDay,
  type IProject, type RosterPlanSettings, type RosterKind,
} from "./models";
import { dbConnect } from "./db";
import { todayStr } from "./compliance";
import {
  planRoster, personIssues, sortShifts, suggestDemand, overlapSets, dayRange, addDays, diffDays, mondayOf, weekdayIndex,
  DEFAULT_RULES, shiftIndex, type RosterCell, type PlanInput, type PlanRules, type RosterIssue,
} from "./roster-plan";

/** Persistence around the roster planner: who is in which planning group,
 *  what the group's shifts/demand/rules are, and reading/writing the
 *  RosterDay documents the planner produces or an import/manual edit fills. */

export const DEFAULT_SHIFTS = ["08:00-17:00", "11:00-20:00", "20:00-05:00", "23:00-08:00"];

export const groupKeyOf = (e: { jobRole: string; cohort?: string | null }) =>
  e.cohort ? `${e.jobRole} · ${e.cohort}` : e.jobRole;

export interface GroupSettings {
  shifts: string[];
  demand: Record<string, number>;
  relief: Set<string>;
  rideAlong: boolean;
  capBy?: string;
  fleetCap?: number;
  rules: PlanRules;
}

export function groupSettings(key: string, settings: RosterPlanSettings, headcount: number): GroupSettings {
  const g = settings.groups?.[key];
  const shifts = sortShifts(g?.shifts?.length ? g.shifts : DEFAULT_SHIFTS);
  return {
    shifts,
    demand: g?.demand && Object.keys(g.demand).length ? g.demand : suggestDemand(headcount, shifts),
    relief: new Set(g?.relief ?? []),
    rideAlong: !!g?.rideAlong,
    capBy: g?.capBy,
    fleetCap: g?.fleetCap ?? undefined,
    rules: { ...DEFAULT_RULES, ...(g?.rules ?? {}) },
  };
}

/* ------------------------------- loading -------------------------------- */

export interface RosterPersonView {
  id: string;
  name: string;
  ldap?: string;
  cohort?: string;
  jobRole: string;
  shiftTiming?: string;
  relief: boolean;
  /** The shift of the stint currently running (for the Fixed Shift column). */
  currentShift?: string;
  cells: Record<string, { kind: RosterKind; shift?: string; ot?: boolean; source: string }>;
  issues: RosterIssue[];
}

export interface RosterGroupView {
  key: string;
  shifts: string[];
  demand: Record<string, number>;
  relief: string[];
  rideAlong: boolean;
  capBy?: string;
  fleetCap?: number;
  rules: PlanRules;
  people: RosterPersonView[];
  coverage: { date: string; shift: string; need: number; have: number }[];
}

export interface RosterContext {
  from: string;
  to: string;
  groups: RosterGroupView[];
  settings: RosterPlanSettings;
  closed: string[];
}

const HISTORY_DAYS = 28;

async function loadRaw(projectId: Types.ObjectId, from: string, to: string) {
  await dbConnect();
  const histFrom = addDays(from, -HISTORY_DAYS);
  const [employees, rosterDays, leaves] = await Promise.all([
    Employee.find({ projectId, status: "active" }).sort({ name: 1 }).lean(),
    RosterDay.find({ projectId, date: { $gte: histFrom, $lte: to } }).lean(),
    LeaveRequest.find({ projectId, status: "approved", startDate: { $lte: to }, endDate: { $gte: histFrom } })
      .select("employeeId startDate endDate type categoryName").lean(),
  ]);
  return { employees, rosterDays, leaves };
}

/** Leave dates per person, with the workbook kind (sick vs vacation). */
export function leaveMap(leaves: { employeeId: Types.ObjectId; startDate: string; endDate: string; type?: string; categoryName?: string }[]) {
  const out = new Map<string, Map<string, "vacation" | "sick">>();
  for (const l of leaves) {
    const label = `${l.categoryName ?? ""} ${l.type ?? ""}`.toLowerCase();
    const kind = /sick|baja|médic|medic/.test(label) ? "sick" : "vacation";
    const mine = out.get(l.employeeId.toString()) ?? new Map();
    for (const d of dayRange(l.startDate, l.endDate)) mine.set(d, kind);
    out.set(l.employeeId.toString(), mine);
  }
  return out;
}

export async function loadRosterContext(project: IProject, from: string, to: string): Promise<RosterContext> {
  const { employees, rosterDays, leaves } = await loadRaw(project._id, from, to);
  const settings = project.rosterPlan ?? {};
  const byPerson = new Map<string, Map<string, RosterCell & { source?: string }>>();
  for (const r of rosterDays) {
    const k = r.employeeId.toString();
    const mine = byPerson.get(k) ?? new Map();
    mine.set(r.date, { kind: r.kind, shift: r.shift, ot: r.ot, source: r.source });
    byPerson.set(k, mine);
  }
  const leaveByPerson = leaveMap(leaves);

  const byGroup = new Map<string, typeof employees>();
  for (const e of employees) {
    const key = groupKeyOf(e);
    byGroup.set(key, [...(byGroup.get(key) ?? []), e]);
  }

  const need = (key: string, gs: GroupSettings, date: string, shift: string): number => {
    if ((settings.closed ?? []).includes(date)) return 0;
    const o = (settings.demandOverrides ?? []).filter((x) => x.group === key && x.shift === shift && x.from <= date && x.to >= date).pop();
    return o ? o.count : gs.demand[shift] ?? 0;
  };

  const days = dayRange(from, to);
  const groups: RosterGroupView[] = [...byGroup.entries()].map(([key, members]) => {
    const gs = groupSettings(key, settings, members.filter((m) => !settings.groups?.[key]?.relief?.includes(m._id.toString())).length);
    // Ride-along targets cannot exceed the number of drivers actually on that
    // shift: one trainee per working driver. Use the driver rows as the cap so
    // the coverage row reports the real target instead of a flat 6/shift.
    let capInfo: { map: Map<string, Map<string, number>>; shifts: string[] } | undefined;
    if (gs.rideAlong && gs.capBy) {
      const capMembers = byGroup.get(gs.capBy) ?? [];
      const capShifts = groupSettings(gs.capBy, settings, capMembers.length).shifts;
      const map = new Map<string, Map<string, number>>();
      for (const m of capMembers) {
        const cells = byPerson.get(m._id.toString());
        if (!cells) continue;
        for (const d of days) {
          const c = cells.get(d);
          if (c?.kind !== "work" || !c.shift) continue;
          const s = capShifts[shiftIndex(capShifts, c.shift)];
          if (!s) continue;
          const day = map.get(d) ?? new Map<string, number>();
          day.set(s, (day.get(s) ?? 0) + 1);
          map.set(d, day);
        }
      }
      capInfo = { map, shifts: capShifts };
    }
    const needFor = (date: string, shift: string): number => {
      const base = need(key, gs, date, shift);
      if (!capInfo) return base;
      const capShift = capInfo.shifts[shiftIndex(capInfo.shifts, shift)];
      const cap = capShift ? capInfo.map.get(date)?.get(capShift) ?? 0 : 0;
      return Math.min(base, cap);
    };
    const people: RosterPersonView[] = members.map((e) => {
      const id = e._id.toString();
      const cellsMap = byPerson.get(id) ?? new Map();
      const cells: RosterPersonView["cells"] = {};
      for (const d of days) {
        let c = cellsMap.get(d);
        const leave = leaveByPerson.get(id)?.get(d);
        if (leave && (!c || c.kind === "off" || c.kind === "work")) {
          c = { kind: leave, source: c?.source ?? "leave" };
        }
        if (c) cells[d] = { kind: c.kind as RosterKind, shift: c.shift, ot: c.ot, source: c.source ?? "auto" };
      }
      const hist = dayRange(addDays(from, -14), addDays(from, -1)).map((d) => cellsMap.get(d));
      const recent = days.map((d) => cellsMap.get(d)).filter((c) => c?.kind === "work");
      const count = new Map<string, number>();
      for (const c of recent) count.set(c!.shift!, (count.get(c!.shift!) ?? 0) + 1);
      let currentShift: string | undefined;
      for (const [s, n] of count) if (!currentShift || n > count.get(currentShift)!) currentShift = s;
      if (!currentShift) {
        const last = [...hist].reverse().find((c) => c?.kind === "work");
        currentShift = last?.shift;
      }
      return {
        id, name: e.name, ldap: e.ldap, cohort: e.cohort, jobRole: e.jobRole,
        shiftTiming: e.shiftTiming, relief: gs.relief.has(id), currentShift, cells,
        issues: personIssues((d) => cellsMap.get(d), from, to, gs.rules, gs.shifts),
      };
    });
    // A day nobody in the group has an entry for is simply not planned yet:
    // it needs nothing, so it does not count as a gap.
    const planned = new Set<string>();
    for (const p of people) for (const d of Object.keys(p.cells)) planned.add(d);
    const coverage = days.flatMap((date) => gs.shifts.map((shift) => ({
      date, shift,
      need: planned.has(date) ? needFor(date, shift) : 0,
      have: people.reduce((n, p) => {
        const c = p.cells[date];
        return c && c.kind === "work" && (c.shift ? shiftIndex(gs.shifts, c.shift) : -1) === shiftIndex(gs.shifts, shift) ? n + 1 : n;
      }, 0),
    })));
    return {
      key, shifts: gs.shifts, demand: gs.demand, relief: [...gs.relief],
      rideAlong: gs.rideAlong, capBy: gs.capBy, fleetCap: gs.fleetCap, rules: gs.rules, people, coverage,
    };
  });
  // Drivers before ride-along (the cap reads the drivers' headcount), rest by name.
  groups.sort((a, b) => Number(a.rideAlong) - Number(b.rideAlong) || a.key.localeCompare(b.key));
  return { from, to, groups, settings, closed: settings.closed ?? [] };
}

/* ------------------------------ generating ------------------------------ */

export interface GenerateResult {
  group: string;
  batchId: string;
  from: string; to: string;
  updated: number;
  needed: number; filled: number;
  coverage: { date: string; shift: string; need: number; have: number }[];
  issues: { person: string; personName: string; issue: RosterIssue }[];
  /** Dry runs only: the planned days per person, since nothing was saved. */
  cells?: Record<string, Record<string, RosterCell>>;
}

export interface GenerateOptions {
  /** Plan exactly these dates instead of whole weeks from `fromDate`. Weeks are
   *  planned from the first Monday in the range, the days before it follow the
   *  same rhythm, and nothing outside the range is written. */
  range?: { from: string; to: string };
  /** How many weeks the planner looks ahead when choosing who starts on which
   *  shift (never fewer than the dates being written). A full S1..Sn cycle
   *  keeps the later stints covered as well as the first. */
  horizonWeeks?: number;
  /** Work the plan out and report it without saving anything. */
  dryRun?: boolean;
  /** Plan as if nothing were on file (a preview of a clean rebuild). */
  ignoreExisting?: boolean;
}

export async function generateRosterPlan(
  project: IProject,
  groupKey: string,
  fromDate: string,
  weeks: number,
  mode: "fresh" | "repair",
  actor: { id: string },
  opts: GenerateOptions = {}
): Promise<GenerateResult> {
  const range = opts.range;
  if (range && range.to < range.from) throw new Error("The range ends before it starts");
  // The planner works in whole Mon..Sun weeks. `monday` is where they start;
  // `lead` is how many days before it the range begins.
  let monday = mondayOf(fromDate);
  let lead = 0;
  let planWeeks = weeks;
  if (range) {
    monday = weekdayIndex(range.from) === 0 ? range.from : addDays(mondayOf(range.from), 7);
    if (range.to < monday) monday = mondayOf(range.from); // the whole range sits inside one week
    lead = Math.max(0, diffDays(monday, range.from));
    planWeeks = Math.max(1, Math.ceil((diffDays(range.to, monday) + 1) / 7));
  }
  const writeFrom = range?.from ?? monday;
  const writeTo = range?.to ?? addDays(monday, planWeeks * 7 - 1);
  planWeeks = Math.min(26, Math.max(planWeeks, opts.horizonWeeks ?? 0));
  const from = addDays(monday, -lead);
  const to = addDays(monday, planWeeks * 7 - 1);
  const { employees, rosterDays, leaves } = await loadRaw(project._id, from, to);
  const settings = project.rosterPlan ?? {};
  const members = employees.filter((e) => groupKeyOf(e) === groupKey);
  if (!members.length) throw new Error(`No active team members in group "${groupKey}"`);
  const gs = groupSettings(groupKey, settings, members.filter((m) => !settings.groups?.[groupKey]?.relief?.includes(m._id.toString())).length);
  const ids = new Set(members.map((m) => m._id.toString()));

  const existing = new Map<string, Map<string, RosterCell>>();
  for (const r of opts.ignoreExisting ? [] : rosterDays) {
    const k = r.employeeId.toString();
    if (!ids.has(k)) continue;
    const mine = existing.get(k) ?? new Map();
    mine.set(r.date, { kind: r.kind, shift: r.shift, ot: r.ot });
    existing.set(k, mine);
  }
  const leaveByPerson = leaveMap(leaves);
  const unavailable = new Map<string, Set<string>>();
  const leave = new Map<string, Set<string>>();
  for (const [id, days] of leaveByPerson) {
    if (!ids.has(id)) continue;
    unavailable.set(id, new Set(days.keys()));
    leave.set(id, new Set(days.keys()));
  }
  for (const pin of settings.pins ?? []) {
    if (pin.type !== "off" || !ids.has(pin.employeeId)) continue;
    const mine = unavailable.get(pin.employeeId) ?? new Set();
    for (const d of dayRange(pin.from, pin.to)) mine.add(d);
    unavailable.set(pin.employeeId, mine);
  }

  // Ride-along supervision: never more trainees on a shift/day than the
  // driver group has planned there. Days without a driver plan keep the plain
  // demand so the group can still be planned on its own.
  let cap: Map<string, Map<string, number>> | undefined;
  if (gs.rideAlong && gs.capBy) {
    const capMembers = employees.filter((e) => groupKeyOf(e) === gs.capBy);
    if (capMembers.length) {
      const capIds = new Set(capMembers.map((m) => m._id.toString()));
      const capShifts = groupSettings(gs.capBy, settings, capMembers.length).shifts;
      const have = new Map<string, Map<string, number>>();
      for (const r of opts.ignoreExisting ? [] : rosterDays) {
        const k = r.employeeId.toString();
        if (!capIds.has(k) || r.kind !== "work" || !r.shift) continue;
        const day = have.get(r.date) ?? new Map();
        const s = capShifts[shiftIndex(capShifts, r.shift)];
        if (s) day.set(s, (day.get(s) ?? 0) + 1);
        have.set(r.date, day);
      }
      if (have.size) {
        cap = new Map();
        for (const d of dayRange(from, to)) {
          const day = have.get(d);
          if (day) cap.set(d, new Map(gs.shifts.map((s) => [s, day.get(s) ?? 0])));
        }
      }
    }
  }

  const input: PlanInput = {
    from: monday, weeks: planWeeks, leadDays: lead, shifts: gs.shifts, demand: gs.demand,
    people: members.map((m) => m._id.toString()),
    rules: gs.rules, mode, existing, unavailable, leave,
    closed: new Set(settings.closed ?? []),
    pins: (settings.pins ?? [])
      .filter((x) => ids.has(x.employeeId) && x.type !== "off" && x.shift)
      .map((x) => ({ personId: x.employeeId, type: x.type as "shift" | "avoid", from: x.from, to: x.to, shift: x.shift! })),
    demandOverrides: (settings.demandOverrides ?? []).filter((x) => x.group === groupKey),
    relief: gs.relief, cap,
    caps: gs.fleetCap ? overlapSets(gs.shifts).map((set) => ({ shifts: set, max: gs.fleetCap! })) : undefined,
  };

  const result = planRoster(input);
  const batchId = `${todayStr()}-${Math.random().toString(36).slice(2, 10)}`;
  const nameById = new Map(members.map((m) => [m._id.toString(), m.name]));

  const inWindow = (date: string) => date >= writeFrom && date <= writeTo;
  const ops = members.flatMap((m) => {
    const id = m._id.toString();
    const cells = result.cells.get(id) ?? new Map();
    return [...cells.entries()].filter(([date]) => inWindow(date)).map(([date, cell]) => {
      let kind: RosterKind = cell.kind as RosterKind;
      if (kind === "off" || kind === "work") {
        const leaveKind = leaveByPerson.get(id)?.get(date);
        if (leaveKind) kind = leaveKind;
      }
      return {
        updateOne: {
          filter: { projectId: project._id, employeeId: m._id, date },
          update: { $set: {
            kind,
            shift: kind === "work" ? cell.shift : undefined,
            ot: kind === "work" ? !!cell.ot : false,
            source: "auto" as const, batchId, updatedBy: new Types.ObjectId(actor.id),
          } },
          upsert: true,
        },
      };
    });
  });
  if (ops.length && !opts.dryRun) await RosterDay.bulkWrite(ops as never);

  // Judge what is (or would be) on file: the planned days inside the window,
  // and whatever already surrounds them.
  const issues = members.flatMap((m) => {
    const id = m._id.toString();
    const cells = result.cells.get(id) ?? new Map();
    const get = (d: string) => (inWindow(d) ? cells.get(d) : existing.get(id)?.get(d));
    return personIssues(get, writeFrom, writeTo, gs.rules, gs.shifts)
      .map((issue) => ({ person: id, personName: nameById.get(id) ?? "", issue }));
  });

  const coverage = result.coverage.filter((c) => inWindow(c.date));
  const planned: Record<string, Record<string, RosterCell>> = {};
  if (opts.dryRun) {
    for (const m of members) {
      const id = m._id.toString();
      planned[id] = Object.fromEntries([...(result.cells.get(id) ?? new Map<string, RosterCell>()).entries()].filter(([date]) => inWindow(date)));
    }
  }

  return {
    group: groupKey, batchId, from: writeFrom, to: writeTo, updated: ops.length,
    needed: coverage.reduce((n, c) => n + c.need, 0),
    filled: coverage.reduce((n, c) => n + Math.min(c.need, c.have), 0),
    coverage, issues,
    ...(opts.dryRun ? { cells: planned } : {}),
  };
}

/** Generate every group, drivers before ride-along so the supervision cap
 *  reads a fresh driver plan. */
export async function generateAllGroups(
  project: IProject, fromDate: string, weeks: number, mode: "fresh" | "repair", actor: { id: string },
  opts: GenerateOptions = {}
): Promise<GenerateResult[]> {
  await dbConnect();
  const employees = await Employee.find({ projectId: project._id, status: "active" }).select("jobRole cohort").lean();
  const keys = [...new Set(employees.map(groupKeyOf))];
  const settings = project.rosterPlan ?? {};
  keys.sort((a, b) => Number(!!settings.groups?.[a]?.rideAlong) - Number(!!settings.groups?.[b]?.rideAlong));
  const out: GenerateResult[] = [];
  for (const key of keys) {
    // Reload the project each round so the cap sees the previous round's writes.
    const fresh = await Project.findById(project._id).lean();
    out.push(await generateRosterPlan(fresh ?? project, key, fromDate, weeks, mode, actor, opts));
  }
  return out;
}

/* ------------------------------ manual edits ---------------------------- */

export interface CellEdit { employeeId: string; date: string; kind: RosterKind | null; shift?: string; ot?: boolean }

export async function saveRosterCells(project: IProject, edits: CellEdit[], actor: { id: string }): Promise<{ updated: number; deleted: number }> {
  await dbConnect();
  const batchId = `${todayStr()}-${Math.random().toString(36).slice(2, 10)}`;
  let updated = 0, deleted = 0;
  const ops = edits.map((e) => {
    if (e.kind === null) {
      deleted++;
      return { deleteOne: { filter: { projectId: project._id, employeeId: new Types.ObjectId(e.employeeId), date: e.date } } };
    }
    updated++;
    return {
      updateOne: {
        filter: { projectId: project._id, employeeId: new Types.ObjectId(e.employeeId), date: e.date },
        update: { $set: {
          kind: e.kind, shift: e.kind === "work" ? e.shift : undefined, ot: e.kind === "work" ? !!e.ot : false,
          source: "manual" as const, batchId, updatedBy: new Types.ObjectId(actor.id),
        } },
        upsert: true,
      },
    };
  });
  if (ops.length) await RosterDay.bulkWrite(ops as never);
  return { updated, deleted };
}

/* -------------------------------- settings ------------------------------ */

export async function saveRosterSettings(project: IProject, patch: RosterPlanSettings, actorName: string): Promise<RosterPlanSettings> {
  await dbConnect();
  const cur = project.rosterPlan ?? {};
  // A group's settings are replaced as a whole, except the fleet limit, which
  // the settings screen may not send: it survives unless set again.
  const patched = Object.fromEntries(Object.entries(patch.groups ?? {}).map(([key, g]) => {
    const kept = cur.groups?.[key]?.fleetCap;
    return [key, g.fleetCap === undefined && kept !== undefined ? { ...g, fleetCap: kept } : g];
  }));
  const next: RosterPlanSettings = {
    groups: { ...(cur.groups ?? {}), ...patched },
    closed: patch.closed ?? cur.closed ?? [],
    pins: patch.pins ?? cur.pins ?? [],
    demandOverrides: patch.demandOverrides ?? cur.demandOverrides ?? [],
  };
  // Drop relief ids that no longer belong to the group; keep settings tidy.
  for (const [key, g] of Object.entries(next.groups ?? {})) {
    if (g.relief?.length) {
      const members = await Employee.find({ projectId: project._id, status: "active" })
        .select("jobRole cohort").lean();
      const inGroup = new Set(members.filter((m) => groupKeyOf(m) === key).map((m) => m._id.toString()));
      g.relief = g.relief.filter((id) => inGroup.has(id));
    }
  }
  void actorName;
  await Project.updateOne({ _id: project._id }, { $set: { rosterPlan: next } });
  return next;
}
