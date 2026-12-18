import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, clientIp } from "@/lib/api-helpers";
import { incidentSchema } from "@/lib/validators";
import { Incident, Vehicle, Employee } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Safety incidents — accidents, near misses, injuries, damage. Readable by
 *  anyone who can see the roster; logging one needs manage:roster. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:roster");
    const [rows, vehicles, people] = await Promise.all([
      Incident.find({ projectId: project._id }).sort({ occurredOn: -1, createdAt: -1 }).limit(200).lean(),
      Vehicle.find({ projectId: project._id }).select("code").lean(),
      Employee.find({ projectId: project._id }).select("name").lean(),
    ]);
    const vName = new Map(vehicles.map((v) => [v._id.toString(), v.code]));
    const eName = new Map(people.map((e) => [e._id.toString(), e.name]));
    return NextResponse.json({
      incidents: rows.map((r) => ({
        id: r._id.toString(), occurredOn: r.occurredOn, type: r.type, severity: r.severity,
        status: r.status, title: r.title, description: r.description ?? "",
        vehicleId: r.vehicleId?.toString() ?? null, vehicleCode: r.vehicleId ? vName.get(r.vehicleId.toString()) ?? null : null,
        employeeId: r.employeeId?.toString() ?? null, employeeName: r.employeeId ? eName.get(r.employeeId.toString()) ?? null : null,
        action: r.action ?? "", actionDue: r.actionDue ?? "", closedAt: r.closedAt,
      })),
    });
  }
);

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, incidentSchema);

    const created = await Incident.create({
      ...body,
      vehicleId: body.vehicleId ? new Types.ObjectId(body.vehicleId) : undefined,
      employeeId: body.employeeId ? new Types.ObjectId(body.employeeId) : undefined,
      closedAt: body.status === "closed" ? new Date() : undefined,
      projectId: project._id,
      reportedBy: new Types.ObjectId(user.id),
    });

    // An accident with a vehicle takes that vehicle off the road until someone
    // says otherwise — the fleet board must not keep showing it as ready.
    if (body.vehicleId && (body.type === "accident" || body.type === "vehicle_damage")) {
      await Vehicle.updateOne(
        { _id: body.vehicleId, projectId: project._id, status: "operational" },
        { $set: { status: "broken_down", issue: `Incident: ${body.title}`, issueSince: new Date() } }
      );
    }

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "incident.create", entity: "project", entityId: created._id.toString(),
      summary: `Logged ${body.severity} ${body.type.replace(/_/g, " ")} on ${body.occurredOn}: ${body.title}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: created._id.toString() }, { status: 201 });
  }
);
