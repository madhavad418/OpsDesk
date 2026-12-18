import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { Employee, ComplianceControl, ComplianceRecord } from "@/lib/models";
import { buildMatrix } from "@/lib/compliance";
import { latestDraws } from "@/lib/surprise";

export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:compliance");
    const url = new URL(req.url);
    const includeInactive = url.searchParams.get("includeInactive") === "1";
    // Training stages are recorded on the Training page, everything else on
    // Compliance. Each page asks for its own half; omitting it returns both.
    const scope = url.searchParams.get("scope");
    const inScope = (c: { category?: string }) =>
      !scope || (scope === "training" ? c.category === "training" : (c.category ?? "compliance") !== "training");

    const [employees, controls, records, draws] = await Promise.all([
      Employee.find({
        projectId: project._id,
        ...(includeInactive ? {} : { status: "active" }),
      }).sort({ name: 1 }),
      ComplianceControl.find({ projectId: project._id }).sort({ createdAt: 1 }),
      ComplianceRecord.find({ projectId: project._id }),
      latestDraws(project._id),
    ]);

    const matrix = buildMatrix(
      employees,
      controls.filter((c) => c.active && inScope(c)),
      records,
      draws
    );
    // include inactive controls for the settings/manage view
    const allControls = controls.filter(inScope).map((c) => ({
      id: c._id.toString(), key: c.key, name: c.name,
      frequencyDays: c.frequencyDays, oneTime: !!c.oneTime, adHoc: !!c.adHoc, dueSoonDays: c.dueSoonDays,
      requiresEvidence: c.requiresEvidence, appliesToJobRoles: c.appliesToJobRoles,
      category: c.category ?? "compliance", expiryBased: !!c.expiryBased,
      description: c.description, active: c.active, aiRule: c.aiRule?.trim() || undefined,
      surprise: c.surprise && { ...c.surprise },
    }));
    return NextResponse.json({ ...matrix, allControls });
  }
);
