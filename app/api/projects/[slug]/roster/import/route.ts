import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError, clientIp } from "@/lib/api-helpers";
import { DEFAULT_SHIFTS } from "@/lib/roster-store";
import { sortShifts } from "@/lib/roster-plan";
import { importRosterWorkbook } from "@/lib/roster-workbook";
import { logAudit } from "@/lib/audit";

const MAX_BYTES = 15 * 1024 * 1024;

/** Import the client's fleet-roster workbook: every day cell becomes a
 *  RosterDay for the person matched by LDAP (then name). */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return jsonError(400, "Expected a multipart upload");
    }
    const file = form.get("file");
    if (!file || typeof file === "string") return jsonError(400, "Choose an .xlsx file to import");
    if (file.size > MAX_BYTES) return jsonError(400, "The workbook is larger than 15 MB");
    const group = typeof form.get("group") === "string" ? String(form.get("group")).trim() : "";
    // Parse with every configured timing (S-codes are global in the client's
    // workbook), not just the group the manager happened to be looking at.
    const configured = Object.values(project.rosterPlan?.groups ?? {}).flatMap((g) => g.shifts ?? []);
    const shifts = configured.length ? sortShifts(configured) : DEFAULT_SHIFTS;
    const buffer = Buffer.from(await file.arrayBuffer());

    let result;
    try {
      result = await importRosterWorkbook(project, buffer, { id: user.id }, { shifts });
    } catch (err) {
      return jsonError(400, `Couldn't read the workbook: ${err instanceof Error ? err.message : "unknown error"}`);
    }

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "roster.import", entity: "project", entityId: project._id.toString(),
      summary: `Imported "${result.sheet}": ${result.matched} people, ${result.daysWritten} day(s)${result.unmatched.length ? `, ${result.unmatched.length} unmatched` : ""}`,
      meta: {
        sheet: result.sheet, matched: result.matched, daysWritten: result.daysWritten,
        unmatched: result.unmatched.map((u) => u.name).slice(0, 50), group: group || null,
      },
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, ...result });
  }
);
