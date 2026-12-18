import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireAdmin } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { mailSettingsSchema, mailTestSchema } from "@/lib/validators";
import { MailSettings } from "@/lib/models";
import { encryptSecret } from "@/lib/crypto";
import { verifyMail, sendMail, MailError } from "@/lib/mailer";
import { logAudit } from "@/lib/audit";

/** Workspace-wide SMTP account used for every outgoing report.
 *  The stored password is NEVER returned — only whether one is set. */
export const GET = withApi(async () => {
  await requireAdmin();
  const cfg = await MailSettings.findById("default");
  if (!cfg) return NextResponse.json({ configured: false, settings: null });
  return NextResponse.json({
    configured: true,
    settings: {
      host: cfg.host, port: cfg.port, secure: cfg.secure, username: cfg.username ?? "",
      hasPassword: !!cfg.passwordEnc,
      fromName: cfg.fromName, fromEmail: cfg.fromEmail, replyTo: cfg.replyTo ?? "",
      enabled: cfg.enabled,
      lastTestAt: cfg.lastTestAt, lastTestOk: cfg.lastTestOk, lastTestError: cfg.lastTestError,
    },
  });
});

export const PATCH = withApi(async (req: Request) => {
  const { session } = await requireAdmin();
  const body = await parseBody(req, mailSettingsSchema);

  const update: Record<string, unknown> = {
    host: body.host, port: body.port, secure: body.secure,
    username: body.username || undefined,
    fromName: body.fromName, fromEmail: body.fromEmail,
    replyTo: body.replyTo || undefined,
    enabled: body.enabled,
    updatedBy: new Types.ObjectId(session.id),
  };
  // An omitted password means "keep the stored one" — the UI never round-trips
  // it, so an edit to the port must not silently wipe the credentials.
  if (body.password) update.passwordEnc = encryptSecret(body.password);
  else if (body.clearPassword) update.passwordEnc = undefined;

  await MailSettings.findByIdAndUpdate("default", { $set: update }, { upsert: true, new: true });

  await logAudit({
    actorId: session.id, actorName: session.name, action: "mail.settings",
    entity: "project", entityId: "mail",
    summary: `SMTP set to ${body.host}:${body.port} as ${body.fromEmail}${body.enabled ? "" : " (sending off)"}`,
    ip: clientIp(req),
  });
  return NextResponse.json({ ok: true });
});

/** Verify the connection, and optionally send a real test message. */
export const POST = withApi(async (req: Request) => {
  const { session } = await requireAdmin();
  const { to } = await parseBody(req, mailTestSchema);
  const cfg = await MailSettings.findById("default");
  if (!cfg) return jsonError(400, "Save the SMTP settings first");

  try {
    await verifyMail(cfg);
    if (to) {
      await sendMail({
        to: [to],
        subject: "JSAN OpsDesk — test message",
        html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222223;">
          <p>This is a test from <b>JSAN OpsDesk</b>.</p>
          <p>If you can read this, scheduled analytics reports will reach this address.</p>
          <p style="color:#6b7076;font-size:12px;">Sent ${new Date().toUTCString()} by ${session.name}.</p>
        </div>`,
      });
    }
    await MailSettings.findByIdAndUpdate("default", {
      $set: { lastTestAt: new Date(), lastTestOk: true, lastTestError: undefined },
    });
    return NextResponse.json({ ok: true, sent: !!to });
  } catch (err) {
    const message = err instanceof MailError ? err.message : String(err);
    await MailSettings.findByIdAndUpdate("default", {
      $set: { lastTestAt: new Date(), lastTestOk: false, lastTestError: message },
    });
    return jsonError(400, message);
  }
});
