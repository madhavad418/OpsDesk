import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, clientIp } from "@/lib/api-helpers";
import { rosterSettingsSchema } from "@/lib/validators";
import { saveRosterSettings } from "@/lib/roster-store";
import { logAudit } from "@/lib/audit";

/** Save a group's planning settings. Groups merge with what is stored; the
 *  closed-days / pins / overrides lists replace the stored lists wholesale,
 *  which is also how the UI deletes one. */
export const PUT = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, rosterSettingsSchema);

    const settings = await saveRosterSettings(project, body, user.name);
    const groupCount = Object.keys(settings.groups ?? {}).length;
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "roster.settings", entity: "project", entityId: project._id.toString(),
      summary: `Updated shift-plan settings: ${groupCount} group${groupCount === 1 ? "" : "s"}, ${settings.closed?.length ?? 0} closed day(s), ${settings.pins?.length ?? 0} request(s), ${settings.demandOverrides?.length ?? 0} demand override(s)`,
      meta: { groups: body.groups ? Object.keys(body.groups) : [] },
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, settings });
  }
);
