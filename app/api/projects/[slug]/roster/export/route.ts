import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { diffDays } from "@/lib/compliance";
import { exportRosterWorkbook, ROSTER_XLSX_MIME } from "@/lib/roster-workbook";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Download the current plan in the client's own "OPERATIONAL FLEET ROSTER"
 *  layout, ready to send or continue editing in Excel. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:roster");
    const url = new URL(req.url);
    const from = url.searchParams.get("from") || "";
    const to = url.searchParams.get("to") || "";
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) return jsonError(400, "Choose a start and end date");
    if (to < from) return jsonError(400, "The window ends before it starts");
    if (diffDays(to, from) > 120) return jsonError(400, "Choose a window of 120 days or fewer");

    const { buffer, filename } = await exportRosterWorkbook(project, from, to);
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": ROSTER_XLSX_MIME,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }
);
