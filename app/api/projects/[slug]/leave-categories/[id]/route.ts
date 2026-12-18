import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateLeaveCategorySchema } from "@/lib/validators";
import { LeaveCategory } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:leave-categories");
    const body = await parseBody(req, updateLeaveCategorySchema);

    const category = await LeaveCategory.findOne({ _id: id, projectId: project._id });
    if (!category) return jsonError(404, "Leave category not found");

    Object.assign(category, body);
    await category.save();

    const changed = Object.keys(body);
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "leave_category.update", entity: "leave_category",
      entityId: category._id.toString(),
      summary: `Updated leave category ${category.name}: ${changed.join(", ") || "no changes"}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
