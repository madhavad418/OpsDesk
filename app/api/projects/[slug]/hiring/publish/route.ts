import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { hiringPublishSchema } from "@/lib/validators";
import { DocumentModel, Employee } from "@/lib/models";
import { uploadToGridFS } from "@/lib/gridfs";
import { HIRING_PREFIX } from "@/lib/constants";
import { hiringRows, hiringTotals, hiringWorkbook, todayIn, XLSX_MIME } from "@/lib/hiring";
import { MailError, sendMail } from "@/lib/mailer";
import { logAudit } from "@/lib/audit";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Publishes today's hiring numbers as a dated Excel report: filed under Saved Docs, optionally
 *  shown to the client in Document Share and emailed. The report is a snapshot and is never deleted. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, hiringPublishSchema);
    if (body.shareWithClient && !can("manage:documents")) return jsonError(403, "Only a senior manager can share a report with the client");

    const people = await Employee.find({ projectId: project._id }).select("jobRole cohort status").lean();
    const rows = hiringRows(project, people).rows;
    const totals = hiringTotals(rows);
    const all = totals[0];
    const date = todayIn(project.timezone);
    const headline = `Demand ${all.demand} · Active ${all.active} · Pipeline ${all.pipeline} · Still to hire ${all.toHire}`;
    const note = [body.note, headline].filter(Boolean).join(" — ");

    const buf = hiringWorkbook(rows, { project: project.name, date, note: body.note });
    const filename = `Hiring report ${date}.xlsx`;
    const { gridId, size } = await uploadToGridFS(
      new File([new Uint8Array(buf)], filename, { type: XLSX_MIME }),
      { projectId: project._id.toString(), uploadedBy: user.id }
    );
    const uid = new Types.ObjectId(user.id);
    const doc = await DocumentModel.create({
      projectId: project._id, title: `${HIRING_PREFIX}${date}`, filename, mime: XLSX_MIME, size, gridId, note,
      status: "verified", verifiedBy: uid, verifiedAt: new Date(), uploadedBy: uid,
      attachedTo: "saved", sharedWithClient: body.shareWithClient,
    });

    let emailed = false, emailError: string | undefined;
    if (body.emailTo.length) {
      const cell = "padding:4px 10px;border:1px solid #ddd;text-align:right";
      const table = `<table style="border-collapse:collapse;font-family:sans-serif;font-size:13px"><tr>${
        ["Cohort", "Demand", "Active", "Pipeline", "Still to hire"].map((h) => `<th style="${cell};background:#f4f6f8">${h}</th>`).join("")}</tr>${
        totals.map((t) => `<tr><td style="${cell};text-align:left">${esc(t.scope)}</td><td style="${cell}">${t.demand}</td><td style="${cell}">${t.active}</td><td style="${cell}">${t.pipeline}</td><td style="${cell}">${t.toHire}</td></tr>`).join("")}</table>`;
      try {
        await sendMail({
          to: body.emailTo,
          subject: `Hiring report — ${project.name} — ${date}`,
          html: `<p>Hiring report for <b>${esc(project.name)}</b> as of ${date}.</p>${body.note ? `<p>${esc(body.note)}</p>` : ""}${table}<p>The full breakdown by role and cohort is attached.</p>`,
          attachments: [{ filename, content: buf, contentType: XLSX_MIME }],
        });
        emailed = true;
      } catch (err) {
        emailError = err instanceof MailError ? err.message : "Couldn't send the email";
      }
    }

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "hiring.publish", entity: "document", entityId: doc._id.toString(),
      summary: `Published hiring report ${date} (${headline})${body.shareWithClient ? ", shared with client" : ""}${emailed ? `, emailed to ${body.emailTo.length}` : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: doc._id.toString(), emailed, emailError }, { status: 201 });
  }
);
