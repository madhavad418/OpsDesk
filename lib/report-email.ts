import type { ReportPayload } from "./report-export";

/** HTML email for the analytics report.
 *
 *  Deliberately old-fashioned: nested tables, inline styles, no flexbox/grid,
 *  no external CSS, no web fonts, no background images. Outlook renders with
 *  Word's engine and Gmail strips <style> blocks, so anything modern silently
 *  collapses into a single unstyled column. Every rule that matters is on the
 *  element itself.
 *
 *  Colours are hard-coded light-mode values — an email has no theme toggle,
 *  and dark-mode clients invert on their own. */

const NAVY = "#1c4f8c";
const INK = "#222223";
const MUTED = "#6b7076";
const LINE = "#e1e5ea";
const SOFT = "#f5f7fa";

function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** A headline number as its own bordered cell. */
function tile(label: string, value: string, hint?: string): string {
  return `
    <td width="33%" valign="top" style="padding:0 6px 12px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
             style="border:1px solid ${LINE};border-radius:6px;background:${SOFT};">
        <tr><td style="padding:12px 14px;font-family:Arial,Helvetica,sans-serif;">
          <div style="font-size:22px;font-weight:bold;color:${NAVY};line-height:1.1;">${esc(value)}</div>
          <div style="font-size:11px;color:${INK};padding-top:4px;">${esc(label)}</div>
          ${hint ? `<div style="font-size:10px;color:${MUTED};padding-top:2px;">${esc(hint)}</div>` : ""}
        </td></tr>
      </table>
    </td>`;
}

function section(title: string, rows: string[][], note?: string): string {
  const [head, ...body] = rows;
  if (!head) return "";
  const th = head
    .map((h, i) => `<th align="${i === 0 ? "left" : "right"}" style="padding:7px 8px;font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#ffffff;background:${NAVY};font-weight:bold;">${esc(h)}</th>`)
    .join("");
  const tr = body
    .map((r, ri) => {
      const bg = ri % 2 ? "#ffffff" : "#fafbfc";
      const tds = r
        .map((c, ci) => `<td align="${ci === 0 ? "left" : "right"}" style="padding:6px 8px;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:${INK};border-bottom:1px solid ${LINE};">${esc(c)}</td>`)
        .join("");
      return `<tr style="background:${bg};">${tds}</tr>`;
    })
    .join("");
  return `
    <tr><td style="padding:18px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:${INK};">${esc(title)}</td></tr>
    <tr><td>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
             style="border:1px solid ${LINE};border-radius:6px;border-collapse:separate;overflow:hidden;">
        <tr>${th}</tr>
        ${tr}
      </table>
      ${note ? `<div style="padding:6px 2px 0 2px;font-family:Arial,Helvetica,sans-serif;font-size:10px;color:${MUTED};">${esc(note)}</div>` : ""}
    </td></tr>`;
}

export interface EmailOptions {
  /** Absolute link back to the live Analytics page. */
  dashboardUrl?: string;
  /** One line above the tiles — why this landed in the inbox. */
  intro?: string;
  /** Shown when the send was triggered by a threshold rather than a schedule. */
  alertBanner?: string;
}

export function buildReportEmail(p: ReportPayload, opts: EmailOptions = {}): { subject: string; html: string } {
  const subject = `${p.projectName} — operations report, ${p.period}`;

  const tiles: string[] = [];
  for (let i = 0; i < p.headline.length; i += 3) {
    const row = p.headline.slice(i, i + 3).map((h) => tile(h.label, h.value, h.hint)).join("");
    // Pad the last row so three-across stays aligned.
    const pad = "<td width=\"33%\"></td>".repeat(Math.max(0, 3 - p.headline.slice(i, i + 3).length));
    tiles.push(`<tr><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${row}${pad}</tr></table></tr>`);
  }

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef1f5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef1f5;">
<tr><td align="center" style="padding:20px 10px;">
  <table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0"
         style="width:640px;max-width:100%;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid ${LINE};">

    <tr><td style="background:${NAVY};padding:18px 22px;font-family:Arial,Helvetica,sans-serif;">
      <div style="font-size:16px;font-weight:bold;color:#ffffff;">JSAN OpsDesk</div>
      <div style="font-size:12px;color:#c8d8ec;padding-top:2px;">${esc(p.subtitle)}</div>
    </td></tr>

    ${opts.alertBanner ? `
    <tr><td style="padding:12px 22px;background:#fdecec;border-bottom:1px solid #f5c2c2;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#9c2020;">
      <b>Needs attention.</b> ${esc(opts.alertBanner)}
    </td></tr>` : ""}

    <tr><td style="padding:22px 22px 0 22px;font-family:Arial,Helvetica,sans-serif;">
      <div style="font-size:24px;font-weight:bold;color:${INK};">${esc(p.projectName)}</div>
      <div style="font-size:13px;color:${NAVY};font-weight:bold;padding-top:4px;">${esc(p.period)}</div>
      <div style="font-size:11px;color:${MUTED};padding-top:2px;">Generated ${esc(p.generatedAt)}</div>
      ${opts.intro ? `<div style="font-size:13px;color:${INK};padding-top:12px;line-height:1.5;">${esc(opts.intro)}</div>` : ""}
    </td></tr>

    <tr><td style="padding:16px 22px 0 22px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${tiles.join("")}</table>
    </td></tr>

    <tr><td style="padding:0 22px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        ${p.sections.map((s) => section(s.title, s.rows, s.note)).join("")}
      </table>
    </td></tr>

    ${opts.dashboardUrl ? `
    <tr><td align="center" style="padding:24px 22px 6px 22px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="border-radius:6px;background:${NAVY};">
          <a href="${esc(opts.dashboardUrl)}"
             style="display:inline-block;padding:11px 22px;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:bold;color:#ffffff;text-decoration:none;">
            Open the live dashboard
          </a>
        </td>
      </tr></table>
    </td></tr>` : ""}

    <tr><td style="padding:20px 22px;font-family:Arial,Helvetica,sans-serif;font-size:10px;color:${MUTED};border-top:1px solid ${LINE};margin-top:20px;">
      Sent by JSAN OpsDesk for ${esc(p.projectName)}. Figures are as at the generation time above and come
      from the same records the live dashboard shows.
    </td></tr>

  </table>
</td></tr>
</table>
</body></html>`;

  return { subject, html };
}
