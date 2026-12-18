import { NextResponse } from "next/server";
import { getOwnEmployees } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import {
  Project, ComplianceControl, ComplianceRecord, Attendance, LeaveRequest,
  DocumentModel,
} from "@/lib/models";
import {
  computeCellStatus, latestByControlEmployee, controlApplies, todayStr, addDays,
} from "@/lib/compliance";
import { computeLeaveBalance } from "@/lib/leave-balance";
import { latestDraws } from "@/lib/surprise";

/** Driver-portal overview. Every query is keyed by the employee records that
 *  belong to the signed-in user's email — client input is never trusted. */
export const GET = withApi(async () => {
  const { user, employees } = await getOwnEmployees();
  const today = todayStr();
  const monthStart = today.slice(0, 8) + "01";

  const cards = [];
  for (const employee of employees) {
    const [project, controls, records, draws, attendance, leaves, documents, leaveBalance] = await Promise.all([
      Project.findById(employee.projectId),
      ComplianceControl.find({ projectId: employee.projectId, active: true }),
      ComplianceRecord.find({ projectId: employee.projectId, employeeId: employee._id }),
      latestDraws(employee.projectId),
      Attendance.find({
        projectId: employee.projectId,
        employeeId: employee._id,
        date: { $gte: addDays(monthStart, -31), $lte: today },
      }).sort({ date: -1 }).lean(),
      LeaveRequest.find({ projectId: employee.projectId, employeeId: employee._id })
        .sort({ createdAt: -1 }).limit(10).lean(),
      DocumentModel.find({ projectId: employee.projectId, employeeId: employee._id })
        .sort({ createdAt: -1 }).lean(),
      computeLeaveBalance(employee),
    ]);
    if (!project || project.status !== "active") continue;

    const latest = latestByControlEmployee(records, { approvedOnly: true });
    const pendingLatest = latestByControlEmployee(records.filter((r) => r.approvalStatus === "pending"));
    const compliance = controls
      .filter((c) => controlApplies(c, employee))
      .map((c) => {
        const cell = computeCellStatus(c, latest.get(`${c._id}_${employee._id}`), today, {
          draw: draws.get(c._id.toString()), employeeId: employee._id.toString(),
        });
        const pending = pendingLatest.get(`${c._id}_${employee._id}`);
        return {
          controlId: c._id.toString(),
          name: c.name,
          description: c.description,
          frequencyDays: c.frequencyDays,
          requiresEvidence: c.requiresEvidence,
          ...cell,
          hasPendingReview: !!pending,
          pendingCompletedAt: pending?.completedAt,
        };
      });

    cards.push({
      employeeId: employee._id.toString(),
      project: { name: project.name, slug: project.slug, client: project.client },
      profile: {
        name: employee.name, jobRole: employee.jobRole, car: employee.car,
        shiftTiming: employee.shiftTiming, status: employee.status,
        ldap: employee.ldap, weeklyPattern: employee.weeklyPattern,
      },
      compliance,
      leaveBalance,
      attendance: attendance.map((a) => ({ date: a.date, status: a.status, shift: a.shift, approvalStatus: a.approvalStatus })),
      leaves: leaves.map((l) => ({
        id: l._id.toString(), type: l.type, categoryName: l.categoryName,
        startDate: l.startDate, endDate: l.endDate,
        days: l.days, status: l.status, reason: l.reason, decisionNote: l.decisionNote,
        documentId: l.documentId?.toString(), plannedType: l.plannedType,
      })),
      documents: documents.map((d) => ({
        id: d._id.toString(), title: d.title, filename: d.filename, status: d.status,
        note: d.note, createdAt: d.createdAt, size: d.size,
      })),
    });
  }

  return NextResponse.json({
    user: { name: user.name, email: user.email },
    cards,
    today,
  });
});
