import { cookies } from "next/headers";
import { z } from "zod";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { getDriverSession, pinProblem, setDriverPin, sessionCookieValue, sessionCookieOptions, DRIVER_COOKIE } from "@/lib/driver-auth";
import { logAudit } from "@/lib/audit";

const body = z.object({ pin: z.string().trim(), confirm: z.string().trim() });

/** Driver sets their own PIN — required after signing in with the starting PIN. */
export const POST = withApi(async (req: Request) => {
  const session = await getDriverSession();
  if (!session) return jsonError(401, "Your session has ended. Sign in again.");
  const { pin, confirm } = await parseBody(req, body);
  if (pin !== confirm) return jsonError(400, "The two PINs don't match.");
  const problem = pinProblem(pin);
  if (problem) return jsonError(400, problem);
  const version = await setDriverPin(session.ldap, pin);
  // New version = every other device signed in with the old PIN is signed out.
  (await cookies()).set(DRIVER_COOKIE, sessionCookieValue(session.ldap, version), sessionCookieOptions);
  const e = session.employees[0];
  await logAudit({
    projectId: e.projectId, actorId: e._id.toString(), actorName: e.name, actorRole: "DRIVER",
    action: "driver.pin_set", entity: "employee", entityId: e._id.toString(),
    summary: `${e.name} set a new attendance PIN`, ip: clientIp(req),
  });
  return Response.json({ ok: true });
});
