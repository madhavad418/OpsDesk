import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { getOwnEmployees } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { DocumentModel } from "@/lib/models";
import { downloadFromGridFS } from "@/lib/gridfs";

/** Download own document only. The document must belong to one of the
 *  caller's own employee records — URL tampering yields 404. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const { id } = await ctx.params;
    const { employees } = await getOwnEmployees();
    const ownIds = employees.map((e) => e._id);

    const doc = await DocumentModel.findOne({ _id: id, employeeId: { $in: ownIds } });
    if (!doc) return jsonError(404, "Document not found");

    const buffer = await downloadFromGridFS(doc.gridId as Types.ObjectId);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": doc.mime,
        "Content-Disposition": `inline; filename="${encodeURIComponent(doc.filename)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
);
