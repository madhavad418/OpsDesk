import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { markAttendanceSchema } from "@/lib/validators";
import { Attendance, Employee, User } from "@/lib/models";
import { logAudit } from "@/lib/audit";
import { productiveHours, productiveOf, overtimeOf, workedHours } from "@/lib/shift";
import { syncTeamShiftsFromAttendance } from "@/lib/team-shift-sync";
import { plannedDays, planRows } from "@/lib/roster-attendance";
import { portalCheck, type PortalCheck } from "@/lib/portal-check";

export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const url = new URL(req.url);

    // Approvals inbox mode: dates with pending marks, grouped — senior-only.
    if (url.searchParams.get("pendingSummary") === "1") {
      const { project } = await requireProjectAccess(slug, "approve:attendance");
      const pending = await Attendance.find({ projectId: project._id, approvalStatus: "pending", $or: [{source: {$ne:"portal"}}, {checkOut: {$type:"string"}}] }).lean();
      const [employees, users] = await Promise.all([
        Employee.find({ _id: { $in: pending.map((a) => a.employeeId) } }).select("name jobRole").lean(),
        User.find({ _id: { $in: pending.flatMap((a) => (a.markedBy ? [a.markedBy] : [])) } }).select("name").lean(),
      ]);
      const emp = new Map(employees.map((e) => [e._id.toString(), e]));
      const userName = new Map(users.map((u) => [u._id.toString(), u.name]));
      type Person = { employeeId: string; name: string; jobRole?: string; status: string; shift?: string; markedByName?: string; notes?: string; check?: PortalCheck };
      const tz = project.timezone || "Europe/Madrid";
      const byDate = new Map<string, Person[]>();
      for (const a of pending) {
        const e = emp.get(a.employeeId.toString());
        const list = byDate.get(a.date) ?? [];
        list.push({
          employeeId: a.employeeId.toString(), name: e?.name ?? "Unknown", jobRole: e?.jobRole,
          status: a.status, shift: a.shift, notes: a.notes, check: portalCheck(a, tz),
          markedByName: a.markedBy ? userName.get(a.markedBy.toString()) : undefined,
        });
        byDate.set(a.date, list);
      }
      return NextResponse.json({
        pendingByDate: [...byDate.entries()]
          .map(([date, people]) => ({ date, count: people.length, people: people.sort((x, y) => x.name.localeCompare(y.name)) }))
          .sort((a, b) => (a.date < b.date ? 1 : -1)),
      });
    }

    const { project, can } = await requireProjectAccess(slug, "view:attendance");
    const date = url.searchParams.get("date");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const employeeId = url.searchParams.get("employeeId");

    const query: Record<string, unknown> = { projectId: project._id };
    if (date) query.date = date;
    else if (from && to) query.date = { $gte: from, $lte: to };
    else return jsonError(400, "Provide ?date= or ?from=&to=");
    if (employeeId) query.employeeId = employeeId;

    const rows = await Attendance.find(query).lean();
    // The Shift Roster Plan for the same days — Attendance groups, derives
    // late/half-day and fills from it, and flags days that differ from it.
    const planFrom = date ?? from!, planTo = date ?? to!;
    const plan = can("view:roster")
      ? planRows(await plannedDays(project._id, planFrom, planTo)).filter((p) => !employeeId || p.employeeId === employeeId)
      : [];
    return NextResponse.json({
      plan,
      attendance: rows.map((a) => ({
        employeeId: a.employeeId.toString(),
        date: a.date,
        status: a.status,
        shift: a.shift,
        checkIn: a.checkIn,
        checkOut: a.checkOut,
        breakMinutes: a.breakMinutes,
        trainingMinutes: a.trainingMinutes,
        otherMinutes: a.otherMinutes,
        fullDayTraining: a.fullDayTraining,
        alertMeter: a.alertMeter,
        breathalyzerValue: a.breathalyzerValue,
        productiveHours: productiveOf(a),
        shiftHours: a.shiftHours ?? workedHours(a.checkIn, a.checkOut, a.breakMinutes ?? 0) ?? undefined,
        overtimeHours: overtimeOf(a),
        notes: a.notes,
        dailyCheck: a.dailyCheck,
        approvalStatus: a.approvalStatus,
        source: a.source,
        checkInOffsetMinutes: a.checkInOffsetMinutes,
        checkInReason: a.checkInReason,
        earlyCheckOutWorkedMinutes: a.earlyCheckOutWorkedMinutes,
        earlyCheckOutReason: a.earlyCheckOutReason,
        check: portalCheck(a, project.timezone || "Europe/Madrid"),
      })),
    });
  }
);

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug, "manage:attendance");
    const body = await parseBody(req, markAttendanceSchema);

    // Only employees of THIS project can be marked — prevents cross-project writes.
    const ids = body.entries.map((e) => new Types.ObjectId(e.employeeId));
    const valid = await Employee.find({ _id: { $in: ids }, projectId: project._id }).select("_id");
    const validSet = new Set(valid.map((v) => v._id.toString()));
    const rejected = body.entries.filter((e) => !validSet.has(e.employeeId));
    if (rejected.length) {
      return jsonError(400, `Unknown employees for this project: ${rejected.length}`);
    }

    // Program Head/Admin are senior enough to self-approve; anyone else's
    // mark lands pending until reviewed (see /attendance/review).
    // Either capability skips the queue: a senior reviewer's own marks never
    // needed someone else's sign-off, and autoapprove:attendance grants just
    // that much to a role without giving it sign-off over others.
    const selfApproves = can("autoapprove:attendance") || can("approve:attendance");
    const approvalStatus: "approved" | "pending" = selfApproves ? "approved" : "pending";
    const ON_SHIFT = new Set(["present", "late", "half_day"]);
    const ops = body.entries.map((e) => {
      // Absent, on leave or week off means nobody was on the clock: the time
      // fields are cleared no matter what the client sent, so a row can never
      // read "Absent · 08:00–17:00 · 9.00h" again.
      const onShift = ON_SHIFT.has(e.status);
      const clock = onShift
        ? {
            checkIn: e.checkIn, checkOut: e.checkOut,
            breakMinutes: e.breakMinutes, trainingMinutes: e.trainingMinutes, otherMinutes: e.otherMinutes,
            fullDayTraining: e.fullDayTraining,
            alertMeter: e.alertMeter, breathalyzerValue: e.breathalyzerValue,
            productiveHours: e.productiveHours,
            shiftHours: workedHours(e.checkIn, e.checkOut, e.breakMinutes ?? 0) ?? undefined,
          }
        : {
            checkIn: undefined, checkOut: undefined, breakMinutes: undefined, trainingMinutes: undefined, otherMinutes: undefined,
            fullDayTraining: undefined, alertMeter: undefined, breathalyzerValue: undefined, productiveHours: undefined, shiftHours: undefined,
          };
      const values: Record<string, unknown> = {
        status: e.status, shift: e.shift, ...clock, notes: e.notes,
        // Saved by hand: no longer an auto mark, so the Daily check sync leaves it alone.
        source: undefined,
        markedBy: new Types.ObjectId(user.id), approvalStatus,
        approvedBy: selfApproves ? new Types.ObjectId(user.id) : undefined,
        approvedAt: selfApproves ? new Date() : undefined,
        rejectionNote: undefined,
      };
      // Mongoose silently drops undefined keys from $set, which is how stale
      // check-in times survived a clear. Anything undefined is $unset instead.
      const $set: Record<string, unknown> = {};
      const $unset: Record<string, ""> = {};
      for (const [k, v] of Object.entries(values)) {
        if (v === undefined) $unset[k] = "";
        else $set[k] = v;
      }
      return {
        updateOne: {
          filter: { projectId: project._id, employeeId: new Types.ObjectId(e.employeeId), date: body.date },
          update: { $set, $unset },
          upsert: true,
        },
      };
    });
    await Attendance.bulkWrite(ops);
    // Check-in starts the team, check-out completes it — no per-car clicking.
    const synced = await syncTeamShiftsFromAttendance(project._id, body.date, body.entries.map((e) => ({
      employeeId: e.employeeId, status: e.status, checkIn: e.checkIn, checkOut: e.checkOut,
      // Car delivery stays span-only — a crew wasn't operating the car while
      // its member sat classroom training, so training stays out of this one.
      productiveHours: productiveHours(e.checkIn, e.checkOut) ?? undefined,
    })));

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "attendance.mark", entity: "attendance",
      summary: `Marked attendance for ${body.entries.length} employee(s) on ${body.date}${selfApproves ? "" : " (pending senior review)"}${synced.started || synced.completed ? ` · team-shifts: ${synced.started} started, ${synced.completed} completed` : ""}`,
      meta: { date: body.date, count: body.entries.length, approvalStatus },
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, count: body.entries.length, approvalStatus });
  }
);
