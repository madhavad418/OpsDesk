import { NextResponse } from "next/server";
import { ZodType, type ZodError } from "zod";
import { HttpError } from "./authz";

export function jsonError(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

function formatZod(err: ZodError): string {
  return err.issues
    .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
    .join("; ");
}

/** Connection-level failures (DNS, network, server selection) — the request
 *  itself was fine, the database just couldn't be reached, so it's a 503 the
 *  caller can retry, not a 500 bug. */
const DB_DOWN = new Set([
  "MongoServerSelectionError", "MongooseServerSelectionError",
  "MongoNetworkError", "MongoNetworkTimeoutError", "MongoTopologyClosedError",
]);
export function isDbUnavailable(err: unknown): boolean {
  return !!err && typeof err === "object" && DB_DOWN.has((err as { name?: string }).name ?? "");
}

/** Wrap a route handler: translate HttpError/Zod into clean JSON errors. */
export function withApi<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    try {
      return await handler(...args);
    } catch (err) {
      if (err instanceof HttpError) return jsonError(err.status, err.message);
      if (err && typeof err === "object" && "issues" in err) {
        return jsonError(400, formatZod(err as ZodError));
      }
      if (isDbUnavailable(err)) {
        console.error("[api] database unreachable:", (err as Error).message);
        return jsonError(503, "The database is temporarily unreachable — please try again in a moment.");
      }
      console.error("[api] unhandled error:", err);
      return jsonError(500, "Internal server error");
    }
  };
}

export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
  // safeParseAsync (not safeParse) so schemas with async refinements — e.g.
  // the HaveIBeenPwned check on password fields — work transparently; it's
  // a strict superset of sync parsing, so this is safe for every schema.
  const result = await schema.safeParseAsync(raw);
  if (!result.success) throw new HttpError(400, formatZod(result.error));
  return result.data;
}

export function clientIp(req: Request): string | undefined {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    undefined
  );
}
