import { cookies } from "next/headers";
import { withApi } from "@/lib/api-helpers";
import { DRIVER_COOKIE } from "@/lib/driver-auth";

export const POST = withApi(async () => {
  (await cookies()).delete(DRIVER_COOKIE);
  return Response.json({ ok: true });
});
