import { cookies } from "next/headers";
import { z } from "zod";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { checkDriverLogin, sessionCookieValue, sessionCookieOptions, DRIVER_COOKIE, activeEmployeesFor } from "@/lib/driver-auth";
import { logAudit } from "@/lib/audit";

const body = z.object({ ldap: z.string().trim().min(1).max(80), pin: z.string().trim().max(12) });

/** Driver sign-in with LDAP + PIN (separate from staff logins). */
export const POST = withApi(async (req: Request) => {
  const { ldap, pin } = await parseBody(req, body);
  const result = await checkDriverLogin(ldap, pin);
  if (!result.ok) return jsonError(result.status, result.error);
  (await cookies()).set(DRIVER_COOKIE, sessionCookieValue(result.ldap, result.version), sessionCookieOptions);
  const [e] = await activeEmployeesFor(result.ldap);
  if (e)
    await logAudit({
      projectId: e.projectId, actorId: e._id.toString(), actorName: e.name, actorRole: "DRIVER",
      action: "driver.login", entity: "employee", entityId: e._id.toString(),
      summary: `${e.name} signed in to driver attendance${result.mustReset ? " (starting PIN)" : ""}`,
      ip: clientIp(req),
    });
  return Response.json({ ok: true, mustReset: result.mustReset });
});
