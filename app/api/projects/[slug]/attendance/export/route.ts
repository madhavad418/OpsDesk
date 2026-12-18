import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { diffDays } from "@/lib/compliance";
import { ALL_SHIFTS, ATTENDANCE_XLSX_MIME, exportAttendanceWorkbook } from "@/lib/attendance-workbook";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 92;

/** Shiftwise attendance report as Excel: ?from=&to= (a single day is
 *  from = to), optional &shift= to limit it to one shift group. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, can } = await requireProjectAccess(slug, "view:attendance");
    if (!can("export:data")) return jsonError(403, "You don't have permission to export data");
    const url = new URL(req.url);
    const from = url.searchParams.get("from") || "";
    const to = url.searchParams.get("to") || "";
    const shift = (url.searchParams.get("shift") || ALL_SHIFTS).slice(0, 60);
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) return jsonError(400, "Choose a start and end date");
    if (to < from) return jsonError(400, "The range ends before it starts");
    if (diffDays(to, from) + 1 > MAX_DAYS) return jsonError(400, `Choose a range of ${MAX_DAYS} days or fewer`);

    const { buffer, filename } = await exportAttendanceWorkbook(project, from, to, shift, user.name ?? "OpsDesk");
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": ATTENDANCE_XLSX_MIME,
        "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "private, no-store",
      },
    });
  }
);
