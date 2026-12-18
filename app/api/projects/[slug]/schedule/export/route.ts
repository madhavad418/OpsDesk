import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { todayIn } from "@/lib/hiring";
import { diffDays } from "@/lib/compliance";
import { scheduleWorkbook, weekOf, monthOf, SCHEDULE_XLSX_MIME } from "@/lib/schedule-export";

/** The client's Madrid schedule workbook for a week or a month. Days show the
 *  rostered shift, WO or PL, in the same layout and colours as the file they
 *  send every week. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:roster");
    const url = new URL(req.url);
    const period = url.searchParams.get("period") === "month" ? "month" : "week";
    const date = url.searchParams.get("date") || todayIn(project.timezone);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
    }
    const { from, to } = period === "month" ? monthOf(date) : weekOf(date);
    if (diffDays(to, from) > 62) {
      return NextResponse.json({ error: "Choose a window of 62 days or fewer" }, { status: 400 });
    }

    const { buffer, filename } = await scheduleWorkbook({
      projectName: project.name,
      shiftOrder: project.shiftTemplates ?? [],
      projectId: project._id,
      from, to, period,
    });
    const ascii = filename.replace(/[^\x20-\x7E]/g, "-").replace(/"/g, "'");
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": SCHEDULE_XLSX_MIME,
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "private, no-store",
      },
    });
  }
);
