import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { teamShiftSchema, generateTeamShiftsSchema } from "@/lib/validators";
import { TeamShift, Employee, LeaveRequest } from "@/lib/models";
import { addDays, diffDays, todayStr } from "@/lib/compliance";
import { parseShiftRange } from "@/lib/shift";
import { loadReadiness } from "@/lib/readiness-load";
import { logAudit } from "@/lib/audit";
import { AiAnalystError } from "@/lib/ai-analyst";
import { buildPlan, interpretConditions, weekdayIndex, NO_RULES, type PlanPerson } from "@/lib/shift-plan";

/** Planned team-shifts for a date window, each with its readiness verdict
 *  and blockers from the central engine — the planning page never computes
 *  readiness itself. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:roster");
    const url = new URL(req.url);
    const from = url.searchParams.get("from") || todayStr();
    const to = url.searchParams.get("to") || from;
    if (to < from || diffDays(to, from) > 62) return jsonError(400, "Choose a window of 62 days or fewer");

    const bundle = await loadReadiness(project, from, to);
    const byId = new Map(bundle.results.map((r) => [r.teamShiftId, r]));
    return NextResponse.json({
      from, to,
      teamRoles: bundle.ctx.requiredRoles,
      shiftTemplates: project.shiftTemplates,
      employees: [...bundle.employees.values()].map((e) => ({ id: e.id, name: e.name, role: e.role })),
      vehicles: [...bundle.vehicles.values()],
      teamShifts: bundle.teamShifts.map((t) => {
        const r = byId.get(t._id.toString());
        return {
          id: t._id.toString(), date: t.date, shift: t.shift, code: t.code,
          vehicleId: t.vehicleId?.toString() ?? null,
          vehicleCode: t.vehicleId ? bundle.vehicles.get(t.vehicleId.toString())?.code ?? null : null,
          crew: t.crew.map((c) => ({
            employeeId: c.employeeId.toString(), role: c.role,
            name: bundle.employees.get(c.employeeId.toString())?.name ?? "(no longer active)",
          })),
          planned: t.planned, plannedHours: t.plannedHours, completionStatus: t.completionStatus,
          deliveredHours: t.deliveredHours ?? null, lostReason: t.lostReason ?? null, notes: t.notes ?? "",
          readiness: r ? {
            overall_ready: r.overall_ready, crew_ready: r.crew_ready, roster_ready: r.roster_ready,
            attendance_ready: r.attendance_ready, training_ready: r.training_ready,
            compliance_ready: r.compliance_ready, employee_ready: r.employee_ready,
            vehicle_ready: r.vehicle_ready, safety_ready: r.safety_ready,
            blockers: r.blockers, risks: r.risks,
          } : null,
        };
      }),
    });
  }
);

/** Add one team-shift by hand. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, teamShiftSchema);

    const n = await TeamShift.countDocuments({ projectId: project._id, date: body.date, shift: body.shift });
    const code = `T-${body.shift}-${String(n + 1).padStart(2, "0")}`;
    const created = await TeamShift.create({
      ...body,
      code,
      vehicleId: body.vehicleId ? new Types.ObjectId(body.vehicleId) : undefined,
      crew: body.crew.map((c) => ({ employeeId: new Types.ObjectId(c.employeeId), role: c.role })),
      plannedHours: body.plannedHours ?? parseShiftRange(body.shift)?.durationHours ?? 8,
      projectId: project._id,
      createdBy: new Types.ObjectId(user.id),
    });
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "team_shift.create", entity: "project", entityId: created._id.toString(),
      summary: `Planned ${code} on ${body.date} with ${body.crew.length} crew`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: created._id.toString(), code }, { status: 201 });
  }
);

/** Build the day's plan from the roster — no cars involved: on each shift,
 *  everyone rostered that weekday (not on a day off, not on leave) is grouped
 *  into teams by the Team template, one per lead-role person. Optional
 *  plain-English conditions are turned into rules by AI first. The result is
 *  a starting point the planner edits — every gap shows up as a blocker. */
export const PUT = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const { date, replace, conditions } = await parseBody(req, generateTeamShiftsSchema);

    const existing = await TeamShift.find({ projectId: project._id, date, planned: true });
    const locked = existing.filter((t) => t.completionStatus === "started" || t.completionStatus === "completed");
    if (existing.length && !replace) {
      return jsonError(409, `${existing.length} team-shift(s) are already planned for ${date} — regenerate to replace them`);
    }
    if (locked.length) {
      return jsonError(409, `${locked.length} team-shift(s) on ${date} have already started or completed and cannot be regenerated`);
    }

    const [employees, leaves] = await Promise.all([
      Employee.find({ projectId: project._id, status: "active" }).sort({ name: 1 }).lean(),
      LeaveRequest.find({ projectId: project._id, status: "approved", startDate: { $lte: date }, endDate: { $gte: date } })
        .select("employeeId").lean(),
    ]);
    const onLeave = new Set(leaves.map((l) => l.employeeId.toString()));
    const required = project.teamRoles?.length ? project.teamRoles : [{ role: "Driver", count: 1 }];
    const shifts = project.shiftTemplates.length
      ? project.shiftTemplates
      : [...new Set(employees.map((e) => e.shiftTiming).filter((s): s is string => !!s))];
    const wd = weekdayIndex(date);
    const people: PlanPerson[] = employees
      .filter((e) => e.shiftTiming && shifts.includes(e.shiftTiming) && !onLeave.has(e._id.toString()) && e.weeklyPattern?.[wd] !== "WO")
      .map((e) => ({ id: e._id.toString(), name: e.name, role: e.jobRole, cohort: e.cohort, shift: e.shiftTiming! }));

    // Read the conditions BEFORE touching the existing plan, so an AI failure loses nothing.
    let rules = NO_RULES;
    if (conditions) {
      try {
        rules = await interpretConditions(conditions, { date, shifts, required, people });
      } catch (err) {
        if (err instanceof AiAnalystError) return jsonError(err.status, `Couldn't read your conditions: ${err.message}`);
        throw err;
      }
    }

    // Superseded, not deleted: planned=false takes them out of every
    // denominator while the history of what was once planned survives.
    // Their codes get a suffix so the new plan can reuse T-…-01 (code is unique per day).
    if (existing.length) {
      const stamp = `~old-${Date.now()}`;
      await TeamShift.updateMany(
        { _id: { $in: existing.map((t) => t._id) } },
        [{ $set: { planned: false, notes: `Superseded by regeneration on ${todayStr()}`, code: { $concat: ["$code", stamp] } } }],
        { updatePipeline: true }
      );
    }

    const perShift = new Map<string, number>();
    const docs = buildPlan(shifts, people, required, rules).map(({ shift, crew }) => {
      const n = (perShift.get(shift) ?? 0) + 1;
      perShift.set(shift, n);
      return {
        projectId: project._id, date, shift, code: `T-${shift}-${String(n).padStart(2, "0")}`,
        crew: crew.map((c) => ({ employeeId: new Types.ObjectId(c.employeeId), role: c.role })), planned: true,
        plannedHours: parseShiftRange(shift)?.durationHours ?? 8,
        completionStatus: "planned" as const, createdBy: new Types.ObjectId(user.id),
        notes: conditions ? `Auto-assigned with conditions: ${conditions.slice(0, 400)}` : undefined,
      };
    });
    if (docs.length) await TeamShift.insertMany(docs);

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "team_shift.generate", entity: "project", entityId: project._id.toString(),
      summary: `Generated ${docs.length} team-shift(s) for ${date}${existing.length ? `, replacing ${existing.length}` : ""}${conditions ? ` — conditions: "${conditions.slice(0, 300)}"` : ""}`,
      meta: conditions ? { conditions, understood: rules.understood, unsupported: rules.unsupported } : undefined,
      ip: clientIp(req),
    });
    return NextResponse.json({
      ok: true, created: docs.length, replaced: existing.length, nextDay: addDays(date, 1),
      available: people.length, understood: rules.understood, unsupported: rules.unsupported,
    });
  }
);
