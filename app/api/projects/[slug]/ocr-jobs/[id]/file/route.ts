import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError, clientIp } from "@/lib/api-helpers";
import { OcrJob } from "@/lib/models";
import { downloadFromGridFS } from "@/lib/gridfs";
import { logAudit } from "@/lib/audit";

/** Streams the raw uploaded file for a job — works before it's been filed as
 *  a Document (unmatched / errored jobs), so a reviewer can see what the AI saw. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "view:compliance");

    const job = await OcrJob.findOne({ _id: id, projectId: project._id });
    if (!job || job.status === "dismissed") return jsonError(404, "File not found");

    const buffer = await downloadFromGridFS(job.gridId);
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "document.download", entity: "record",
      entityId: job._id.toString(),
      summary: `Viewed AI upload "${job.filename}"`,
      ip: clientIp(req),
    });
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": job.mime,
        "Content-Disposition": `inline; filename="${encodeURIComponent(job.filename)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
);
