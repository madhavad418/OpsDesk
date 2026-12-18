import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError } from "@/lib/api-helpers";
import { analystAskSchema } from "@/lib/validators";
import { addDays, diffDays, todayStr } from "@/lib/compliance";
import { computeAnalytics } from "@/lib/analytics";
import { askAnalyst, AiAnalystError } from "@/lib/ai-analyst";

/** Natural-language questions over the same metrics the Analytics page shows.
 *  Gated on view:analytics — the assistant can only ever describe figures the
 *  caller is already allowed to see. */
export const maxDuration = 120;

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:analytics");
    const { question, from, to, history } = await parseBody(req, analystAskSchema);

    const end = to || todayStr();
    const start = from || addDays(end, -29);
    if (diffDays(end, start) > 366) return jsonError(400, "Range too large — choose 366 days or fewer");

    const analytics = await computeAnalytics(project, start, end);
    try {
      return NextResponse.json(await askAnalyst(question, analytics, history));
    } catch (err) {
      if (err instanceof AiAnalystError) return jsonError(err.status, err.message);
      throw err;
    }
  }
);
