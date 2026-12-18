import { NextResponse } from "next/server";
import { DriverCredential, normalizeLdap } from "@/lib/driver-auth";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateEmployeeSchema } from "@/lib/validators";
import {
  Employee, Attendance, LeaveRequest, ComplianceControl, ComplianceRecord,
  DocumentModel, User,
} from "@/lib/models";
import { buildMatrix } from "@/lib/compliance";
import { computeLeaveBalance } from "@/lib/leave-balance";
import { latestDraws } from "@/lib/surprise";
import { logAudit } from "@/lib/audit";

export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, can } = await requireProjectAccess(slug, "view:roster");

    const employee = await Employee.findOne({ _id: id, projectId: project._id });
    if (!employee) return jsonError(404, "Employee not found");

    const [controls, records, draws, attendance, leaves, documents] = await Promise.all([
      ComplianceControl.find({ projectId: project._id, active: true }),
      ComplianceRecord.find({ projectId: project._id, employeeId: employee._id }),
      latestDraws(project._id),
      Attendance.find({ projectId: project._id, employeeId: employee._id })
        .sort({ date: -1 })
        .limit(31)
        .lean(),
      LeaveRequest.find({ projectId: project._id, employeeId: employee._id })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      can("view:documents")
        ? DocumentModel.find({ projectId: project._id, employeeId: employee._id })
            .sort({ createdAt: -1 })
            .lean()
        : Promise.resolve([]),
    ]);

    const matrix = buildMatrix([employee], controls, records, draws);
    const hasLogin = employee.email ? !!(await User.exists({ email: employee.email })) : false;
    // Driver attendance login (/checkin): "own" once they've set a PIN.
    const pinCred = employee.ldap ? await DriverCredential.findOne({ ldap: normalizeLdap(employee.ldap) }).select("pinHash lockedUntil").lean() : null;
    const driverPin = !employee.ldap ? "none" : pinCred?.pinHash ? "own" : "starting";
    const driverLocked = !!pinCred?.lockedUntil && pinCred.lockedUntil > new Date();
    const leaveBalance = await computeLeaveBalance(employee);

    return NextResponse.json({
      employee: {
        id: employee._id.toString(),
        name: employee.name,
        email: employee.email ?? "",
        ldap: employee.ldap ?? "",
        jobRole: employee.jobRole,
        car: employee.car ?? "",
        cohort: employee.cohort ?? "",
        shiftTiming: employee.shiftTiming ?? "",
        status: employee.status,
        phone: employee.phone ?? "",
        startDate: employee.startDate,
        googleOnboardingDate: employee.googleOnboardingDate, firstTravelDate: employee.firstTravelDate, trainingStartDate: employee.trainingStartDate,
        trainingCompletionDate: employee.trainingCompletionDate, trainingResult: employee.trainingResult ?? null, trainingComment: employee.trainingComment ?? "",
        notes: employee.notes ?? "",
        weeklyPattern: employee.weeklyPattern,
        hasLogin, driverPin, driverLocked,
        leaveUmbrella: employee.leaveUmbrella ?? null,
        deploymentBlock: employee.deploymentBlock ?? null,
        leaveBalance,
      },
      compliance: matrix,
      attendance: attendance.map((a) => ({
        date: a.date, status: a.status, shift: a.shift, notes: a.notes,
      })),
      leaves: leaves.map((l) => ({
        id: l._id.toString(), type: l.type, startDate: l.startDate,
        endDate: l.endDate, days: l.days, status: l.status, reason: l.reason,
      })),
      documents: documents.map((d) => ({
        id: d._id.toString(), title: d.title, filename: d.filename,
        status: d.status, createdAt: d.createdAt, mime: d.mime, size: d.size,
      })),
    });
  }
);

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, updateEmployeeSchema);

    const employee = await Employee.findOne({ _id: id, projectId: project._id });
    if (!employee) return jsonError(404, "Employee not found");

    Object.assign(employee, { ...body, email: body.email || employee.email });
    // A completion date only exists for a Completed result: Failed / cleared drops it,
    // and a completion date on its own implies Completed.
    if (body.trainingResult !== undefined && body.trainingResult !== "completed") employee.trainingCompletionDate = undefined;
    else if (body.trainingCompletionDate && employee.trainingResult !== "completed") employee.trainingResult = "completed";
    await employee.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "employee.update", entity: "employee",
      entityId: employee._id.toString(),
      summary: `Updated ${employee.name}: ${Object.keys(body).join(", ")}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);

export const DELETE = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");

    const employee = await Employee.findOne({ _id: id, projectId: project._id });
    if (!employee) return jsonError(404, "Employee not found");

    employee.status = "inactive";
    await employee.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "employee.deactivate", entity: "employee",
      entityId: employee._id.toString(),
      summary: `Deactivated ${employee.name}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
