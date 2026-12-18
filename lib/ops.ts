import {
  Employee, Attendance, TeamShift, Vehicle, Incident, AuditLog, LeaveRequest, AlertState,
  type IProject,
} from "./models";
import { addDays, diffDays, todayStr } from "./compliance";
import { parseShiftRange, productiveOf, normalizeShift } from "./shift";
import { LEAVE_CAP_PERCENT } from "./constants";
import { loadReadiness } from "./readiness-load";
import {
  readinessPct, ragForReadiness, rosterExceptions as engineExceptions,
  type Blocker, type TeamShiftReadiness,
} from "./readiness";

/** The operations control tower — DataSheet.xlsx "Dashboard Wireframe" and
 *  "KPI Specification", computed from the readiness engine.
 *
 *  Nothing here averages component percentages. Readiness is the share of
 *  planned team-shifts the engine passed; confidence is the same over the
 *  next seven days; every red figure carries the blockers behind it. When
 *  nothing is planned the answer is null, which the board renders as "No
 *  planned operation" — never 0% and never red. */

const ON_SHIFT = new Set(["present", "late", "half_day"]);
/** Marked statuses that mean "not expected at work that day". */
const OFF_DUTY = new Set(["week_off", "leave"]);
export type ShiftPersonStatus = "present" | "late" | "half_day" | "absent" | "unmarked" | "week_off" | "leave";
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
type RAG = "GREEN" | "AMBER" | "RED" | "NONE";
const bands = (p: number | null, g = 95, a = 90): RAG => (p === null ? "NONE" : p >= g ? "GREEN" : p >= a ? "AMBER" : "RED");

const LOST_META: Record<string, { label: string; owner: string; action: string }> = {
  employee_absence: { label: "Employee absence", owner: "Ops/HR", action: "Reserve coverage" },
  vehicle_maintenance: { label: "Vehicle maintenance", owner: "Fleet", action: "Repair / swap" },
  client_issue: { label: "Client issue", owner: "Client/Ops", action: "Track separately" },
  training: { label: "Training", owner: "Training", action: "—" },
  other: { label: "Other", owner: "Ops", action: "—" },
  unclassified: { label: "Not closed / no reason", owner: "Ops", action: "Close the shift with a reason code" },
};

/** @param dateOverride Review a past day instead of today — everything below
 *  (readiness, attendance, compliance, leave, the lot) is recomputed as of
 *  that date. Future dates are clamped back to today: this reports on what
 *  happened, planning ahead is the Auto-Assign Shift Plan page's job. */
/** @param leaveRange Redraws only the Leave Capacity panel over from..to
 *  (inclusive, caller-validated); risk and headline logic keep the default
 *  this-week-and-next window. */
export async function computeOps(project: IProject, dateOverride?: string, leaveRange?: { from: string; to: string }) {
  const realToday = todayStr();
  const today = dateOverride && dateOverride <= realToday ? dateOverride : realToday;
  const isHistorical = today !== realToday;
  const yesterday = addDays(today, -1);
  const tomorrow = addDays(today, 1);
  const weekAgo = addDays(today, -6);
  const in6 = addDays(today, 6);
  const in30 = addDays(today, 30);
  // Monday of the current week — the leave chart shows the whole week, so
  // leave that ended before today must still be loaded.
  const weekStart = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));

  // One engine load covers today through +6: readiness, confidence, next
  // shift, exceptions and leave role-minimums all read from it.
  const in14 = addDays(today, 14);
  const [bundle, attYesterday, attWeek, pastShifts, incidents, recentAudit, leaves30, vehicleDocs, alertStates, bundleYesterday] = await Promise.all([
    loadReadiness(project, today, in6),
    Attendance.find({ projectId: project._id, date: yesterday }).select("employeeId status").lean(),
    Attendance.find({ projectId: project._id, date: { $gte: weekAgo, $lte: today } }).lean(),
    TeamShift.find({ projectId: project._id, planned: true, date: { $gte: addDays(today, -30), $lt: today } }).lean(),
    Incident.find({ projectId: project._id }).sort({ occurredOn: -1 }).lean(),
    AuditLog.find({ projectId: project._id, action: { $not: /^(auth|alert)\./ } }).sort({ createdAt: -1 }).limit(12).lean(),
    LeaveRequest.find({
      projectId: project._id, status: "approved",
      startDate: { $lte: leaveRange && leaveRange.to > in30 ? leaveRange.to : in30 },
      endDate: { $gte: leaveRange && leaveRange.from < weekStart ? leaveRange.from : weekStart },
    })
      .select("employeeId startDate endDate type categoryName").lean(),
    Vehicle.find({ projectId: project._id, nextServiceOn: { $exists: true, $ne: "" } }).select("code nextServiceOn status").lean(),
    AlertState.find({ projectId: project._id }).sort({ updatedAt: -1 }).limit(200).lean(),
    loadReadiness(project, yesterday, yesterday),
  ]);
  const { ctx, results, employees, vehicles } = bundle;
  // Reviewing a past day: it has fully elapsed regardless of the real clock,
  // so every one of its shifts reads as started/ended and "next shift" rolls
  // naturally to the day after it (see the "next shift" section below).
  const nowHour = isHistorical ? 24 : ctx.nowHour;
  const activeList = [...employees.values()];
  const activeHc = activeList.length;
  const shifts = project.shiftTemplates.length
    ? project.shiftTemplates
    : [...new Set([...bundle.teamShifts.map((t) => t.shift)])];
  const onLeaveOn = (date: string) =>
    new Set(leaves30.filter((l) => l.startDate <= date && l.endDate >= date).map((l) => l.employeeId.toString()));
  const offToday = onLeaveOn(today);
  const empDoc = new Map((await Employee.find({ projectId: project._id, status: "active" }).select("jobRole shiftTiming cohort car").lean())
    .map((e) => [e._id.toString(), e]));
  /** Roster shift in canonical form — the roster spells one shift several ways. */
  const shiftOf = (id: string) => normalizeShift(empDoc.get(id)?.shiftTiming);

  // ---- today's plan ----------------------------------------------------------
  const todays = results.filter((r) => r.date === today);
  const hasPlan = todays.length > 0;
  const byShiftToday = (shift: string) => todays.filter((r) => r.shift === shift);
  const tsById = new Map(bundle.teamShifts.map((t) => [t._id.toString(), t]));
  const crewOf = (rs: TeamShiftReadiness[]) =>
    [...new Set(rs.flatMap((r) => tsById.get(r.teamShiftId)?.crew.map((c) => c.employeeId.toString()) ?? []))];

  // ---- attendance (KPI-003): scheduled = rostered on the plan, else the roster ---
  // Not scheduled: approved leave, or marked Week off / On leave for the day
  // (a rest day is not an absence — counting it made attendance look far worse).
  const offDutyToday = (id: string) => offToday.has(id) || OFF_DUTY.has(ctx.attendance(id, today) ?? "");
  const scheduledIds = activeList.filter((e) => !offDutyToday(e.id)).map((e) => e.id);
  const crewIds = crewOf(todays);
  const crewPresent = crewIds.filter((id) => ON_SHIFT.has(ctx.attendance(id, today) ?? "")).length;
  const presentIds = scheduledIds.filter((id) => ON_SHIFT.has(ctx.attendance(id, today) ?? ""));
  const presentYesterday = attYesterday.filter((a) => ON_SHIFT.has(a.status)).length;
  const attendanceRecorded = attWeek.some((a) => a.date === today);

  // ---- compliance readiness (KPI-004): role-aware, fully valid today -------------
  const mandatory = ctx.controls.filter((c) => c.category === "compliance" && !c.adHoc);
  const requiresCompliance = activeList.filter((e) => mandatory.some((c) => !c.appliesToRoles.length || c.appliesToRoles.includes(e.role)));
  const isCompliantOn = (id: string, role: string, date: string) =>
    mandatory.every((c) => {
      if (c.appliesToRoles.length && !c.appliesToRoles.includes(role)) return true;
      const s = ctx.cellStatus(c.id, id, date);
      return s === undefined || s === "valid" || s === "due_soon" || s === "not_applicable";
    });
  const trainingControls = ctx.controls.filter((c) => c.category === "training");
  const isTrainedOn = (id: string, role: string, date: string) =>
    trainingControls.every((c) => {
      if (c.appliesToRoles.length && !c.appliesToRoles.includes(role)) return true;
      const s = ctx.cellStatus(c.id, id, date);
      return s === undefined || s === "valid" || s === "due_soon" || s === "not_applicable";
    });
  const compliantCount = requiresCompliance.filter((e) => isCompliantOn(e.id, e.role, today)).length;

  // ---- fleet (KPI-005) ----------------------------------------------------------
  const live = [...vehicles.values()].filter((v) => v.status !== "retired");
  const operational = live.filter((v) => v.status === "operational" && !v.safetyHold);
  const vTargets = project.vehicleTargets ?? {};
  const fleetRequired = hasPlan ? todays.length : Object.values(vTargets).reduce((a, b) => a + b, 0) || live.length;

  // ---- next shift ---------------------------------------------------------------
  const ordered = shifts.map((s) => ({ shift: s, start: parseShiftRange(s)?.startHour ?? 0 })).sort((a, b) => a.start - b.start);
  const upcoming = ordered.find((s) => s.start > nowHour);
  const nextDef = upcoming ?? ordered[0];
  const nextDate = upcoming ? today : tomorrow;
  const nextResults = nextDef ? results.filter((r) => r.date === nextDate && r.shift === nextDef.shift) : [];
  const required = ctx.requiredRoles;

  let nextShift: null | {
    shift: string; date: string; planned: number; ready: number; source: "plan" | "roster";
    requirements: { name: string; needed: number; ready: number; gap: number; severity: RAG; drilldown: string }[];
    blockers: Blocker[]; risks: Blocker[];
  } = null;
  if (nextDef) {
    const offNext = onLeaveOn(nextDate);
    const requirements: { name: string; needed: number; ready: number; gap: number; severity: RAG; drilldown: string }[] = [];
    const names = (bs: Blocker[]) => [...new Set(bs.map((b) => `${b.entityName} – ${b.reason}`))].slice(0, 3).join("; ") || "None";
    if (nextResults.length) {
      const bl = nextResults.flatMap((r) => r.blockers);
      for (const r of required) {
        const needed = nextResults.length * r.count;
        const assigned = nextResults.reduce((n, x) => n + (tsById.get(x.teamShiftId)?.crew.filter((c) => c.role === r.role).length ?? 0), 0);
        const crewBl = bl.filter((b) => b.type === "crew" || b.type === "roster" || b.type === "attendance" || b.type === "employee_block");
        const ready = Math.min(assigned, needed) - Math.min(needed, new Set(crewBl.filter((b) => b.entityType === "employee").map((b) => b.entityId)).size);
        requirements.push({ name: `${r.role}s`, needed, ready: Math.max(0, ready), gap: Math.max(0, needed - Math.max(0, ready)), severity: needed - ready > 0 ? "RED" : "GREEN", drilldown: names(crewBl) });
      }
      const vBl = bl.filter((b) => b.type === "vehicle" || b.type === "vehicle_status" || b.type === "safety_hold");
      // Cars are optional on a team — only teams that have one need it ready.
      const withCar = nextResults.filter((x) => tsById.get(x.teamShiftId)?.vehicleId);
      const vReady = withCar.filter((x) => x.vehicle_ready && x.safety_ready).length;
      requirements.push({ name: "Vehicles", needed: withCar.length, ready: vReady, gap: withCar.length - vReady, severity: vReady < withCar.length ? "RED" : "GREEN", drilldown: names(vBl) });
      const cBl = bl.filter((b) => b.type === "compliance");
      const cReady = nextResults.filter((x) => x.compliance_ready).length;
      requirements.push({ name: "Compliance-qualified", needed: nextResults.length, ready: cReady, gap: nextResults.length - cReady, severity: cReady < nextResults.length ? "RED" : "GREEN", drilldown: names(cBl) });
      if (trainingControls.length) {
        const tBl = bl.filter((b) => b.type === "training");
        const tReady = nextResults.filter((x) => x.training_ready).length;
        requirements.push({ name: "Training-qualified", needed: nextResults.length, ready: tReady, gap: nextResults.length - tReady, severity: tReady < nextResults.length ? "RED" : "GREEN", drilldown: names(tBl) });
      }
      nextShift = {
        shift: nextDef.shift, date: nextDate, planned: nextResults.length,
        ready: nextResults.filter((r) => r.overall_ready).length, source: "plan",
        requirements, blockers: bl, risks: nextResults.flatMap((r) => r.risks),
      };
    } else {
      // No plan for that shift yet: say what the roster could field, so the
      // planner knows what generate will produce. Not readiness.
      const onShift = activeList.filter((e) => shiftOf(e.id) === normalizeShift(nextDef.shift));
      const avail = onShift.filter((e) => !offNext.has(e.id));
      const cars = live.filter((v) => (bundle.vehicles.get(v.id) ? true : false));
      const carsOnShift = [...vehicles.values()].filter((v) => v.status !== "retired");
      const needCars = vTargets[nextDef.shift] ?? carsOnShift.length;
      for (const r of required) {
        const have = avail.filter((e) => e.role === r.role).length;
        const need = needCars * r.count;
        requirements.push({ name: `${r.role}s`, needed: need, ready: have, gap: Math.max(0, need - have), severity: have < need ? "RED" : "GREEN", drilldown: have < need ? `${need - have} more ${r.role}(s) available on the roster` : "None" });
      }
      const opCars = carsOnShift.filter((v) => v.status === "operational" && !v.safetyHold).length;
      requirements.push({ name: "Vehicles", needed: needCars, ready: opCars, gap: Math.max(0, needCars - opCars), severity: opCars < needCars ? "RED" : "GREEN", drilldown: opCars < needCars ? `${needCars - opCars} short` : "None" });
      const cq = avail.filter((e) => isCompliantOn(e.id, e.role, nextDate)).length;
      requirements.push({ name: "Compliance-qualified", needed: avail.length, ready: cq, gap: avail.length - cq, severity: cq < avail.length ? "RED" : "GREEN", drilldown: cq < avail.length ? `${avail.length - cq} with an expired or missing item` : "None" });
      void cars;
      nextShift = { shift: nextDef.shift, date: nextDate, planned: 0, ready: 0, source: "roster", requirements, blockers: [], risks: [] };
    }
  }

  // ---- shift status today ---------------------------------------------------------
  // Per-person detail for the shift drawer: today's attendance row and, for
  // anyone on approved leave, its category. The free-text leave reason is NOT
  // sent — it can hold medical detail and the dashboard has a wide audience.
  const attToday = new Map(attWeek.filter((a) => a.date === today).map((a) => [a.employeeId.toString(), a]));
  const leaveToday = new Map(leaves30.filter((l) => l.startDate <= today && l.endDate >= today)
    .map((l) => [l.employeeId.toString(), l]));
  const leaveLabel = (id: string) => {
    const l = leaveToday.get(id);
    if (!l) return undefined;
    const cat = l.categoryName || (l.type ? String(l.type).replace(/_/g, " ") : "Leave");
    return /leave/i.test(cat) ? cat : `${cat} leave`;
  };
  const personOnShift = (id: string) => {
    const a = attToday.get(id);
    const marked = a?.status as string | undefined;
    const status: ShiftPersonStatus = offToday.has(id) || marked === "leave" ? "leave"
      : marked === "week_off" ? "week_off"
      : marked === "present" || marked === "late" || marked === "half_day" || marked === "absent" ? marked
      : "unmarked";
    const emp = employees.get(id);
    return {
      id, name: emp?.name ?? "Unknown", role: emp?.role ?? "",
      status, checkIn: a?.checkIn || undefined, checkOut: a?.checkOut || undefined,
      note: a?.notes || undefined, leaveType: status === "leave" ? leaveLabel(id) ?? "On leave" : undefined,
      pending: a?.approvalStatus === "pending" || undefined,
    };
  };
  const shiftStatus = shifts.map((shift) => {
    const range = parseShiftRange(shift);
    const rs = byShiftToday(shift);
    const started = range ? nowHour >= range.startHour : false;
    const ended = range ? nowHour >= range.endHour : false;
    const onShiftRoster = activeList.filter((e) => shiftOf(e.id) === normalizeShift(shift) && !offDutyToday(e.id));
    const rosterHc = onShiftRoster.length;
    const present = onShiftRoster.filter((e) => ON_SHIFT.has(ctx.attendance(e.id, today) ?? "")).length;
    const crewOnShift = crewOf(rs);
    const reserves = onShiftRoster.filter((e) => !crewOnShift.includes(e.id));
    const reservePresent = reserves.filter((e) => ON_SHIFT.has(ctx.attendance(e.id, today) ?? "")).length;
    const ready = rs.filter((r) => r.overall_ready).length;
    const p = rs.length ? readinessPct(rs) : null;
    const withCar = rs.filter((r) => tsById.get(r.teamShiftId)?.vehicleId);
    const carsReady = withCar.filter((r) => r.vehicle_ready && r.safety_ready).length;
    const rag: RAG = !rs.length ? "NONE" : !started ? (p! >= 100 ? "GREEN" : bands(p)) : bands(p);
    const people = activeList.filter((e) => shiftOf(e.id) === normalizeShift(shift)).map((e) => ({ ...personOnShift(e.id), onTeam: crewOnShift.includes(e.id) }));
    const count = (st: ShiftPersonStatus) => people.filter((x) => x.status === st).length;
    return {
      shift, plannedHc: rosterHc, present,
      /** Why the not-present are not present, and who is off and not counted. */
      breakdown: { absent: count("absent"), unmarked: count("unmarked"), weekOff: count("week_off"), leave: count("leave") },
      people,
      teamsReady: ready, teamsPlanned: rs.length, carsReady, carsRequired: withCar.length,
      started, ended, rag,
      reserve: { total: reserves.length, present: reservePresent },
      impact: !rs.length ? "No planned operation" : ready === rs.length ? "On track" : `${rs.length - ready} team${rs.length - ready === 1 ? "" : "s"} at risk`,
      blockers: rs.flatMap((r) => r.blockers),
    };
  });

  // ---- critical blockers (KPI-006): RED on the current or next shift ------------------
  // Reviewing a past day: every one of its shifts is "current" in review, and
  // there is no live "next shift" worth folding in — that belongs to today.
  const currentShiftResults = isHistorical ? todays : todays.filter((r) => {
    const range = parseShiftRange(r.shift);
    return !range || nowHour < range.endHour;
  });
  const critical = [...currentShiftResults, ...(isHistorical ? [] : nextResults)].flatMap((r) => r.blockers);
  const criticalKeyed = [...new Map(critical.map((b) => [`${b.type}|${b.entityId}|${b.reason}`, b])).values()];

  // ---- 7-day confidence (KPI-007) -----------------------------------------------------
  const week = results.filter((r) => r.date >= today && r.date <= in6);
  const confidencePct = readinessPct(week);

  // ---- staffing funnel (KPI-009) ------------------------------------------------------
  const available = activeList.filter((e) => !offToday.has(e.id));
  const trained = available.filter((e) => isTrainedOn(e.id, e.role, today));
  const compliant = trained.filter((e) => isCompliantOn(e.id, e.role, today));
  const deployable = compliant.filter((e) => {
    const b = employees.get(e.id)?.deploymentBlock;
    return !(b && b.since <= today && (!b.until || b.until >= today));
  });
  const funnel = { activeHc, available: available.length, trained: trained.length, compliant: compliant.length, deployable: deployable.length, trainingTracked: trainingControls.length > 0 };

  // ---- leave capacity (KPI-010) with role-minimum override ----------------------------
  const cap = Math.floor((activeHc * LEAVE_CAP_PERCENT) / 100);
  const leaveDayStats = (date: string, i: number) => {
    const off = onLeaveOn(date);
    const byShift: Record<string, number> = {};
    for (const id of off) { const s = shiftOf(id) || "Unassigned"; byShift[s] = (byShift[s] ?? 0) + 1; }
    // The same load per shift, so a day that looks fine overall can still
    // show one shift over the line.
    const byShiftPct = shifts.map((s) => {
      const hc = activeList.filter((e) => shiftOf(e.id) === normalizeShift(s)).length;
      const offN = byShift[normalizeShift(s)] ?? 0;
      return { shift: s, hc, off: offN, pct: pct(offN, hc) };
    }).filter((s) => s.hc > 0);
    // Role minimum: on each shift, are there still enough of every required
    // role for the teams planned that day (or targeted, if nothing is planned)?
    let roleMinimumBreached = false;
    const breaches: string[] = [];
    for (const shift of shifts) {
      const teams = results.filter((r) => r.date === date && r.shift === shift).length || (vTargets[shift] ?? 0);
      if (!teams) continue;
      for (const r of required) {
        const left = activeList.filter((e) => e.role === r.role && shiftOf(e.id) === normalizeShift(shift) && !off.has(e.id)).length;
        if (left < teams * r.count) { roleMinimumBreached = true; breaches.push(`${shift}: ${left} ${r.role}(s) for ${teams} team(s)`); }
      }
    }
    const p = pct(off.size, activeHc);
    const rag: RAG = p > LEAVE_CAP_PERCENT || roleMinimumBreached ? "RED" : p >= LEAVE_CAP_PERCENT * 0.75 ? "AMBER" : "GREEN";
    return { date, onLeave: off.size, pct: p, overCap: p > LEAVE_CAP_PERCENT, roleMinimumBreached, breaches, rag, byShift, byShiftPct, week: (i < 7 ? "this" : "next") as "this" | "next", isToday: date === today, isPast: date < today };
  };
  const leaveDays = Array.from({ length: 14 }, (_, i) => leaveDayStats(addDays(weekStart, i), i));
  // The panel's own window when a range is picked; risk/worry logic keeps leaveDays.
  const leaveRangeDays = leaveRange
    ? Array.from({ length: diffDays(leaveRange.to, leaveRange.from) + 1 }, (_, i) => leaveDayStats(addDays(leaveRange.from, i), i))
    : leaveDays;

  // ---- who would block a shift if one were planned -----------------------------------
  // With nothing planned there are no blockers, which reads as "all clear" when
  // it is really "nothing to measure". These are the people who could not be
  // deployed today, so the drawer has something true to show either way.
  const wouldBlock: { employeeId: string; name: string; control: string; kind: "compliance" | "training"; reason: string }[] = [];
  for (const e of activeList) {
    for (const c of [...mandatory, ...trainingControls]) {
      if (c.appliesToRoles.length && !c.appliesToRoles.includes(e.role)) continue;
      const st = ctx.cellStatus(c.id, e.id, today);
      if (st !== "overdue" && st !== "missing") continue;
      wouldBlock.push({
        employeeId: e.id, name: e.name, control: c.name,
        kind: c.category === "training" ? "training" : "compliance",
        reason: st === "overdue" ? `${c.name} expired or overdue` : `${c.name} not on file`,
      });
    }
  }

  // ---- compliance status bands (per control, today) ----------------------------------
  const complianceStatus = ctx.controls.filter((c) => c.category !== "training").map((c) => {
    const counts = { valid: 0, expiring: 0, expired: 0, missing: 0, total: 0 };
    for (const e of activeList) {
      const s = ctx.cellStatus(c.id, e.id, today);
      if (!s || s === "not_applicable") continue;
      counts.total++;
      if (s === "valid") counts.valid++; else if (s === "due_soon") counts.expiring++; else if (s === "overdue") counts.expired++; else counts.missing++;
    }
    return { id: c.id, name: c.name, expiryBased: c.expiryBased, adHoc: c.adHoc, ...counts };
  });

  // ---- training readiness by cohort (KPI-012) ----------------------------------------
  const cohorts = [...new Set(activeList.map((e) => empDoc.get(e.id)?.cohort || "Unassigned"))].sort();
  const trainingReadiness = {
    controls: trainingControls.map((c) => ({ id: c.id, name: c.name })),
    byCohort: cohorts.map((cohort) => {
      const inCohort = activeList.filter((e) => (empDoc.get(e.id)?.cohort || "Unassigned") === cohort);
      const per = trainingControls.map((c) => ({ id: c.id, done: inCohort.filter((e) => ["valid", "due_soon", "not_applicable"].includes(ctx.cellStatus(c.id, e.id, today) ?? "")).length }));
      const ready = inCohort.filter((e) => isTrainedOn(e.id, e.role, today)).length;
      // Roles no training stage applies to (Depot Ops, AVOS…) need nothing, so
      // they count as ready — say how many, or the number looks wrong.
      const notApplicable = inCohort.filter((e) => trainingControls.every((c) => c.appliesToRoles.length > 0 && !c.appliesToRoles.includes(e.role))).length;
      const p = pct(ready, inCohort.length);
      return { cohort, hc: inCohort.length, perControl: per, productionReady: ready, notApplicable, readyPct: p, rag: bands(p, 90, 60) };
    }),
  };

  // ---- fleet availability ---------------------------------------------------------------
  const presentSet = new Set(presentIds);
  const fleet = {
    total: live.length, operational: operational.length,
    maintenance: live.filter((v) => v.status === "maintenance").length,
    inspection: live.filter((v) => v.status === "inspection").length,
    brokenDown: live.filter((v) => v.status === "broken_down").length,
    onHold: live.filter((v) => v.safetyHold).length,
    // Service falling due inside 14 days — a warning, not a blocker, until the
    // vehicle is actually taken off the road.
    maintenanceDue: vehicleDocs
      .filter((v) => v.status !== "retired" && v.nextServiceOn! <= in14)
      .map((v) => ({ code: v.code, on: v.nextServiceOn!, overdue: v.nextServiceOn! < today }))
      .sort((a, b) => (a.on < b.on ? -1 : 1)),
    availabilityPct: pct(operational.length, live.length),
    required: fleetRequired, requiredFromPlan: hasPlan,
    rag: (hasPlan && operational.length < fleetRequired ? "RED" : "GREEN") as RAG,
    // In use = on a team-shift today whose crew is present; else legacy car link.
    utilisationPct: pct(
      operational.filter((v) =>
        todays.some((r) => tsById.get(r.teamShiftId)?.vehicleId?.toString() === v.id && (tsById.get(r.teamShiftId)?.crew ?? []).some((c) => presentSet.has(c.employeeId.toString())))
        || [...presentSet].some((id) => empDoc.get(id)?.car === v.code)
      ).length, operational.length),
    affectedShifts: results.filter((r) => !r.vehicle_ready || !r.safety_ready).map((r) => ({ code: r.code, date: r.date, shift: r.shift })),
  };

  // ---- delivery (KPI-013) and lost hours (KPI-014), last 7 days ------------------------
  const settled = [...pastShifts.filter((t) => t.date >= weekAgo), ...bundle.teamShifts.filter((t) => t.date === today && t.planned && (t.completionStatus === "completed" || t.completionStatus === "cancelled"))];
  const completed = settled.filter((t) => t.completionStatus === "completed");
  const plannedHours = settled.reduce((n, t) => n + t.plannedHours, 0);
  const deliveredHours = settled.reduce((n, t) => n + (t.completionStatus === "completed" ? (t.deliveredHours ?? t.plannedHours) : 0), 0);
  const deliveryPct = settled.length ? pct(completed.length, settled.length) : null;
  const delivery = {
    tracked: settled.length > 0,
    planned: settled.length, completed: completed.length,
    cancelled: settled.filter((t) => t.completionStatus === "cancelled").length,
    pct: deliveryPct, rag: bands(deliveryPct, 98, 95),
    plannedHours, deliveredHours, varianceHours: Math.round((deliveredHours - plannedHours) * 10) / 10,
  };
  const lostBy = new Map<string, number>();
  for (const t of settled) {
    const lost = t.plannedHours - (t.completionStatus === "completed" ? (t.deliveredHours ?? t.plannedHours) : 0);
    if (lost <= 0) continue;
    const k = t.lostReason ?? "unclassified";
    lostBy.set(k, (lostBy.get(k) ?? 0) + lost);
  }
  const lostTotal = [...lostBy.values()].reduce((a, b) => a + b, 0);
  const lostHours = {
    total: Math.round(lostTotal * 10) / 10,
    breakdown: ["employee_absence", "vehicle_maintenance", "client_issue", "training", "other", "unclassified"]
      .filter((k) => lostBy.has(k) || k !== "unclassified")
      .map((k) => ({ reason: k, ...LOST_META[k]!, hours: Math.round((lostBy.get(k) ?? 0) * 10) / 10, pct: pct(lostBy.get(k) ?? 0, lostTotal) })),
  };

  // ---- safety (KPI-015): near misses stay separate -------------------------------------
  const cutoff30 = addDays(today, -30);
  const real = incidents.filter((i) => i.type !== "near_miss");
  const inc30 = real.filter((i) => i.occurredOn >= cutoff30);
  const openInc = incidents.filter((i) => i.status !== "closed");
  const hours30 = pastShifts.filter((t) => t.completionStatus === "completed").reduce((n, t) => n + (t.deliveredHours ?? t.plannedHours), 0);
  const safety = {
    tracked: incidents.length > 0,
    incidents30d: inc30.length,
    nearMisses30d: incidents.filter((i) => i.type === "near_miss" && i.occurredOn >= cutoff30).length,
    ratePer1000h: hours30 ? Math.round((inc30.length / hours30) * 1000 * 100) / 100 : null,
    operatingHours30d: hours30,
    critical30d: inc30.filter((i) => i.severity === "critical").length,
    daysSinceLast: real[0] ? diffDays(today, real[0].occurredOn) : null,
    openInvestigations: openInc.length,
    actionsOverdue: openInc.filter((i) => i.actionDue && i.actionDue < today).length,
    overdueActions: openInc.filter((i) => i.actionDue && i.actionDue < today).map((i) => ({ title: i.title, owner: i.actionOwner ?? "—", due: i.actionDue })),
    rag: (inc30.some((i) => i.severity === "critical") || openInc.some((i) => i.actionDue && i.actionDue < today) ? "RED" : inc30.length ? "AMBER" : "GREEN") as RAG,
  };

  // ---- activity for mapping / navigator roles (hours only — KPI-016 stays off) ----------
  const mappers = activeList.filter((e) => /mapper|navigator|avos|avom|scout/i.test(e.role));
  const mapperIds = new Set(mappers.map((e) => e.id));
  let actual = 0, daysWorked = 0;
  for (const a of attWeek) {
    if (!mapperIds.has(a.employeeId.toString())) continue;
    if (ON_SHIFT.has(a.status)) daysWorked++;
    // Hours worked = typed productive + training, same total overtime is judged on.
    actual += (productiveOf(a) ?? 0) + (a.trainingMinutes ?? 0) / 60;
  }
  // Planned hours over the same rolling 7 days: the person's shift length on
  // every day their weekly pattern doesn't mark as a week-off.
  let plannedMapperHours = 0;
  for (const e of mappers) {
    const doc = empDoc.get(e.id);
    const dur = parseShiftRange(doc?.shiftTiming)?.durationHours ?? 8;
    for (let i = -6; i <= 0; i++) {
      const dt = addDays(today, i);
      const idx = (new Date(`${dt}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon = 0
      if (doc?.weeklyPattern?.[idx] === "WO") continue;
      plannedMapperHours += dur;
    }
  }
  const activity = {
    people: mappers.length, roles: [...new Set(mappers.map((e) => e.role))],
    plannedHours: Math.round(plannedMapperHours), actualHours: Math.round(actual * 10) / 10, daysWorked,
    // KPI-016 scouting outputs: no acceptance data in the system yet.
    productiveCoveragePct: null as number | null, areasAssigned: null as number | null,
    areasCompleted: null as number | null, validSubmissionsPct: null as number | null,
  };

  // ---- workforce risk, next 30 days ---------------------------------------------------------
  let expiries30 = 0, renewals60 = 0;
  const upcoming30: { name: string; control: string; on: string; daysLeft: number; severity: RAG }[] = [];
  for (const c of mandatory) {
    for (const e of activeList) {
      if (c.appliesToRoles.length && !c.appliesToRoles.includes(e.role)) continue;
      const s = ctx.cellStatus(c.id, e.id, today);
      const left = ctx.daysLeft(c.id, e.id, today);
      if (s === "not_applicable" || left === null || left < 1) continue;
      if (left <= 30) { expiries30++; upcoming30.push({ name: e.name, control: c.name, on: addDays(today, left), daysLeft: left, severity: left <= 7 ? "RED" : "AMBER" }); }
      if (c.expiryBased && left <= 60) renewals60++;
    }
  }
  const leaveRisks = Array.from({ length: 30 }, (_, i) => addDays(today, i)).filter((d) => {
    const off = onLeaveOn(d);
    if (off.size > cap) return true;
    return shifts.some((shift) => {
      const teams = results.filter((r) => r.date === d && r.shift === shift).length || (vTargets[shift] ?? 0);
      return teams > 0 && required.some((r) => activeList.filter((e) => e.role === r.role && shiftOf(e.id) === normalizeShift(shift) && !off.has(e.id)).length < teams * r.count);
    });
  }).length;
  const roleTargets = project.roleTargets ?? {};
  const shortages = Object.entries(roleTargets).filter(([role, need]) => activeList.filter((e) => e.role === role).length < need);
  const workforceRisk = {
    complianceExpiries: expiries30, leaveCapacityRisks: leaveRisks, licenceRenewals: renewals60,
    projectedHcShortages: shortages.length,
    shortages: shortages.map(([role, need]) => ({ role, need, have: activeList.filter((e) => e.role === role).length })),
    upcomingExpiries: upcoming30.sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 8),
    licenceTracked: mandatory.some((c) => c.expiryBased),
  };

  // ---- roster exceptions (KPI-011) from the engine, today → +6 ---------------------------------
  const exc = engineExceptions(results);
  // Weekly-hour issue (wireframe): approved hours over the last 7 days against
  // the 48h Working Time Directive ceiling — the same rule Daily Control shows.
  const WEEKLY_LIMIT = 48;
  const weekHours = new Map<string, number>();
  for (const a of attWeek) {
    if (a.approvalStatus !== "approved" || !ON_SHIFT.has(a.status)) continue;
    const id = a.employeeId.toString();
    const range = parseShiftRange(a.shift ?? empDoc.get(id)?.shiftTiming);
    let h = range?.durationHours ?? 8;
    if (a.status === "half_day") h /= 2;
    weekHours.set(id, (weekHours.get(id) ?? 0) + h);
  }
  const weeklyHourIssues: Blocker[] = [...weekHours.entries()]
    .filter(([id, h]) => h > WEEKLY_LIMIT && employees.has(id))
    .map(([id, h]) => ({
      type: "roster", severity: "AMBER", entityType: "employee", entityId: id, entityName: employees.get(id)!.name,
      reason: `Weekly hours ${Math.round(h * 10) / 10}h — over the ${WEEKLY_LIMIT}h limit`, owner: "HR",
      affectedShiftId: "", affectedShiftCode: "Future", date: today, shift: empDoc.get(id)?.shiftTiming ?? "",
    }));
  const label = (b: Blocker) =>
    b.type === "crew" ? "Insufficient staffing"
    : b.type === "roster" && /Weekly hours/.test(b.reason) ? "Weekly-hour issue"
    : b.type === "roster" && /leave/i.test(b.reason) ? "Leave / roster conflict"
    : b.type === "roster" && /Also assigned/i.test(b.reason) ? "Duplicate vehicle assignment"
    : b.type === "roster" && /Also rostered/i.test(b.reason) ? "Overlapping assignment"
    : b.type === "roster" ? "Role mismatch"
    : b.type === "compliance" ? "Invalid compliance"
    : b.type === "training" ? "Not production-qualified"
    : "Unavailable vehicle";
  const grouped = new Map<string, Blocker[]>();
  for (const b of [...exc, ...weeklyHourIssues]) grouped.set(label(b), [...(grouped.get(label(b)) ?? []), b]);
  const rosterExceptions = ["Insufficient staffing", "Invalid compliance", "Not production-qualified", "Leave / roster conflict", "Duplicate vehicle assignment", "Overlapping assignment", "Role mismatch", "Weekly-hour issue", "Unavailable vehicle"]
    .map((l) => ({ label: l, count: grouped.get(l)?.length ?? 0, severity: (grouped.get(l)?.some((b) => b.date === today && b.severity === "RED") ? "RED" : grouped.get(l)?.length ? "AMBER" : "GREEN") as RAG, items: (grouped.get(l) ?? []).slice(0, 6) }))
    .filter((x) => x.count || ["Insufficient staffing", "Invalid compliance", "Leave / roster conflict", "Duplicate vehicle assignment"].includes(x.label));

  const alertStateById = new Map(alertStates.map((s) => [s.alertId.toString(), s]));

  // ---- headline ---------------------------------------------------------------------------------------
  const opsPct = readinessPct(todays);
  const teamsReady = todays.filter((r) => r.overall_ready).length;
  const yResults = bundleYesterday.results.filter((r) => r.date === yesterday);
  const opsPctYesterday = readinessPct(yResults);
  const blockersYesterday = new Set(yResults.flatMap((r) => r.blockers).map((b) => `${b.type}|${b.entityId}|${b.reason}`)).size;
  const compliantLastWeek = requiresCompliance.filter((e) => isCompliantOn(e.id, e.role, weekAgo)).length;
  const deltas = {
    readinessPct: opsPct !== null && opsPctYesterday !== null ? opsPct - opsPctYesterday : null,
    // Always a real comparison — 0 blockers on a day with no plan is a fact,
    // not a missing value, so the KPI's delta is never silently hidden.
    blockers: criticalKeyed.length - blockersYesterday,
    compliancePct: pct(compliantCount, requiresCompliance.length) - pct(compliantLastWeek, requiresCompliance.length),
  };
  const readiness = {
    hasPlan,
    operationalPct: opsPct, rag: ragForReadiness(opsPct), teamsReady, teamsPlanned: todays.length,
    attendance: { present: presentIds.length, scheduled: scheduledIds.length, pct: pct(presentIds.length, scheduledIds.length), deltaVsYesterday: presentIds.length - presentYesterday, recorded: attendanceRecorded },
    compliance: { compliant: compliantCount, required: requiresCompliance.length, pct: pct(compliantCount, requiresCompliance.length), rag: bands(pct(compliantCount, requiresCompliance.length)) },
    fleet: { ready: operational.length, required: fleetRequired, total: live.length, pct: pct(operational.length, live.length), rag: fleet.rag },
    criticalBlockers: criticalKeyed.length, topBlockers: criticalKeyed.slice(0, 3),
    crew: { present: crewPresent, planned: crewIds.length },
    deltas,
    confidence: { pct: confidencePct, rag: ragForReadiness(confidencePct), ready: week.filter((r) => r.overall_ready).length, planned: week.length },
  };

  // ---- banner -------------------------------------------------------------------------------------------
  const worries: string[] = [];
  if (fleet.brokenDown + fleet.onHold) worries.push(`${fleet.brokenDown + fleet.onHold} vehicle${fleet.brokenDown + fleet.onHold === 1 ? "" : "s"} unavailable`);
  const expiredNow = complianceStatus.reduce((n, c) => n + c.expired, 0);
  if (expiredNow) worries.push(`${expiredNow} compliance item${expiredNow === 1 ? "" : "s"} expired or overdue`);
  const nextOver = leaveDays.find((d) => d.rag === "RED");
  if (nextOver) worries.push(`leave capacity RED on ${nextOver.date}`);
  if (nextShift?.requirements.some((r) => r.gap > 0)) worries.push(`gaps on the ${nextShift.shift} shift`);
  if (fleet.maintenanceDue.some((v) => v.overdue)) worries.push(`${fleet.maintenanceDue.filter((v) => v.overdue).length} vehicle service${fleet.maintenanceDue.filter((v) => v.overdue).length === 1 ? "" : "s"} overdue`);
  const tone: "ok" | "warn" | "danger" | "none" =
    !hasPlan ? "none" : readiness.rag === "GREEN" && criticalKeyed.length === 0 ? "ok" : readiness.rag === "AMBER" ? "warn" : "danger";
  const when = isHistorical ? `on ${today}` : "today";
  const banner = {
    tone,
    headline: tone === "none" ? `No planned operation ${when}.`
      : tone === "ok" ? `Operations were on track ${when}.`
      : tone === "warn" ? `Operations ran ${when}, with things to watch.`
      : `${isHistorical ? `${today} was` : "Today is"} at risk.`,
    detail: tone === "none"
      ? (isHistorical
          ? "Nothing was planned that day — there is nothing to review against."
          : "Plan the day's team-shifts on the Auto-Assign Shift Plan page — readiness is measured against the plan, not the headcount.")
      : worries.length ? `Watch: ${worries.join("; ")}.` : "All planned teams are deployable and nothing is blocking the next shift.",
  };

  return {
    today, realToday, isHistorical, nowHour, lastRefreshedAt: new Date().toISOString(),
    project: { name: project.name, city: project.city, client: project.client, timezone: project.timezone },
    readiness, shiftStatus, nextShift, funnel,
    leaveCapacity: { capPercent: LEAVE_CAP_PERCENT, cap, weekStart, custom: !!leaveRange, days: leaveRangeDays },
    complianceStatus, trainingReadiness, fleet, safety, delivery, lostHours, activity, wouldBlock,
    workforceRisk, rosterExceptions,
    recentAlerts: recentAudit.map((r) => {
      const st = alertStateById.get(r._id.toString());
      return {
        id: r._id.toString(), when: r.createdAt, summary: r.summary, action: r.action,
        severity: (/expired|overdue|flag|fail|broken|incident|cancel|RED/i.test(r.summary) ? "danger" : /pending|await|due|warn|maintenance|risk/i.test(r.summary) ? "warn" : "info") as "danger" | "warn" | "info",
        // Owner by the module that raised it (wireframe column).
        owner: /^(record|control|compliance|ocr)\./.test(r.action) ? "Compliance"
          : /^leave\./.test(r.action) ? "Ops/HR"
          : /^(vehicle|fleet)\./.test(r.action) ? "Fleet"
          : /^incident\./.test(r.action) ? "Safety"
          : /^(employee|member)\./.test(r.action) ? "HR" : "Ops",
        status: st?.status ?? "open", note: st?.note ?? "",
      };
    }),
    banner,
  };
}

export type OpsDashboard = Awaited<ReturnType<typeof computeOps>>;
