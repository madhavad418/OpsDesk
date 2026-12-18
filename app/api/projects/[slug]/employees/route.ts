import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, clientIp } from "@/lib/api-helpers";
import { employeeSchema } from "@/lib/validators";
import { Employee, User } from "@/lib/models";
import { computeLeaveBalances } from "@/lib/leave-balance";
import { logAudit } from "@/lib/audit";

// Roster data drives live shift assignments — never serve a cached read.
export const dynamic = "force-dynamic";

export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:roster");
    const employees = await Employee.find({ projectId: project._id }).sort({ name: 1 }).lean();
    const emails = [...new Set(employees.map((e) => e.email).filter((e): e is string => !!e))];
    const [withLogin, balances] = await Promise.all([
      new Set(emails.length ? await User.find({ email: { $in: emails } }).distinct("email") : []),
      computeLeaveBalances(employees),
    ]);
    return NextResponse.json({
      employees: employees.map((e) => ({
        id: e._id.toString(),
        name: e.name,
        email: e.email ?? "",
        ldap: e.ldap ?? "",
        jobRole: e.jobRole,
        car: e.car ?? "",
        cohort: e.cohort ?? "",
        shiftTiming: e.shiftTiming ?? "",
        status: e.status,
        phone: e.phone ?? "",
        startDate: e.startDate,
        googleOnboardingDate: e.googleOnboardingDate, firstTravelDate: e.firstTravelDate, trainingStartDate: e.trainingStartDate,
        trainingCompletionDate: e.trainingCompletionDate, trainingResult: e.trainingResult ?? null, trainingComment: e.trainingComment ?? "",
        notes: e.notes ?? "",
        weeklyPattern: e.weeklyPattern,
        hasLogin: !!e.email && withLogin.has(e.email),
        leaveUmbrella: e.leaveUmbrella ?? null,
        deploymentBlock: e.deploymentBlock ?? null,
        leaveBalance: balances.get(e._id.toString()) ?? null,
      })),
    });
  }
);

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, employeeSchema);

    const employee = await Employee.create({
      ...body,
      email: body.email || undefined,
      projectId: project._id,
      createdBy: new Types.ObjectId(user.id),
    });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "employee.create", entity: "employee",
      entityId: employee._id.toString(),
      summary: `Added ${employee.name} (${employee.jobRole}) to roster`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: employee._id.toString() }, { status: 201 });
  }
);
