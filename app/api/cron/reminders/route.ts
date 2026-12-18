import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { withApi, jsonError } from "@/lib/api-helpers";
import {
  Project, Employee, ComplianceControl, ComplianceRecord,
} from "@/lib/models";
import {
  computeCellStatus, latestByControlEmployee, controlApplies, todayStr,
} from "@/lib/compliance";
import { runSurpriseDraw, latestDraws } from "@/lib/surprise";
import { runComplianceAudit } from "@/lib/compliance-audit";
import { logAudit } from "@/lib/audit";

/** Daily reminder sweep (Vercel Cron). Computes every due-soon / overdue /
 *  missing compliance item per active project, draws any surprise-testing
 *  round or weekly internal-control audit that has come due, and writes a
 *  digest to the audit trail. Hook an email/Slack sender here when SMTP is
 *  configured. */
export const GET = withApi(async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  const authHeader = req.headers.get("authorization");
  const url = new URL(req.url);
  const provided = authHeader?.replace("Bearer ", "") ?? url.searchParams.get("secret") ?? "";
  if (!secret || provided !== secret) return jsonError(401, "Invalid cron secret");

  await dbConnect();
  const today = todayStr();
  const projects = await Project.find({ status: "active" });
  const digest = [];

  for (const project of projects) {
    const [employees, controls, records, draws] = await Promise.all([
      Employee.find({ projectId: project._id, status: "active" }),
      ComplianceControl.find({ projectId: project._id, active: true }),
      ComplianceRecord.find({ projectId: project._id }),
      latestDraws(project._id),
    ]);
    const latest = latestByControlEmployee(records, { approvedOnly: true });
    const items = [];
    for (const c of controls) {
      for (const e of employees) {
        if (!controlApplies(c, e)) continue;
        const cell = computeCellStatus(c, latest.get(`${c._id}_${e._id}`), today, {
          draw: draws.get(c._id.toString()), employeeId: e._id.toString(),
        });
        if (["overdue", "due_soon", "missing"].includes(cell.status)) {
          items.push({
            employee: e.name, control: c.name, status: cell.status,
            nextDueAt: cell.nextDueAt, daysLeft: cell.daysLeft,
          });
        }
      }
    }
    if (items.length) {
      const overdue = items.filter((i) => i.status === "overdue").length;
      const dueSoon = items.filter((i) => i.status === "due_soon").length;
      const missing = items.filter((i) => i.status === "missing").length;
      await logAudit({
        projectId: project._id,
        actorName: "System",
        action: "reminder.digest",
        entity: "record",
        summary: `Daily compliance sweep: ${overdue} overdue, ${dueSoon} due soon, ${missing} missing`,
        meta: { items: items.slice(0, 100) },
      });
    }
    // Random testing rides on the same daily sweep — runSurpriseDraw is a
    // no-op for controls that have it switched off or aren't due yet, so no
    // extra cron entry is needed.
    const drawn = [];
    for (const c of controls) {
      const draw = await runSurpriseDraw(c);
      if (!draw) continue;
      drawn.push({ control: c.name, picked: draw.employeeIds.length, dueBy: draw.dueBy });
      await logAudit({
        projectId: project._id,
        actorName: "System",
        action: "surprise.draw",
        entity: "control",
        entityId: c._id.toString(),
        summary: `Random ${c.name}: drew ${draw.employeeIds.length} of ${draw.poolSize}, due ${draw.dueBy}`,
        meta: { employeeIds: draw.employeeIds.map((id) => id.toString()) },
      });
    }

    // Internal-control QA sweep — same idea, its own weekly cadence.
    const auditBatch = await runComplianceAudit(project);
    if (auditBatch) {
      await logAudit({
        projectId: project._id,
        actorName: "System",
        action: "compliance_audit.draw",
        entity: "record",
        entityId: auditBatch._id.toString(),
        summary: `Internal control: drew ${auditBatch.items.length} of ${auditBatch.poolSize} compliance records, due ${auditBatch.dueBy}`,
      });
    }

    digest.push({
      project: project.name, slug: project.slug, count: items.length, items, drawn,
      auditDrawn: auditBatch ? { picked: auditBatch.items.length, dueBy: auditBatch.dueBy } : null,
    });
  }

  return NextResponse.json({ ok: true, date: today, digest });
});
