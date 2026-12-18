import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, clientIp } from "@/lib/api-helpers";
import { kbArticleSchema } from "@/lib/validators";
import { KbArticle } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Staff view: every article, drafts included. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "manage:helpdesk");
    const articles = await KbArticle.find({ projectId: project._id })
      .sort({ updatedAt: -1 }).lean();
    return NextResponse.json({
      articles: articles.map((a) => ({
        id: a._id.toString(),
        title: a.title,
        category: a.category,
        body: a.body,
        published: a.published,
        updatedAt: a.updatedAt,
      })),
    });
  }
);

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:helpdesk");
    const body = await parseBody(req, kbArticleSchema);

    const article = await KbArticle.create({
      projectId: project._id,
      title: body.title,
      category: body.category,
      body: body.body,
      published: body.published,
      updatedBy: new Types.ObjectId(user.id),
    });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "kb.create", entity: "kb",
      entityId: article._id.toString(),
      summary: `Created KB article "${body.title}"`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: article._id.toString() }, { status: 201 });
  }
);
