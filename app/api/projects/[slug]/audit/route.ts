import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { AuditLog } from "@/lib/models";

export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:audit");
    const url = new URL(req.url);
    const entity = url.searchParams.get("entity");
    const q = url.searchParams.get("q");
    const actor = url.searchParams.get("actor");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
    const pageSize = 50;

    const query: Record<string, unknown> = { projectId: project._id };
    if (entity && entity !== "all") query.entity = entity;
    if (actor && actor !== "all") query.actorName = actor;
    if (q) query.summary = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    if (from || to) {
      const range: Record<string, Date> = {};
      if (from) range.$gte = new Date(from + "T00:00:00.000Z");
      if (to) range.$lte = new Date(to + "T23:59:59.999Z");
      query.createdAt = range;
    }

    const [rows, total, actors] = await Promise.all([
      AuditLog.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      AuditLog.countDocuments(query),
      AuditLog.distinct("actorName", { projectId: project._id }),
    ]);

    return NextResponse.json({
      entries: rows.map((r) => ({
        id: r._id.toString(),
        actorName: r.actorName,
        actorRole: r.actorRole,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        summary: r.summary,
        meta: r.meta,
        ip: r.ip,
        createdAt: r.createdAt,
      })),
      actors: actors.sort(),
      total,
      page,
      pageSize,
    });
  }
);
