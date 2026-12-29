import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import {
  Employee, ComplianceControl, ComplianceRecord, LeaveRequest, DocumentModel, PENDING_DOC_QUERY } from "@/lib/models";
import {
  computeCellStatus, latestByControlEmployee, controlApplies, todayStr,
} from "@/lib/compliance";
import { latestDraws } from "@/lib/surprise";

export interface AlertItem {
  id: string;
  severity: "overdue" | "warning" | "info";
  title: string;
  detail: string;
  href: string;
}

/** Lightweight alert feed for the notification bell — compliance items due
 *  within their control's alert window (default 3 days) or overdue, plus
 *  leave and document approvals waiting on this user's role. Polled by the
 *  bell, so this stays cheap: no trend/coverage computation like /summary. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, can } = await requireProjectAccess(slug, "view:dashboard");
    const today = todayStr();

    const [employees, controls, records, draws, pendingLeave, pendingDocs] = await Promise.all([
      Employee.find({ projectId: project._id, status: "active" }),
      ComplianceControl.find({ projectId: project._id, active: true }),
      ComplianceRecord.find({ projectId: project._id }),
      latestDraws(project._id),
      can("manage:leave")
        ? LeaveRequest.find({ projectId: project._id, status: "pending" }).sort({ createdAt: -1 }).lean()
        : Promise.resolve([]),
      can("manage:documents")
        ? DocumentModel.find({ projectId: project._id, ...PENDING_DOC_QUERY }).sort({ createdAt: -1 }).lean()
        : Promise.resolve([]),
    ]);

    const items: AlertItem[] = [];
    const latest = latestByControlEmployee(records, { approvedOnly: true });
    // Compliance alerts link to the Compliance page, so only for roles that can open it.
    for (const c of can("view:compliance") ? controls : []) {
      for (const e of employees) {
        if (!controlApplies(c, e)) continue;
        const cell = computeCellStatus(c, latest.get(`${c._id}_${e._id}`), today, {
          draw: draws.get(c._id.toString()), employeeId: e._id.toString(),
        });
        if (cell.status === "overdue" || cell.status === "missing") {
          items.push({
            id: `cc_${c._id}_${e._id}`, severity: "overdue",
            title: `${e.name} — ${c.name}`,
            detail: cell.needsBaseline ? "First-time test needed"
              : cell.status === "missing" ? "Never recorded"
              : `${cell.surprisePending ? "Random test overdue" : "Overdue"} ${Math.abs(cell.daysLeft ?? 0)}d`,
            href: `/p/${project.slug}/compliance`,
          });
        } else if (cell.status === "due_soon") {
          items.push({
            id: `cc_${c._id}_${e._id}`, severity: "warning",
            title: `${e.name} — ${c.name}`,
            detail: cell.surprisePending ? `Random test pending · due in ${cell.daysLeft}d` : `Due in ${cell.daysLeft}d`,
            href: `/p/${project.slug}/compliance`,
          });
        }
      }
    }
    items.sort((a, b) => (a.severity === "overdue" ? -1 : 1) - (b.severity === "overdue" ? -1 : 1));

    for (const l of pendingLeave.slice(0, 10)) {
      items.push({
        id: `lv_${l._id}`, severity: "info",
        title: "Leave request waiting",
        detail: `${l.categoryName ?? l.type ?? "Leave"} · ${l.startDate} → ${l.endDate}`,
        href: `/p/${project.slug}/approvals`,
      });
    }
    for (const d of pendingDocs.slice(0, 10)) {
      items.push({
        id: `doc_${d._id}`, severity: "info",
        title: "Document awaiting verification",
        detail: d.title,
        href: `/p/${project.slug}/approvals`,
      });
    }

    return NextResponse.json({
      count: items.filter((i) => i.severity !== "info").length + pendingLeave.length + pendingDocs.length,
      urgent: items.filter((i) => i.severity === "overdue").length,
      items: items.slice(0, 30),
    });
  }
);
