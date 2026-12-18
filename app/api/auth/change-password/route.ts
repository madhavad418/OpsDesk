import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { requireUser } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { changePasswordSchema } from "@/lib/validators";
import { logAudit } from "@/lib/audit";

export const POST = withApi(async (req: Request) => {
  const { dbUser } = await requireUser();
  const body = await parseBody(req, changePasswordSchema);

  const ok = await bcrypt.compare(body.currentPassword, dbUser.passwordHash);
  if (!ok) return jsonError(400, "Current password is incorrect");

  dbUser.passwordHash = await bcrypt.hash(body.newPassword, 12);
  dbUser.mustChangePassword = false;
  await dbUser.save();

  await logAudit({
    actorId: dbUser._id,
    actorName: dbUser.name,
    action: "auth.change_password",
    entity: "auth",
    summary: `${dbUser.name} changed their password`,
    ip: clientIp(req),
  });
  return NextResponse.json({ ok: true });
});
