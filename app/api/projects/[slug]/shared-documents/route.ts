import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { DocumentModel, Employee } from "@/lib/models";
import { sharedAudienceFilter, projectClients } from "@/lib/client-share";

/** Client portal — only documents a senior manager has flagged
 *  sharedWithClient. Metadata only; the file itself is fetched (and any
 *  password checked) via POST /shared-documents/[id]. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, can } = await requireProjectAccess(slug, "view:shared-documents");
    const isManager = can("manage:documents");

    const docs = await DocumentModel.find({
      projectId: project._id, sharedWithClient: true, ...sharedAudienceFilter(user.id, isManager),
    })
      .sort({ createdAt: -1 })
      .lean();
    const employees = await Employee.find({ projectId: project._id }).select("name").lean();
    const empName = new Map(employees.map((e) => [e._id.toString(), e.name]));
    // Recipient names are for managers only — a client never learns who else receives files.
    const clientName = isManager ? new Map((await projectClients(project._id)).map((c) => [c.id, c.name])) : null;

    return NextResponse.json({
      // Managers see this page too; only they get the "Upload & share" button.
      canShare: isManager && can("manage:compliance"),
      documents: docs.map((d) => ({
        ...(clientName ? {
          sharedWith: d.sharedWithUserIds?.length
            ? d.sharedWithUserIds.map((u) => clientName.get(u.toString()) ?? "Former client login")
            : ["All clients"],
        } : {}),
        id: d._id.toString(),
        employeeName: d.employeeId ? (empName.get(d.employeeId.toString()) ?? "Unknown") : "Company-wide",
        title: d.title,
        filename: d.filename,
        mime: d.mime,
        size: d.size,
        passwordProtected: !!d.shareAccessHash,
        createdAt: d.createdAt,
      })),
    });
  }
);
