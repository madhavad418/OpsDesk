import nodemailer from "nodemailer";
import { MailSettings, type IMailSettings } from "./models";
import { decryptSecret } from "./crypto";

/** SMTP delivery for scheduled and ad-hoc analytics reports.
 *
 *  Settings live in one database document rather than env vars so an admin can
 *  change mail servers without a redeploy — and so the "send a test" button
 *  can prove the credentials work before anyone relies on them. */

export class MailError extends Error {}

export async function getMailSettings(): Promise<IMailSettings | null> {
  return MailSettings.findById("default");
}

function transport(cfg: IMailSettings) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    // Port 465 is implicit TLS; 587 upgrades via STARTTLS. Getting this wrong
    // is the single most common SMTP misconfiguration, so it is explicit.
    secure: cfg.secure,
    auth: cfg.username && cfg.passwordEnc
      ? { user: cfg.username, pass: decryptSecret(cfg.passwordEnc) }
      : undefined,
    // A hung mail server must not hold a serverless function open to its
    // ceiling — fail in 20s so the caller can report it.
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 30_000,
  });
}

export interface Attachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface SendArgs {
  to: string[];
  subject: string;
  html: string;
  text?: string;
  attachments?: Attachment[];
}

/** Sends via the configured account. Throws MailError with a readable reason
 *  — SMTP errors are cryptic and end up in front of an operator. */
export async function sendMail(args: SendArgs): Promise<{ messageId: string; accepted: number }> {
  const cfg = await getMailSettings();
  if (!cfg) throw new MailError("Email is not configured yet — set up SMTP in the admin console.");
  if (!cfg.enabled) throw new MailError("Email sending is switched off in the admin console.");
  if (!args.to.length) throw new MailError("No recipients");

  try {
    const info = await transport(cfg).sendMail({
      from: { name: cfg.fromName, address: cfg.fromEmail },
      replyTo: cfg.replyTo || undefined,
      to: args.to,
      subject: args.subject,
      html: args.html,
      text: args.text ?? stripHtml(args.html),
      attachments: args.attachments,
    });
    return { messageId: info.messageId, accepted: info.accepted?.length ?? 0 };
  } catch (err) {
    throw new MailError(explain(err));
  }
}

/** Verifies the connection and credentials without sending anything. */
export async function verifyMail(cfg: IMailSettings): Promise<void> {
  try {
    await transport(cfg).verify();
  } catch (err) {
    throw new MailError(explain(err));
  }
}

/** Turns nodemailer's error codes into something an operator can act on. */
function explain(err: unknown): string {
  const e = err as { code?: string; responseCode?: number; message?: string };
  const raw = e?.message ?? String(err);
  if (e?.code === "EAUTH" || e?.responseCode === 535) {
    return `Authentication failed — check the username and password. (${raw})`;
  }
  if (e?.code === "ECONNECTION" || e?.code === "ESOCKET") {
    return `Could not reach the mail server — check the host, port and whether TLS should be on. (${raw})`;
  }
  if (e?.code === "ETIMEDOUT" || e?.code === "ECONNECTION") {
    return `The mail server did not respond in time — check the host and port. (${raw})`;
  }
  if (e?.responseCode === 550 || e?.responseCode === 553) {
    return `The server rejected the sender or a recipient — the From address may not be allowed to send. (${raw})`;
  }
  return raw;
}

/** Plain-text alternative, so the mail isn't flagged as HTML-only. */
function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<\/(p|div|tr|h1|h2|h3|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
