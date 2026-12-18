import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import {
  Project, Employee, ComplianceControl, ComplianceRecord, LeaveRequest, DocumentModel, PENDING_DOC_QUERY } from "@/lib/models";
import {
  computeCellStatus, latestByControlEmployee, controlApplies, todayStr,
} from "@/lib/compliance";
import { latestDraws } from "@/lib/surprise";
import type { AlertItem } from "@/app/api/projects/[slug]/alerts/route";

/** Cross-project alert feed for the Admin console's notification bell. */
export const GET = withApi(async () => {
  await requireAdmin();
  const today = todayStr();
  const projects = await Project.find({ status: "active" });

  const items: AlertItem[] = [];
  let leaveCount = 0;
  let docCount = 0;

  for (const project of projects) {
    const [employees, controls, records, draws, pendingLeave, pendingDocs] = await Promise.all([
      Employee.find({ projectId: project._id, status: "active" }),
      ComplianceControl.find({ projectId: project._id, active: true }),
      ComplianceRecord.find({ projectId: project._id }),
      latestDraws(project._id),
      LeaveRequest.countDocuments({ projectId: project._id, status: "pending" }),
      DocumentModel.countDocuments({ projectId: project._id, ...PENDING_DOC_QUERY }),
    ]);
    leaveCount += pendingLeave;
    docCount += pendingDocs;

    const latest = latestByControlEmployee(records, { approvedOnly: true });
    for (const c of controls) {
      for (const e of employees) {
        if (!controlApplies(c, e)) continue;
        const cell = computeCellStatus(c, latest.get(`${c._id}_${e._id}`), today, {
          draw: draws.get(c._id.toString()), employeeId: e._id.toString(),
        });
        if (cell.status === "overdue" || cell.status === "missing") {
          items.push({
            id: `cc_${project._id}_${c._id}_${e._id}`, severity: "overdue",
            title: `${project.name}: ${e.name} — ${c.name}`,
            detail: cell.needsBaseline ? "First-time test needed"
              : cell.status === "missing" ? "Never recorded"
              : `${cell.surprisePending ? "Random test overdue" : "Overdue"} ${Math.abs(cell.daysLeft ?? 0)}d`,
            href: `/p/${project.slug}/compliance`,
          });
        } else if (cell.status === "due_soon") {
          items.push({
            id: `cc_${project._id}_${c._id}_${e._id}`, severity: "warning",
            title: `${project.name}: ${e.name} — ${c.name}`,
            detail: cell.surprisePending ? `Random test pending · due in ${cell.daysLeft}d` : `Due in ${cell.daysLeft}d`,
            href: `/p/${project.slug}/compliance`,
          });
        }
      }
    }
    if (pendingLeave || pendingDocs) {
      items.push({
        id: `approvals_${project._id}`, severity: "info",
        title: `${project.name}: approvals waiting`,
        detail: `${pendingLeave} leave · ${pendingDocs} documents`,
        href: `/p/${project.slug}/approvals`,
      });
    }
  }
  items.sort((a, b) => (a.severity === "overdue" ? -1 : 1) - (b.severity === "overdue" ? -1 : 1));

  return NextResponse.json({
    count: items.filter((i) => i.severity !== "info").length + leaveCount + docCount,
    urgent: items.filter((i) => i.severity === "overdue").length,
    items: items.slice(0, 30),
  });
});
