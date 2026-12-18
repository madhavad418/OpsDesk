import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError, clientIp } from "@/lib/api-helpers";
import { Employee } from "@/lib/models";
import { resetDriverPin } from "@/lib/driver-auth";
import { logAudit } from "@/lib/audit";

/** Put a driver back on the shared starting PIN (forgotten PIN, lockout).
 *  Signs them out everywhere; they must choose a new PIN at next sign-in. */
export const DELETE = withApi(async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
  const { slug, id } = await ctx.params;
  const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
  const employee = await Employee.findOne({ _id: id, projectId: project._id });
  if (!employee) return jsonError(404, "Employee not found");
  if (!employee.ldap) return jsonError(400, "Add an LDAP to this team member first");
  await resetDriverPin(employee.ldap);
  await logAudit({
    projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
    action: "employee.reset_driver_pin", entity: "employee", entityId: employee._id.toString(),
    summary: `Reset driver attendance PIN for ${employee.name} to the starting PIN`, ip: clientIp(req),
  });
  return Response.json({ ok: true });
});
