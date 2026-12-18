import { nativeMode } from "@/lib/native-mode";
import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { attendanceSyncSchema } from "@/lib/validators";
import { Project, type IProject } from "@/lib/models";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { logAudit } from "@/lib/audit";
import { DailyCheckError, dailyCheckLogin, isDailyCheckUrl, runDailyCheck } from "@/lib/daily-check";

/** Auto attendance from Daily check: settings (GET/PATCH) and a pull (POST). */

const status = (s: IProject["attendanceSync"]) => ({
  enabled: !!s?.enabled, url: s?.url ?? "", ldap: s?.ldap ?? "", hasPin: !!s?.pinEnc,
  lastRunAt: s?.lastRunAt ?? null, lastResult: s?.lastResult ?? null, lastError: s?.lastError ?? null,
});

export const GET = withApi(async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
  const { slug } = await ctx.params;
  const { project } = await requireProjectAccess(slug, "view:attendance");
  return NextResponse.json(nativeMode(project.slug) ? { native: true, enabled: false } : status(project.attendanceSync));
});

export const PATCH = withApi(async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
  const { slug } = await ctx.params;
  const { project, user, role } = await requireProjectAccess(slug, "manage:project");
  if (nativeMode(project.slug)) return jsonError(409, "Native attendance is active");
  const body = await parseBody(req, attendanceSyncSchema);
  const cur = project.attendanceSync;
  const next = {
    enabled: body.enabled ?? !!cur?.enabled,
    url: body.url ?? cur?.url ?? "",
    ldap: body.ldap ?? cur?.ldap ?? "",
    pin: body.pin ?? (cur?.pinEnc ? decryptSecret(cur.pinEnc) : ""),
  };
  if (next.url && !isDailyCheckUrl(next.url)) return jsonError(400, "Paste the Daily check link: https://script.google.com/macros/s/…/exec");
  const credsChanged = next.url !== (cur?.url ?? "") || next.ldap !== (cur?.ldap ?? "") || body.pin !== undefined;
  if (next.enabled && !(next.url && next.ldap && next.pin)) return jsonError(400, "Add the link, LDAP and PIN before turning it on");

  // Prove the new login works before saving it, so a typo shows up now, not at 3am.
  let tokenEnc = cur?.tokenEnc;
  if (credsChanged && next.url && next.ldap && next.pin) {
    try {
      tokenEnc = encryptSecret((await dailyCheckLogin(next.url, next.ldap, next.pin)).token);
    } catch (err) {
      if (err instanceof DailyCheckError) return jsonError(400, `Daily check didn't accept that login: ${err.message}`);
      throw err;
    }
  }
  await Project.updateOne({ _id: project._id }, {
    $set: {
      "attendanceSync.enabled": next.enabled, "attendanceSync.url": next.url, "attendanceSync.ldap": next.ldap,
      ...(next.pin ? { "attendanceSync.pinEnc": encryptSecret(next.pin) } : {}),
      ...(tokenEnc ? { "attendanceSync.tokenEnc": tokenEnc } : {}),
    },
  });
  await logAudit({
    projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
    action: "project.attendance_sync", entity: "project", entityId: project._id.toString(),
    summary: `Auto attendance from Daily check ${next.enabled ? "on" : "off"}${credsChanged ? ` (login ${next.ldap})` : ""}`,
    ip: clientIp(req),
  });
  const fresh = await Project.findById(project._id).select("attendanceSync").lean();
  return NextResponse.json(status(fresh?.attendanceSync));
});

/** { auto: true } is what the Attendance and Roster pages send on open: only
 *  when switched on, at most once per 10 minutes across all users. Without it
 *  it's "Sync now" from Settings, which also backfills the past week. */
export const POST = withApi(async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
  const { slug } = await ctx.params;
  const auto = ((await req.json().catch(() => ({}))) as { auto?: boolean }).auto === true;
  const { project } = await requireProjectAccess(slug, auto ? "view:attendance" : "manage:attendance");
  if (nativeMode(project.slug)) return auto ? NextResponse.json({ skipped: true }) : jsonError(409, "Native attendance is active");
  if (auto && !project.attendanceSync?.enabled) return NextResponse.json({ skipped: true });
  try {
    const r = await runDailyCheck(project._id, auto ? { days: 2, minGapMs: 10 * 60_000 } : { days: 7 });
    return NextResponse.json(r);
  } catch (err) {
    // A background pull failing shouldn't break the page; Settings shows the error.
    if (err instanceof DailyCheckError) return auto ? NextResponse.json({ skipped: true, error: err.message }) : jsonError(502, err.message);
    throw err;
  }
});
