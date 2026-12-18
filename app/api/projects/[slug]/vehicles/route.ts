import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { vehicleSchema, vehicleTargetsSchema } from "@/lib/validators";
import { Vehicle, Employee, Project } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** The fleet: what is on the road, what is off it, and who is driving what.
 *
 *  Read is open to anyone who can see the roster — a shift lead needs to know
 *  a car is down without being able to edit the fleet. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:roster");

    const [vehicles, drivers] = await Promise.all([
      Vehicle.find({ projectId: project._id }).sort({ code: 1 }).lean(),
      Employee.find({ projectId: project._id, status: "active" }).select("name jobRole shiftTiming").lean(),
    ]);
    const nameById = new Map(drivers.map((d) => [d._id.toString(), d.name]));

    return NextResponse.json({
      shiftTemplates: project.shiftTemplates ?? [],
      targets: project.vehicleTargets ?? {},
      drivers: drivers.map((d) => ({
        id: d._id.toString(), name: d.name, jobRole: d.jobRole, shiftTiming: d.shiftTiming ?? "",
      })),
      vehicles: vehicles.map((v) => ({
        id: v._id.toString(), code: v.code, plate: v.plate ?? "", model: v.model ?? "",
        status: v.status, safetyHold: !!v.safetyHold, safetyHoldReason: v.safetyHoldReason ?? "", shift: v.shift ?? "",
        assignedTo: v.assignedTo?.toString() ?? null,
        assignedToName: v.assignedTo ? nameById.get(v.assignedTo.toString()) ?? null : null,
        issue: v.issue ?? "",
        // Computed here rather than in the browser: rendering a clock read is
        // impure, and the server already knows the answer.
        daysDown: v.issueSince
          ? Math.max(0, Math.round((Date.now() - new Date(v.issueSince).getTime()) / 86400000))
          : null,
        lastServiceOn: v.lastServiceOn ?? "", nextServiceOn: v.nextServiceOn ?? "", notes: v.notes ?? "",
      })),
    });
  }
);

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, vehicleSchema);

    const clash = await Vehicle.findOne({ projectId: project._id, code: body.code.trim() });
    if (clash) return jsonError(409, `${body.code} already exists in this fleet`);

    const created = await Vehicle.create({
      ...body,
      code: body.code.trim(),
      assignedTo: body.assignedTo ? new Types.ObjectId(body.assignedTo) : undefined,
      // Stamp when a fault started, so "down for 3 days" is answerable later.
      issueSince: body.status !== "operational" ? new Date() : undefined,
      projectId: project._id,
      createdBy: new Types.ObjectId(user.id),
    });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "vehicle.create", entity: "employee", entityId: created._id.toString(),
      summary: `Added vehicle ${created.code}${created.shift ? ` on ${created.shift}` : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: created._id.toString() }, { status: 201 });
  }
);

/** How many vehicles each shift should have on the road. */
export const PUT = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project: ctxProject, user, role } = await requireProjectAccess(slug, "manage:roster");
    const { targets } = await parseBody(req, vehicleTargetsSchema);

    const project = await Project.findById(ctxProject._id);
    if (!project) return jsonError(404, "Project not found");
    // A shift set to 0 is dropped rather than stored, so "no target" and
    // "target of zero" don't end up meaning different things.
    project.vehicleTargets = Object.fromEntries(Object.entries(targets).filter(([, v]) => v > 0));
    project.markModified("vehicleTargets");
    await project.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "vehicle.targets", entity: "project", entityId: project._id.toString(),
      summary: `Set vehicles required per shift: ${
        Object.entries(project.vehicleTargets).map(([k, v]) => `${k} ${v}`).join(", ") || "none"
      }`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, targets: project.vehicleTargets });
  }
);
