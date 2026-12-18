import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { resetEmployeePasswordSchema } from "@/lib/validators";
import { Employee, User } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Manager-scoped password reset for a roster member's login account —
 *  matched strictly by the employee's own email (never client-supplied),
 *  same trust boundary as getOwnEmployees(). Deliberately can't touch a
 *  global ADMIN account: that always goes through the Admin console, even
 *  if the admin happens to also have a roster row in this project. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, resetEmployeePasswordSchema);

    const employee = await Employee.findOne({ _id: id, projectId: project._id });
    if (!employee) return jsonError(404, "Employee not found");
    if (!employee.email) return jsonError(400, "This team member has no email on file — add one first");

    const account = await User.findOne({ email: employee.email });
    if (!account) return jsonError(404, "No login account linked to this email yet");
    if (account.globalRole === "ADMIN") {
      return jsonError(403, "Administrator accounts can only be reset from the Admin console");
    }

    account.passwordHash = await bcrypt.hash(body.newPassword, 12);
    account.mustChangePassword = body.mustChangePassword;
    await account.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "employee.reset_password", entity: "user",
      entityId: account._id.toString(),
      summary: `Reset login password for ${employee.name} (${account.email})`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
