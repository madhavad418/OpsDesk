import { Types } from "mongoose";
import { z } from "zod";
import { withApi, parseBody, jsonError } from "@/lib/api-helpers";
import { requireProjectAccess, HttpError } from "@/lib/authz";
import { requireSelf } from "@/lib/driver-auth";
import {
  Attendance,
  Employee,
  Project,
  RosterDay,
  LeaveRequest,
  DocumentModel,
  TeamShift,
} from "@/lib/models";
import { driverDay } from "@/lib/driver-day";
import { DailyItem, ShiftConfirmation } from "@/lib/daily-items";
import { addDays } from "@/lib/compliance";
import { logAudit } from "@/lib/audit";
import { topics, broadcast, depotCheck, depotRefusal, mayReview, projectClock, rosterChange, checkInOffset, minutesBetween, fmtMinutes, PUNCTUAL_GRACE, MIN_SHIFT_MINUTES } from "@/lib/daily-rules";
import { notifyStaff } from "@/lib/notify";
import { deriveAttendanceStatus, workedHours, parseShiftRange } from "@/lib/shift";
import { syncTeamShiftsFromAttendance } from "@/lib/team-shift-sync";
import { nativeMode } from "@/lib/native-mode";
import { runAtomic } from "@/lib/atomic";
import { portalWeeks, portalMonth, portalTeam, vacationSummary, leaveCategoriesFor, myLeaves, scheduleChanges, acknowledgeSchedule } from "@/lib/driver-portal-data";

type Context = { params: Promise<{ slug: string }> };
const id = z.string().regex(/^[a-f\d]{24}$/i);
async function scope(req: Request, ctx: Context) {
  const { slug } = await ctx.params;
  const own = new URL(req.url).searchParams.get("employee");
  // Own record via the driver portal (/checkin) or a staff login (/me).
  const self = own ? await requireSelf(id.parse(own)) : null;
  const manager = self ? null : await requireProjectAccess(slug);
  const project = manager?.project ?? (await Project.findOne({ _id: self!.employee.projectId, slug }));
  if (!project || project.status !== "active" || (self && self.employee.status !== "active"))
    throw new HttpError(403, "Active project and employee required");
  const user = self?.user ?? manager!.user;
  const can = manager?.can ?? (() => false);
  const rights = {
    manage: can("manage:daily"),
    hr: can("review:hr"),
    ops: can("review:operations"),
    archive: can("archive:daily"),
    settings: can("manage:project"),
    roster: can("manage:roster"),
    attendance: can("view:attendance"),
    markSafety: can("manage:attendance") && can("view:attendance") && can("view:documents"),
    leave: can("view:leave"),
    documents: can("view:documents"),
    audit: can("view:audit"),
    viewRoster: can("view:roster"),
  };
  if (!self && !rights.manage && !rights.hr && !rights.ops && !rights.settings)
    throw new HttpError(403, "Daily Check access required");
  const clock = projectClock(new Date(), project.timezone || "Europe/Madrid");
  return {
    project,
    projectId: project._id,
    employee: self?.employee,
    user,
    role: manager?.role ?? "Worker",
    rights,
    ...clock,
  };
}

export const GET = withApi(async (req: Request, ctx: Context) => {
  const { project, projectId, employee, user, rights, date } = await scope(req, ctx);
  const employeeId = employee?._id;
  // Driver portal month calendar: ?employee=…&month=YYYY-MM
  const month = new URL(req.url).searchParams.get("month");
  if (employee && month) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return jsonError(400, "Invalid month");
    return Response.json({ month, today: date, days: await portalMonth(employee, projectId, month) });
  }
  const view = rights.manage || rights.hr || rights.ops;
  const previous = addDays(date, -1);
  const [staff, marks, days, items, leaves, approvedDays, confirmations, crew] = await Promise.all([
    view
      ? Employee.find({ projectId, status: "active" })
          .select("name ldap cohort jobRole shiftTiming")
          .sort({ name: 1 })
          .lean()
      : [],
    employee || rights.attendance
      ? Attendance.find({
          projectId,
          date: employee ? { $gte: addDays(date, -59), $lte: date } : { $in: [previous, date] },
          ...(employeeId ? { employeeId } : {}),
        })
          .select(
            "employeeId date status checkIn checkOut approvalStatus source shift shiftHours driverProofAt breathRequestedAt breathResult breathAt breathBy alertMeter breathalyzerValue driverAlertMeter checkInOffsetMinutes checkInReason earlyCheckOutWorkedMinutes earlyCheckOutReason" +
              (employee || rights.documents ? " driverProof" : ""),
          )
          .sort({ date: -1 })
          .lean()
      : [],
    employee
      ? RosterDay.find({ projectId, employeeId, date: { $gte: date, $lte: addDays(date, 27) } }).lean()
      : [],
    employee || view
      ? DailyItem.find({
          projectId,
          ...(employee
            ? { archived: false, $or: [{ employeeId }, { kind: { $in: ["Announcement", "Poll"] } }] }
            : {}),
        }).sort({ updatedAt: -1 })
      : [],
    rights.leave && (rights.hr || rights.ops)
      ? LeaveRequest.find({ projectId, status: "pending", requiresHR: true })
          .select("employeeId categoryName startDate endDate hrBy documentId")
          .lean()
      : [],
    employee
      ? LeaveRequest.find({
          projectId,
          employeeId,
          status: "approved",
          startDate: { $lte: addDays(date, 27) },
          endDate: { $gte: date },
        })
          .select("startDate endDate")
          .lean()
      : [],
    employee || rights.attendance
      ? ShiftConfirmation.find({
          projectId,
          ...(employeeId ? { employeeId, date: { $gte: date, $lte: addDays(date, 27) } } : { date }),
        })
          .select("employeeId shift ot date")
          .lean()
      : [],
    employee
      ? TeamShift.findOne({
          projectId,
          date,
          planned: true,
          completionStatus: { $ne: "cancelled" },
          "crew.employeeId": employeeId,
        })
          .select("crew code shift")
          .lean()
      : null,
  ]);
  // Extra views for the driver portal (/checkin), worker requests only.
  const portal = employee
    ? await Promise.all([
        portalWeeks(employee, projectId, date),
        portalTeam(employee, projectId, date),
        vacationSummary(employee, projectId, Number(date.slice(0, 4))),
        leaveCategoriesFor(projectId),
        myLeaves(employee, projectId, date),
      ]).then(async ([weeks, shiftTeam, vacation, leaveCategories, leaveRequests]) => ({
        weeks, shiftTeam, vacation, leaveCategories, leaveRequests,
        changes: await scheduleChanges(employee, weeks, date),
        templates: project.shiftTemplates ?? [],
        profile: { name: employee.name, jobRole: employee.jobRole, shift: employee.shiftTiming, ldap: employee.ldap },
      }))
    : null;
  const teammates = crew
    ? await Employee.find({ projectId, _id: { $in: crew.crew.map((c) => c.employeeId) } })
        .select("name jobRole")
        .lean()
    : [];
  const schedule = employee
    ? Array.from({ length: 28 }, (_, i) => {
        const d = addDays(date, i);
        const day = driverDay(
          d,
          employee,
          days.find((v) => v.date === d),
          approvedDays.some((l) => l.startDate <= d && l.endDate >= d),
        );
        return {
          ...day,
          confirmed: confirmations.some((c) => c.date === d && c.shift === day.shift && !!c.ot === day.ot),
        };
      })
    : [];
  return Response.json({
    date,
    rights,
    staff,
    marks,
    schedule,
    confirmations,
    team: crew
      ? {
          code: crew.code,
          people: teammates.map((t) => ({
            name: t.name,
            role: crew.crew.find((c) => c.employeeId.equals(t._id))?.role || t.jobRole,
          })),
        }
      : null,
    native: nativeMode(project.slug),
    portal,
    depot: rights.settings ? project.depot : undefined,
    fenced: !!project.depot,
    leaves: leaves.map((l) => ({
      ...l,
      documentId: rights.documents ? l.documentId : undefined,
      hrBy: undefined,
      cleared: !!l.hrBy,
    })),
    items: items.map((i) => {
      const values = [...i.votes.values()];
      return {
        id: i.id,
        version: i.__v,
        employeeId: i.employeeId,
        kind: i.kind,
        date: i.date,
        endDate: i.endDate,
        selected: employeeId ? i.selected.includes(String(employeeId)) : false,
        volunteers:
          rights.manage && i.kind === "Poll"
            ? [...i.votes]
                .filter(([, v]) => v === "Yes")
                .map(([key]) => ({ id: key, selected: i.selected.includes(key) }))
            : undefined,
        text: i.text,
        shift: i.shift,
        minutes: i.minutes,
        assigned: i.assigned,
        stage: i.stage,
        archived: i.archived,
        mine: i.creator === user.id,
        vote: i.votes.get(String(employeeId)) ?? i.votes.get(user.id),
        yes: values.filter((v) => v === "Yes").length,
        no: values.filter((v) => v === "No").length,
        history: i.history,
        createdAt: (i as unknown as { createdAt?: Date }).createdAt,
        documents: (i.documents ?? []).map((d) => ({ id: String(d.id), title: d.title })),
        review: mayReview(
          i.stage,
          user.id,
          i.creator === user.id,
          i.hrBy ?? undefined,
          rights.hr,
          rights.ops,
        ),
      };
    }),
  });
});

const coords = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const schema = z.object({
  action: z.enum([
    "in",
    "out",
    "confirm",
    "ackSchedule",
    "alertProof",
    "breathRequest",
    "reviewSafety",
    "changeRequest",
    "selectVolunteer",
    "depot",
    "create",
    "edit",
    "claim",
    "reply",
    "approve",
    "deny",
    "close",
    "archive",
    "restore",
    "vote",
    "apply",
    "clearLeave",
    "rejectLeave",
    "locate",
    "attach",
  ]),
  id: id.optional(),
  alertMeter: z.enum(["pass", "fail"]).optional(),
  /** Driver's reason for a late / early check-in or an early check-out. */
  reason: z.string().trim().max(500).optional(),
  breathalyzerValue: z.number().min(0).max(5).optional(),
  version: z.number().int().nonnegative().optional(),
  employeeId: id.optional(),
  text: z.string().trim().max(1500).default(""),
  kind: z.enum(topics).optional(),
  date: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  documentId: id.optional(),
  expectedShift: z.string().max(150).optional(),
  ot: z.boolean().optional(),
  shift: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  minutes: z.number().int().min(1).max(1440).optional(),
  site: coords.extend({ radius: z.number().min(10).max(5000) }).optional(),
  position: coords.extend({ accuracy: z.number().nonnegative() }).optional(),
});

export const POST = withApi(async (req: Request, ctx: Context) => {
  const { project, projectId, user, employee, role, rights, date, time } = await scope(req, ctx);
  const b = await parseBody(req, schema);
  const { action, text } = b;
  const actor = new Types.ObjectId(user.id);
  const denied = () => jsonError(403, "You cannot perform this action");
  const conflict = () => jsonError(409, "This record changed. Refresh and try again.");
  const done = async (entityId: string, summary: string, entity = "daily") => {
    await logAudit({
      projectId,
      actorId: actor,
      actorName: user.name,
      actorRole: role,
      entity,
      entityId,
      action: "daily." + action,
      summary,
    });
    return Response.json({ ok: true, id: entityId });
  };
  // Bell alerts for staff. Only for what a worker does (staff actions don't
  // ping staff); the worker sees staff decisions in their own portal.
  const DESK = `/p/${project.slug}/daily-check`;
  const HANDLERS = ["manage:daily", "review:hr", "review:operations"];
  const alert = (perms: string[], text: string, href = DESK) => notifyStaff(projectId, perms, text, href, user.id);
  if (action === "reviewSafety") {
    if (!rights.markSafety || !b.employeeId || !b.date || !b.alertMeter || b.breathalyzerValue == null)
      return denied();
    if (await Employee.exists({ _id: b.employeeId, projectId, email: user.email })) return denied();
    const result = await Attendance.findOneAndUpdate(
      {
        projectId,
        employeeId: b.employeeId,
        date: b.date,
        source: "portal",
        approvalStatus: "pending",
        markedBy: { $ne: actor },
        driverProof: { $ne: null },
        breathRequestedAt: { $ne: null },
        breathalyzerValue: null,
        // A depot specialist's result (a POSITIVE has no reading) is final here.
        breathResult: null,
        alertMeter: null,
      },
      { $set: { alertMeter: b.alertMeter, breathalyzerValue: b.breathalyzerValue } },
    );
    if (!result) return conflict();
    return done(result.id, "Staff recorded pre-shift checks · " + b.date, "attendance");
  }
  if (action === "confirm") {
    if (!employee || !b.date || b.date < date || b.date > addDays(date, 27)) return denied();
    const filter = { projectId, employeeId: employee._id, date: b.date };
    const [plan, leave] = await Promise.all([
      RosterDay.findOne(filter),
      LeaveRequest.exists({
        projectId,
        employeeId: employee._id,
        status: "approved",
        startDate: { $lte: b.date },
        endDate: { $gte: b.date },
      }),
    ]);
    const day = driverDay(b.date, employee, plan, !!leave);
    if (!day.working || day.shift === "Unassigned" || day.shift !== b.expectedShift || day.ot !== b.ot)
      return conflict();
    const confirmed = await ShiftConfirmation.findOneAndUpdate(
      filter,
      { $set: { shift: day.shift, ot: day.ot, actor } },
      { upsert: true, new: true },
    );
    return done(confirmed.id, "Shift confirmed · " + b.date + " · " + day.shift);
  }
  if (action === "alertProof" || action === "breathRequest") {
    if (!employee || !b.date || !nativeMode(project.slug)) return denied();
    const filter = {
      projectId,
      employeeId: employee._id,
      date: b.date,
      source: "portal",
      markedBy: actor,
      approvalStatus: "pending" as const,
      checkOut: null,
    };
    const mark = await Attendance.findOne(filter);
    if (!mark || !mark.checkIn || mark.breathRequestedAt) return conflict();
    if (action === "alertProof") {
      if (mark.driverProof || !b.documentId) return conflict();
      const proof = await DocumentModel.findOne({
        _id: b.documentId,
        employeeId: employee._id,
        projectId,
        uploadedBy: actor,
        deletedAt: null,
        status: "pending",
        mime: { $in: ["image/png", "image/jpeg", "image/webp"] },
        createdAt: { $gte: mark.createdAt },
      });
      if (!proof) return jsonError(400, "Upload a new Alertmeter image for this shift.");
      const saved = await Attendance.updateOne(
        { ...filter, driverProof: null },
        { $set: { driverProof: proof._id, driverProofAt: new Date(), breathRequestedAt: new Date(), ...(b.alertMeter ? { driverAlertMeter: b.alertMeter } : {}) } },
      );
      if (!saved.modifiedCount) return conflict();
    } else {
      // Kept for old clients only: the Alertmeter photo already queues the driver.
      if (!mark.driverProof) return jsonError(409, "Submit Alertmeter evidence first.");
      const saved = await Attendance.updateOne(
        { ...filter, driverProof: mark.driverProof, breathRequestedAt: null },
        { $set: { breathRequestedAt: new Date() } },
      );
      if (!saved.modifiedCount) return conflict();
    }
    await alert(["manage:attendance"], action === "alertProof"
      ? `📷 ${employee.name} sent the Alertmeter photo and is waiting for the breathalyzer · ${b.date}`
      : `🌬️ ${employee.name} is waiting for a breathalyzer test · ${b.date}`);
    return done(
      mark.id,
      action === "alertProof" ? "Alertmeter evidence submitted" : "Breathalyzer check requested",
      "attendance",
    );
  }
  if (action === "ackSchedule") {
    if (!employee) return denied();
    await acknowledgeSchedule(employee, await portalWeeks(employee, projectId, date), date);
    return Response.json({ ok: true });
  }
  if (action === "locate") {
    // "Test my location": tells the driver whether a check-in here would be
    // accepted. Nothing is stored.
    if (!employee) return denied();
    const p = b.position;
    if (!project.depot) return Response.json({ fenced: false, inside: true });
    if (!p) return jsonError(400, "Location unavailable");
    return Response.json({ fenced: true, ...depotCheck(project.depot, p) });
  }
  if (action === "depot") {
    if (!rights.settings || !b.site) return denied();
    await Project.updateOne({ _id: projectId }, { $set: { depot: b.site } });
    return done(String(projectId), "Updated depot boundary", "project");
  }
  if (action === "in" || action === "out") {
    if (!employee || !nativeMode(project.slug)) return denied();
    const p = b.position;
    if (project.depot) {
      if (!p) return jsonError(400, "Your location is needed to check in. Allow location for this site and try again.");
      const where = depotCheck(project.depot, p);
      if (!where.inside) return Response.json({ error: depotRefusal(where), location: where }, { status: 400 });
    }
    const employeeId = employee._id;
    async function syncCrew(day: string) {
      const entries = await Attendance.find({
        projectId,
        date: day,
        checkIn: { $exists: true },
        approvalStatus: { $ne: "rejected" },
      }).lean();
      await syncTeamShiftsFromAttendance(
        projectId,
        day,
        entries.map((m) => ({
          employeeId: String(m.employeeId),
          status: m.status,
          checkIn: m.checkIn,
          checkOut: m.checkOut,
          productiveHours: workedHours(m.checkIn, m.checkOut, m.breakMinutes) ?? undefined,
        })),
      );
    }
    const open = await Attendance.findOne({
      projectId,
      employeeId,
      source: "portal",
      checkIn: { $exists: true },
      checkOut: null,
      approvalStatus: "pending",
    }).sort({ date: -1 });
    if (action === "in") {
      if (open) return jsonError(409, "Check out of the previous shift first");
      const [day, existing, leave] = await Promise.all([
        RosterDay.findOne({ projectId, employeeId, date }),
        Attendance.exists({ projectId, employeeId, date }),
        LeaveRequest.exists({
          projectId,
          employeeId,
          status: "approved",
          startDate: { $lte: date },
          endDate: { $gte: date },
        }),
      ]);
      // A driver called in on a scheduled day off may still check in (it is
      // reviewed like any portal mark); leave and sick days stay blocked.
      if (existing) return jsonError(409, "You are already marked for today. Ask your lead to review attendance.");
      if (leave || day?.kind === "vacation" || day?.kind === "sick")
        return jsonError(409, "You are on leave today. Ask your lead if you are working.");
      const planned = driverDay(date, employee, day);
      const shift = planned.working && parseShiftRange(planned.shift) ? planned.shift : employee.shiftTiming || planned.shift;
      // Late or early beyond the grace period (scheduled days only): the
      // driver must give a reason, which is saved with the mark.
      const offset = planned.working ? checkInOffset(shift, time) : null;
      const offPunctual = offset != null && Math.abs(offset) > PUNCTUAL_GRACE;
      if (offPunctual && !b.reason)
        return Response.json({
          error: offset! > 0 ? `You are ${fmtMinutes(offset!)} late. Give a reason to check in.` : `You are ${fmtMinutes(offset!)} early. Give a reason to check in.`,
          need: "checkInReason", kind: offset! > 0 ? "late" : "early", minutes: Math.abs(offset!), shift, time,
        }, { status: 428 });
      try {
        const mark = await Attendance.create({
          ...(offset != null ? { checkInOffsetMinutes: offset } : {}),
          ...(offPunctual ? { checkInReason: b.reason } : {}),
          projectId,
          employeeId,
          date,
          shift,
          checkIn: time,
          source: "portal",
          status: deriveAttendanceStatus(shift, time, null) ?? "present",
          approvalStatus: "pending",
          markedBy: actor,
        });
        await syncCrew(date).catch((e) => console.error("Team shift update failed", e));
        if (offPunctual && offset! > 0)
          await alert(["manage:attendance"], `⏰ ${employee.name} checked in ${fmtMinutes(offset!)} late (${time}, shift ${shift}): ${b.reason!.slice(0, 80)}`, `/p/${project.slug}/attendance`);
        return done(mark.id, "Checked in · " + date + " " + time +
          (offPunctual ? ` · ${fmtMinutes(Math.abs(offset!))} ${offset! > 0 ? "late" : "early"} · reason: ${b.reason}` : ""), "attendance");
      } catch (e) {
        if ((e as { code?: number }).code === 11000) return conflict();
        throw e;
      }
    }
    if (!open || !open.checkIn || open.markedBy?.toString() !== user.id || open.approvalStatus !== "pending")
      return jsonError(409, "No open pending check-in. Contact your lead for corrections.");
    if (
      (open.date !== date && (open.date !== addDays(date, -1) || time >= open.checkIn)) ||
      (open.date === date && time <= open.checkIn)
    )
      return jsonError(
        409,
        "Check the shift duration with your lead. Check-out must be 1 minute to 24 hours after arrival.",
      );
    // Leaving before the minimum shift: confirm in the portal, then a reason.
    const worked = minutesBetween(open.checkIn, time);
    const early = worked < MIN_SHIFT_MINUTES;
    if (early && !b.reason)
      return Response.json({
        error: `You have worked ${fmtMinutes(worked)}, less than ${MIN_SHIFT_MINUTES / 60} hours. Give a reason to check out early.`,
        need: "earlyCheckOutReason", workedMinutes: worked, remainingMinutes: MIN_SHIFT_MINUTES - worked, checkIn: open.checkIn, time,
      }, { status: 428 });
    const saved = await Attendance.updateOne(
      {
        _id: open._id,
        projectId,
        source: "portal",
        approvalStatus: "pending",
        updatedAt: open.updatedAt,
        checkOut: null,
      },
      {
        $set: {
          checkOut: time,
          ...(early ? { earlyCheckOutWorkedMinutes: worked, earlyCheckOutReason: b.reason } : {}),
          shiftHours: workedHours(open.checkIn, time),
          status: deriveAttendanceStatus(open.shift, open.checkIn, time),
        },
      },
    );
    if (!saved.modifiedCount) return conflict();
    await syncCrew(open.date).catch((e) => console.error("Team shift update failed", e));
    if (early)
      await alert(["manage:attendance"], `🚪 ${employee.name} checked out early after ${fmtMinutes(worked)} (${open.checkIn}–${time}): ${b.reason!.slice(0, 80)}`, `/p/${project.slug}/attendance`);
    return done(open.id, "Checked out · " + date + " " + time +
      (early ? ` · early after ${fmtMinutes(worked)} · reason: ${b.reason}` : ""), "attendance");
  }
  if (action === "clearLeave" || action === "rejectLeave") {
    if (!rights.hr || !rights.leave || !b.id) return denied();
    const filter = {
      _id: b.id,
      projectId,
      requiresHR: true,
      status: "pending" as const,
      hrBy: { $exists: false },
    };
    const leave = await LeaveRequest.findOne(filter);
    if (!leave) return conflict();
    if (await Employee.exists({ _id: leave.employeeId, projectId, email: user.email })) return denied();
    if (action === "rejectLeave" && !text) return jsonError(400, "Enter a reason");
    const result = await LeaveRequest.updateOne(filter, {
      $set:
        action === "clearLeave"
          ? { hrBy: actor, hrAt: new Date() }
          : { status: "rejected", decidedBy: actor, decidedAt: new Date(), decisionNote: text },
    });
    if (!result.modifiedCount) return conflict();
    if (action === "clearLeave") {
      const who = await Employee.findById(leave.employeeId).select("name").lean();
      await alert(["review:operations"],
        `🏖️ HR checked ${who?.name ?? "a worker"}'s ${leave.categoryName ?? "leave"} (${leave.startDate} → ${leave.endDate}) — needs Operations`,
        `/p/${project.slug}/leave`);
    }
    return done(
      b.id,
      action === "clearLeave" ? "HR cleared leave for Operations" : "HR declined leave",
      "leave",
    );
  }
  const event = { actor: user.name, action, note: text, at: new Date() };
  if (action === "create") {
    const { kind, shift, minutes } = b;
    if (!kind || !text || !b.date) return jsonError(400, "Choose a topic, date and description");
    if (b.endDate && (b.endDate < b.date || rosterChange(kind) || broadcast(kind)))
      return jsonError(400, "Use a valid date range. Roster changes use one day.");
    const shared = broadcast(kind);
    if (!rights.manage && (!employee || shared || kind === "Document")) return denied();
    const employeeId = shared ? undefined : (employee?._id ?? b.employeeId);
    if (
      !shared &&
      (!employeeId || !(await Employee.exists({ _id: employeeId, projectId, status: "active" })))
    )
      return denied();
    if (
      (kind === "Shift change" || kind === "Overtime") &&
      (!shift || !parseShiftRange(shift) || shift.slice(0, 5) === shift.slice(6))
    )
      return jsonError(400, "Enter the new shift as HH:MM-HH:MM");
    if ((kind === "Partial shift" || kind === "Overtime") && !minutes)
      return jsonError(400, "Enter the number of minutes");
    const row = await DailyItem.create({
      projectId,
      employeeId,
      creator: user.id,
      date: b.date,
      endDate: b.endDate,
      kind,
      text,
      shift,
      minutes,
      stage: shared || kind === "Document" ? "Open" : "HR",
      history: [event],
    });
    if (employee && !shared)
      await alert(kind === "Issue" ? ["manage:daily", "review:hr"] : ["review:hr"], kind === "Issue"
        ? `🚨 ${employee.name} reported an issue · ${b.date}: ${text.slice(0, 80)}`
        : `📨 New ${kind} request from ${employee.name} · ${b.date}`);
    return done(row.id, "Created " + kind + " for " + b.date);
  }
  if (!b.id) return jsonError(400, "Missing request");
  const row = await DailyItem.findOne({ _id: b.id, projectId });
  if (!row) return jsonError(404, "Request unavailable");
  const own = employee && String(row.employeeId) === String(employee._id);
  const shared = broadcast(row.kind);
  if (!rights.manage && !rights.hr && !rights.ops && !(employee && (own || shared))) return denied();
  if (row.archived && action !== "restore") return denied();
  // Votes are independent per worker, so they skip the version check: with
  // it, every vote bumped __v and the next driver on a stale page got
  // "This record changed" for a poll that hadn't changed for them.
  if (action === "vote") {
    if (!employee || row.kind !== "Poll" || row.stage !== "Open" || !["Yes", "No"].includes(text))
      return denied();
    const result = await DailyItem.updateOne(
      { _id: b.id, projectId, kind: "Poll", stage: "Open", archived: false },
      {
        $set: { ["votes." + employee._id]: text },
        $inc: { __v: 1 },
        ...(text === "No" ? { $pull: { selected: String(employee._id) } } : {}),
      },
    );
    if (!result.matchedCount) return conflict();
    return done(row.id, "Responded to poll");
  }
  if (row.__v !== b.version) return conflict();
  const active = ["HR", "Operations", "Open"].includes(row.stage);
  switch (action) {
    case "archive":
    case "restore":
      if (!rights.archive) return denied();
      row.archived = action === "archive";
      break;
    case "attach": {
      // The worker adds a document to their own open request.
      if (!employee || !own || shared || !active || !b.documentId) return denied();
      const doc = await DocumentModel.findOne({
        _id: b.documentId, projectId, employeeId: employee._id, uploadedBy: actor, deletedAt: null,
      }).select("title");
      if (!doc) return jsonError(400, "Upload the document first");
      if (row.documents.some((d) => String(d.id) === String(doc._id))) return conflict();
      row.documents.push({ id: doc._id, title: doc.title });
      event.note = "Document added · " + doc.title;
      break;
    }
    case "selectVolunteer":
      if (
        !rights.manage ||
        row.kind !== "Poll" ||
        row.stage !== "Open" ||
        !b.employeeId ||
        row.votes.get(b.employeeId) !== "Yes" ||
        !(await Employee.exists({ _id: b.employeeId, projectId, status: "active" }))
      )
        return denied();
      if (row.selected.includes(b.employeeId)) row.selected = row.selected.filter((s) => s !== b.employeeId);
      else row.selected.push(b.employeeId);
      break;
    case "changeRequest":
      if (!own || shared || !text || !["HR", "Operations", "Approved"].includes(row.stage)) return denied();
      row.stage = "HR";
      row.hrBy = undefined;
      event.note = "Change or cancellation requested · " + text;
      break;
    case "claim":
      if (!rights.manage || shared || !active) return denied();
      row.assigned = user.name;
      break;
    case "edit":
      if (!text || !active || (!rights.manage && !(own && row.stage === "HR" && row.creator === user.id)))
        return denied();
      if (row.kind === "Poll" && row.votes.size) return jsonError(409, "A poll with votes cannot be edited");
      row.text = text;
      if (row.stage === "Operations") {
        row.stage = "HR";
        row.hrBy = undefined;
      }
      break;
    case "reply":
      if (shared || (!own && !rights.manage) || !text || row.stage === "Closed") return denied();
      break;
    case "close":
      if (!rights.manage || !["Open", "Approved", "Denied", "Applied"].includes(row.stage)) return denied();
      row.stage = "Closed";
      break;
    case "approve":
    case "deny": {
      const subject =
        !!row.employeeId && !!(await Employee.exists({ _id: row.employeeId, projectId, email: user.email }));
      if (
        !mayReview(
          row.stage,
          user.id,
          subject || user.id === row.creator,
          row.hrBy ?? undefined,
          rights.hr,
          rights.ops,
        )
      )
        return denied();
      if (action === "deny") {
        if (!text) return jsonError(400, "Enter a reason for the worker");
        row.stage = "Denied";
      } else if (row.stage === "HR") {
        row.hrBy = user.id;
        row.stage = "Operations";
      } else row.stage = "Approved";
      break;
    }
    case "apply": {
      if (
        !rights.roster ||
        !rights.ops ||
        row.stage !== "Approved" ||
        !rosterChange(row.kind) ||
        !row.employeeId
      )
        return denied();
      const filter = { projectId, employeeId: row.employeeId, date: row.date };
      if (await Attendance.exists(filter))
        return jsonError(409, "Attendance already exists. Review in Shift Roster Plan.");
      const prior = await RosterDay.findOne(filter);
      if (prior && prior.batchId !== row.id)
        return jsonError(409, "Existing plan protected. Review the change in Shift Roster Plan.");
      if (
        await LeaveRequest.exists({
          projectId,
          employeeId: row.employeeId,
          status: "approved",
          startDate: { $lte: row.date },
          endDate: { $gte: row.date },
        })
      )
        return jsonError(409, "This date is covered by approved leave.");
      let createdDay: Types.ObjectId | null = null;
      try {
        // All-or-nothing without needing a replica set (lib/atomic.ts): if
        // the request can't be saved, the roster day it just wrote goes too.
        await runAtomic(async (session) => {
          if (!prior)
            [{ _id: createdDay }] = await RosterDay.create(
              [
                {
                  ...filter,
                  kind: row.kind === "Day off" ? "off" : "work",
                  shift: row.kind === "Day off" ? undefined : (row.shift ?? undefined),
                  ot: row.kind === "Overtime",
                  source: "manual",
                  batchId: row.id,
                  updatedBy: actor,
                },
              ],
              { session },
            );
          row.stage = "Applied";
          row.history.push(event);
          await row.save({ session });
        }, async () => {
          if (createdDay) await RosterDay.deleteOne({ _id: createdDay, batchId: row.id });
        });
      } catch (error) {
        if ((error as Error).name === "VersionError" || (error as { code?: number }).code === 11000)
          return conflict();
        throw error;
      }
      return done(row.id, "Applied " + row.kind + " to roster · " + row.date);
    }
    default:
      return denied();
  }
  row.history.push(event);
  try {
    await row.save();
  } catch (e) {
    if ((e as Error).name === "VersionError") return conflict();
    throw e;
  }
  const who = own ? employee!.name : null;
  if (action === "approve" && row.stage === "Operations")
    await alert(["review:operations"], `✅ HR checked a ${row.kind} request · ${row.date} — needs Operations`);
  else if (who && action === "changeRequest")
    await alert(["review:hr"], `🔁 ${who} asked to change or cancel their ${row.kind} request · ${row.date}`);
  else if (who && action === "reply")
    await alert(HANDLERS, `💬 ${who} replied on their ${row.kind} request · ${row.date}`);
  else if (who && action === "attach")
    await alert(HANDLERS, `📎 ${who} added a document to their ${row.kind} request · ${row.date}`);
  return done(row.id, action + " · " + row.kind + " · " + row.date);
});
