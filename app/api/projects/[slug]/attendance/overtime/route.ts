import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { diffDays } from "@/lib/compliance";
import { projectClock } from "@/lib/daily-rules";
import { ATTENDANCE_XLSX_MIME } from "@/lib/attendance-workbook";
import { overtimeReport, overtimeCsv, overtimeWorkbook } from "@/lib/overtime";
import { logAudit } from "@/lib/audit";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 92;

/** Overtime report: ?from=&to= (≤ 92 days). JSON for the Attendance →
 *  Overtime tab; &format=csv or &format=xlsx downloads it (needs export:data). */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug, "view:attendance");
    const url = new URL(req.url);
    const from = url.searchParams.get("from") || "";
    const to = url.searchParams.get("to") || "";
    const format = url.searchParams.get("format");
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) return jsonError(400, "Choose a start and end date");
    if (to < from) return jsonError(400, "The range ends before it starts");
    if (diffDays(to, from) + 1 > MAX_DAYS) return jsonError(400, `Choose a range of ${MAX_DAYS} days or fewer`);

    const today = projectClock(new Date(), project.timezone || "Europe/Madrid").date;
    const rep = await overtimeReport(project, from, to, today);
    if (!format) return Response.json({ ...rep, canExport: can("export:data") });

    if (!can("export:data")) return jsonError(403, "You don't have permission to export data");
    if (format !== "csv" && format !== "xlsx") return jsonError(400, "Format must be csv or xlsx");
    const base = `Overtime ${project.name} ${from} to ${to}`.replace(/[\\/:*?"<>|]/g, "-");
    const filename = `${base}.${format}`;
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "attendance.overtime_export", entity: "attendance", entityId: String(project._id),
      summary: `Exported overtime ${from} → ${to} (${format}, ${rep.rows.length} rows)`,
    });
    const body = format === "csv"
      ? new TextEncoder().encode(overtimeCsv(rep))
      : new Uint8Array(await overtimeWorkbook(rep, project.name, user.name ?? "OpsDesk"));
    return new Response(body, {
      headers: {
        "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : ATTENDANCE_XLSX_MIME,
        "Content-Disposition": `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "private, no-store",
      },
    });
  }
);
