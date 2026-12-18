import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { leaveCategorySchema } from "@/lib/validators";
import { LeaveCategory } from "@/lib/models";
import { logAudit } from "@/lib/audit";

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:leave");

    const categories = await LeaveCategory.find({ projectId: project._id })
      .sort({ order: 1 })
      .lean();

    return NextResponse.json({
      categories: categories.map((c) => ({
        id: c._id.toString(),
        key: c.key,
        name: c.name,
        classification: c.classification,
        paidNote: c.paidNote,
        durationNote: c.durationNote,
        hasAnnualQuota: c.hasAnnualQuota,
        annualQuotaDays: c.annualQuotaDays ?? null,
        operationalNote: c.operationalNote ?? "",
        active: c.active,
        order: c.order,
      })),
    });
  }
);

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:leave-categories");
    const body = await parseBody(req, leaveCategorySchema);

    const key = slugify(body.name);
    const existing = await LeaveCategory.findOne({ projectId: project._id, key });
    if (existing) return jsonError(409, "A category with a similar name already exists");

    const category = await LeaveCategory.create({
      ...body,
      annualQuotaDays: body.annualQuotaDays ?? undefined,
      key,
      projectId: project._id,
      createdBy: new Types.ObjectId(user.id),
    });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "leave_category.create", entity: "leave_category",
      entityId: category._id.toString(),
      summary: `Created leave category: ${category.name}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: category._id.toString() }, { status: 201 });
  }
);
