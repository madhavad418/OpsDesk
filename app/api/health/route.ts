/** Railway health check (railway.json). Answers without touching the
 *  database, so a slow or restarting MongoDB doesn't fail deploys — database
 *  problems surface as 503s from the real routes instead. */
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ ok: true, time: new Date().toISOString() });
}
