import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireAdmin } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateRolePermissionsSchema } from "@/lib/validators";
import { RolePermission } from "@/lib/models";
import { getEffectiveMatrix, clearPermissionCache } from "@/lib/permissions";
import { PROJECT_ROLES, type ProjectRole } from "@/lib/constants";
import { logAudit } from "@/lib/audit";

/** The enforced matrix (defaults + overrides) and which roles are customized. */
export const GET = withApi(async () => {
  await requireAdmin();
  const { matrix, overridden } = await getEffectiveMatrix();
  return NextResponse.json({ matrix, overridden });
});

/** Replace one role's permission set. Setting it back to the code default
 *  still stores an override — use DELETE to reset. */
export const PATCH = withApi(async (req: Request) => {
  const { session } = await requireAdmin();
  const body = await parseBody(req, updateRolePermissionsSchema);

  const before = (await getEffectiveMatrix()).matrix[body.role];
  await RolePermission.findOneAndUpdate(
    { role: body.role },
    { $set: { permissions: body.permissions, updatedBy: new Types.ObjectId(session.id) } },
    { upsert: true }
  );
  clearPermissionCache();

  const added = body.permissions.filter((p) => !before.includes(p));
  const removed = before.filter((p) => !body.permissions.includes(p));
  await logAudit({
    actorId: session.id, actorName: session.name, action: "rbac.update",
    entity: "role", entityId: body.role,
    summary: `${body.role} permissions changed${added.length ? ` (+${added.join(", +")})` : ""}${removed.length ? ` (-${removed.join(", -")})` : ""}`,
    ip: clientIp(req),
  });
  const { matrix, overridden } = await getEffectiveMatrix();
  return NextResponse.json({ ok: true, matrix, overridden });
});

/** Reset one role (?role=X) or every role back to the code defaults. */
export const DELETE = withApi(async (req: Request) => {
  const { session } = await requireAdmin();
  const roleParam = new URL(req.url).searchParams.get("role");
  if (roleParam && !PROJECT_ROLES.includes(roleParam as ProjectRole)) {
    return jsonError(400, "Unknown role");
  }
  const role = roleParam as ProjectRole | null;
  await RolePermission.deleteMany(role ? { role } : {});
  clearPermissionCache();

  await logAudit({
    actorId: session.id, actorName: session.name, action: "rbac.reset",
    entity: "role", entityId: role ?? "all",
    summary: role
      ? `${role} permissions reset to default`
      : "All role permissions reset to defaults",
    ip: clientIp(req),
  });
  const { matrix, overridden } = await getEffectiveMatrix();
  return NextResponse.json({ ok: true, matrix, overridden });
});
