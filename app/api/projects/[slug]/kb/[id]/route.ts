import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { kbUpdateSchema } from "@/lib/validators";
import { KbArticle } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:helpdesk");
    const body = await parseBody(req, kbUpdateSchema);

    const article = await KbArticle.findOne({ _id: id, projectId: project._id });
    if (!article) return jsonError(404, "Article not found");

    if (body.title !== undefined) article.title = body.title;
    if (body.category !== undefined) article.category = body.category;
    if (body.body !== undefined) article.body = body.body;
    if (body.published !== undefined) article.published = body.published;
    article.updatedBy = new Types.ObjectId(user.id);
    await article.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "kb.update", entity: "kb",
      entityId: article._id.toString(),
      summary: `Updated KB article "${article.title}"`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);

export const DELETE = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:helpdesk");
    const article = await KbArticle.findOneAndDelete({ _id: id, projectId: project._id });
    if (!article) return jsonError(404, "Article not found");

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "kb.delete", entity: "kb",
      entityId: id,
      summary: `Deleted KB article "${article.title}"`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
