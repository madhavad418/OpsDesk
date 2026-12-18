import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { Employee } from "@/lib/models";
import { hiringRows, hiringWorkbook, todayIn, XLSX_MIME } from "@/lib/hiring";

/** The current hiring plan as Excel — also the template the import reads back. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "export:data");
    const people = await Employee.find({ projectId: project._id }).select("jobRole cohort status").lean();
    const date = todayIn(project.timezone);
    const buf = hiringWorkbook(hiringRows(project, people).rows, { project: project.name, date });
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": XLSX_MIME,
        "Content-Disposition": `attachment; filename="Hiring plan ${date}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    });
  }
);
