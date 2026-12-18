import type { Analytics } from "./analytics";
import type { ReportChart, ReportPayload, ReportSection } from "./report-export";

// Same palette as the Analytics page, so exported charts match what's on screen.
const STATUS = { good: "#0ca30c", warning: "#fab219", serious: "#ec835a", critical: "#d03b3b", neutral: "#898781" };
const CATEGORICAL = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7", "#e34948"];
const cat = (i: number) => CATEGORICAL[i % CATEGORICAL.length]!;
const shortDay = (d: string) => {
  const dt = new Date(d + "T00:00:00Z");
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};
const monthLabel = (m: string) => {
  const dt = new Date(`${m}-01T00:00:00Z`);
  return Number.isNaN(dt.getTime()) ? m : dt.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
};

/** The Analytics page's charts, from the same numbers. Empty ones are left out. */
function buildCharts(a: Analytics): ReportChart[] {
  const charts: ReportChart[] = [
    { title: "Attendance trend", kind: "line", unit: "%", points: a.attendanceTrend.map((t) => ({ label: shortDay(t.date), value: t.rate })) },
    { title: "Compliance status", kind: "bars", points: [
      { label: "Valid", value: a.complianceBreakdown.valid ?? 0, color: STATUS.good },
      { label: "Due soon", value: a.complianceBreakdown.due_soon ?? 0, color: STATUS.warning },
      { label: "Overdue", value: a.complianceBreakdown.overdue ?? 0, color: STATUS.critical },
      { label: "Missing", value: a.complianceBreakdown.missing ?? 0, color: STATUS.serious },
    ] },
    { title: "Attendance by weekday", kind: "bars", unit: "%", points: a.weekdayPattern.map((w) => ({ label: w.label, value: w.rate, color: CATEGORICAL[0] })) },
    { title: "Headcount by role", kind: "bars", points: a.headcountByRole.map((r, i) => ({ label: r.role, value: r.count, color: cat(i) })) },
    { title: "Cohort spread", kind: "bars", points: a.cohortBreakdown.map((c, i) => ({ label: c.cohort, value: c.count, color: cat(i) })) },
    { title: "Leave by type", kind: "bars", points: a.leaveBreakdown.filter((l) => l.count > 0).map((l, i) => ({ label: l.label, value: l.count, color: cat(i) })) },
    { title: "Planned vs unplanned leave", kind: "bars", points: [
      { label: "Planned", value: a.plannedSplit.planned, color: STATUS.good },
      { label: "Unplanned", value: a.plannedSplit.unplanned, color: STATUS.critical },
      { label: "Not classified", value: a.plannedSplit.unclassified, color: STATUS.neutral },
    ].filter((x) => x.value > 0) },
    { title: "Leave request outcomes", kind: "bars", points: [
      { label: "Pending", value: a.leaveStatusCounts.pending ?? 0, color: STATUS.warning },
      { label: "Approved", value: a.leaveStatusCounts.approved ?? 0, color: STATUS.good },
      { label: "Rejected", value: a.leaveStatusCounts.rejected ?? 0, color: STATUS.critical },
      { label: "Cancelled", value: a.leaveStatusCounts.cancelled ?? 0, color: STATUS.neutral },
    ] },
    { title: "Approved leave days by month", kind: "bars", points: a.leaveTrend.map((t) => ({ label: monthLabel(t.month), value: t.days, color: CATEGORICAL[0] })) },
  ];
  return charts.filter((c) => c.points.some((x) => x.value > 0));
}

/** Turns raw analytics into the shape every export consumes — the PDF, the
 *  PowerPoint deck and the HTML email all render this one object, so a number
 *  can never say one thing on screen and another in the inbox.
 *
 *  Lives outside the React page so the scheduled-report cron can build the
 *  identical report with no browser involved. */

const n = (v: number | null | undefined) => (v === null || v === undefined || v === 0 ? "—" : String(v));

export function fmtDay(d?: string): string {
  if (!d) return "—";
  const dt = new Date(d + "T00:00:00Z");
  return Number.isNaN(dt.getTime())
    ? d
    : dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function buildReportPayload(
  a: Analytics,
  meta: { projectName: string; client?: string; generatedAt?: string }
): ReportPayload {
  const sections: ReportSection[] = [];

  sections.push({
    title: "Compliance by check",
    rows: [
      ["Check", "Valid", "Due soon", "Overdue", "Missing", "% valid"],
      ...a.complianceByControl.map((c) => [
        c.name, n(c.valid), n(c.due_soon), n(c.overdue), n(c.missing), `${c.pct}%`,
      ]),
      ["Total", n(a.complianceBreakdown.valid), n(a.complianceBreakdown.due_soon),
        n(a.complianceBreakdown.overdue), n(a.complianceBreakdown.missing), ""],
    ],
    note: "Senior-approved records only — the same figures as the compliance matrix.",
  });

  sections.push({
    title: "Attendance by role",
    rows: [
      ["Role", "People", "Days worked", "Late", "Absent", "Productive h", "Punctual"],
      ...a.attendanceByRole.map((r) => [
        r.role, String(r.people), n(r.onShift), n(r.late), n(r.absent),
        r.productive ? r.productive.toFixed(1) : "—",
        r.punctuality === null ? "—" : `${r.punctuality}%`,
      ]),
    ],
    note: "Person-days over the reporting period.",
  });

  sections.push({
    title: "Attendance by weekday",
    rows: [
      ["Weekday", "On shift", "Scheduled", "Rate"],
      ...a.weekdayPattern.map((w) => [w.label, n(w.onShift), n(w.total), `${w.rate}%`]),
    ],
  });

  if (a.topAbsence.length) {
    sections.push({
      title: "Most absence and lateness",
      rows: [
        ["Team member", "Role", "Absent", "Late", "Days worked"],
        ...a.topAbsence.map((p) => [p.name, p.jobRole, n(p.absent), n(p.late), n(p.onShift)]),
      ],
      note: "Ranked worst first; absences weigh double a late arrival.",
    });
  }

  if (a.topProductive.length) {
    sections.push({
      title: "Most productive hours",
      rows: [
        ["Team member", "Role", "Productive h", "Days worked"],
        ...a.topProductive.map((p) => [p.name, p.jobRole, p.productive.toFixed(1), n(p.onShift)]),
      ],
      note: "Productive hours are typed per day by the manager; training is recorded separately and not included. Other duties are recorded but not counted.",
    });
  }

  sections.push({
    title: "Leave",
    rows: [
      ["Measure", "Value"],
      ["Requests filed", String(a.summary.leaveRequests)],
      ["Approved days", String(a.summary.totalLeaveDays)],
      ["Planned days", n(a.plannedSplit.planned)],
      ["Unplanned days", n(a.plannedSplit.unplanned)],
      ["Not classified", n(a.plannedSplit.unclassified)],
      ["Pending", n(a.leaveStatusCounts.pending)],
      ["Rejected", n(a.leaveStatusCounts.rejected)],
    ],
  });

  sections.push({
    title: "Open work",
    rows: [
      ["Waiting on someone", "Count"],
      ["Attendance awaiting approval", n(a.approvals.attendance)],
      ["Compliance checks awaiting review", n(a.approvals.compliance)],
      ["Leave requests pending", n(a.approvals.leave)],
      ["Documents awaiting verification", n(a.approvals.documents)],
      ["Helpdesk tickets open", n(a.helpdesk.open)],
      ["Total outstanding", n(a.approvals.total)],
    ],
    note: "Everything currently sitting in somebody's queue.",
  });

  if (a.internalControl) {
    sections.push({
      title: "Internal control",
      rows: [
        ["Measure", "Value"],
        ["Round drawn", fmtDay(a.internalControl.drawnOn)],
        ["Due by", fmtDay(a.internalControl.dueBy)],
        ["Sampled", `${a.internalControl.sampled} of ${a.internalControl.poolSize}`],
        ["Validated", n(a.internalControl.validated)],
        ["Flagged", n(a.internalControl.flagged)],
        ["Still to check", n(a.internalControl.pending)],
      ],
      note: "Weekly QA sweep across compliance records, attendance and decided leave.",
    });
  }

  sections.push({
    title: "Data quality",
    rows: [
      ["Check", "Value"],
      ["Attendance coverage", `${a.dataQuality.coveragePct}%`],
      ["Days with no attendance record", n(a.dataQuality.unrecordedDays)],
      ["Worked days with no check-in/out", n(a.dataQuality.shiftsWithoutTimes)],
      ["Active people with no shift", n(a.dataQuality.peopleWithoutShift)],
      ["Active people with no cohort", n(a.dataQuality.peopleWithoutCohort)],
      ["Active people with no email", n(a.dataQuality.peopleWithoutEmail)],
    ],
    note: "A zero elsewhere in this report often means nothing was recorded rather than nothing happened — these are the gaps behind it.",
  });

  sections.push({
    title: "Headcount",
    rows: [
      ["Role", "Active"],
      ...a.headcountByRole.map((r) => [r.role, String(r.count)]),
      ["Total active", String(a.employeeStatusCounts.active ?? 0)],
      ["Pipeline", String(a.employeeStatusCounts.pipeline ?? 0)],
      ["Inactive", String(a.employeeStatusCounts.inactive ?? 0)],
    ],
  });

  return {
    projectName: meta.projectName,
    subtitle: meta.client ? `${meta.client} · Operations analytics` : "Operations analytics",
    period: `${fmtDay(a.range.from)} – ${fmtDay(a.range.to)}`,
    generatedAt: meta.generatedAt ?? new Date().toLocaleString("en-GB", {
      day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    }),
    headline: [
      { label: "Active headcount", value: String(a.summary.activeHeadcount) },
      { label: "Avg attendance rate", value: `${a.summary.avgAttendanceRate}%` },
      { label: "On time", value: `${a.punctuality.onTimePct}%`, hint: `${a.punctuality.late} late arrivals` },
      { label: "Productive hours", value: a.productivity.totalHours.toFixed(1),
        hint: `${a.productivity.avgPerShift.toFixed(1)}h avg per shift` },
      { label: "Compliance issues", value: String(a.summary.complianceIssues), hint: "overdue or never done" },
      { label: "Approved leave days", value: String(a.summary.totalLeaveDays),
        hint: `${a.summary.leaveRequests} requests` },
    ],
    charts: buildCharts(a),
    sections,
  };
}
