import { NextResponse } from "next/server";
import { Types } from "mongoose";
import bcrypt from "bcryptjs";
import * as XLSX from "xlsx";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { unlockDocumentSchema } from "@/lib/validators";
import { DocumentModel } from "@/lib/models";
import { downloadFromGridFS } from "@/lib/gridfs";
import { logAudit } from "@/lib/audit";
import { sharedAudienceFilter } from "@/lib/client-share";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Client unlocks + views a shared document, view-only: no download
 *  affordance. A browser can't render xlsx inline, so it's parsed
 *  server-side and returned as JSON rows for a plain HTML table instead of
 *  the raw file. POST (not GET) so an access password never rides in a
 *  URL/query string or server log. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug, "view:shared-documents");
    const body = await parseBody(req, unlockDocumentSchema);

    // Same audience rule as the list: a file shared with another client is a 404, not a leak.
    const doc = await DocumentModel.findOne({
      _id: id, projectId: project._id, sharedWithClient: true,
      ...sharedAudienceFilter(user.id, can("manage:documents")),
    });
    if (!doc) return jsonError(404, "Document not found");

    if (doc.shareAccessHash) {
      const ok = body.password && bcrypt.compareSync(body.password, doc.shareAccessHash);
      if (!ok) return jsonError(403, "Incorrect password");
    }

    const raw = await downloadFromGridFS(doc.gridId as Types.ObjectId);

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "document.download", entity: "document",
      entityId: doc._id.toString(),
      summary: `Client viewed shared document "${doc.title}" (${doc.filename})`,
      ip: clientIp(req),
    });

    if (doc.mime === XLSX_MIME) {
      // raw:false = each cell as Excel displays it; raw values turned dates into
      // day-serials (49470 instead of 10/06/2035). dateNF sets Excel's locale
      // "short date" to day/month/year; cells with their own format keep it.
      const wb = XLSX.read(raw, { type: "buffer", dateNF: "dd/mm/yyyy" });
      const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(
        wb.Sheets[wb.SheetNames[0]!]!, { header: 1, defval: "", raw: false }
      );
      return NextResponse.json({ table: true, rows }, { headers: { "Cache-Control": "private, no-store" } });
    }

    // inline + no filename → browser has nothing to suggest as a download,
    // it just renders the PDF/image in place.
    return new NextResponse(new Uint8Array(raw), {
      headers: {
        "Content-Type": doc.mime,
        "Content-Disposition": "inline",
        "Cache-Control": "private, no-store",
      },
    });
  }
);
