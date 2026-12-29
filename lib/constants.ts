export const PROJECT_ROLES = [
  "PROGRAM_HEAD",
  "PROJECT_LEAD",
  "OPS_LEAD",
  "FLEET_MANAGER",
  "HR_COMPLIANCE",
  "FINANCE",
  "MIS",
  "VIEWER",
  "DRIVER",
  "CLIENT",
] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export const ROLE_LABELS: Record<ProjectRole, string> = {
  PROGRAM_HEAD: "Program Head",
  PROJECT_LEAD: "Project Lead",
  OPS_LEAD: "Operations Lead",
  FLEET_MANAGER: "Fleet Manager",
  HR_COMPLIANCE: "HR / Compliance",
  FINANCE: "Finance",
  MIS: "MIS",
  VIEWER: "Viewer",
  DRIVER: "Driver",
  CLIENT: "Client",
};

export const PERMISSIONS = [
  "manage:daily",
  "review:hr",
  "review:operations",
  "archive:daily",
  "view:dashboard",
  "view:analytics",
  "view:roster",
  "manage:roster",
  "view:attendance",
  "manage:attendance",
  "approve:attendance", // senior sign-off on OTHER people's submitted attendance
  // My own attendance marks land approved instead of pending. Separate from
  // approve:attendance so a role can be trusted to file attendance without
  // also being handed sign-off over everyone else's.
  "autoapprove:attendance",
  "view:leave",
  "manage:leave",
  "approve:driver-leave", // approve a DRIVER's leave without waiting for HR clearance (see skipsHrReview)
  "manage:leave-categories", // create/edit/deactivate leave categories — separate from manage:leave (approving individual requests)
  "view:compliance",
  "manage:compliance", // record checks, upload evidence
  "approve:compliance", // senior sign-off on manager-recorded compliance checks
  "manage:controls", // create/edit compliance controls
  "view:documents",
  "manage:documents", // final verify / reject / share-with-client — senior manager only
  "view:shared-documents", // client portal — read-only, only docs flagged sharedWithClient
  "view:audit",
  "manage:members",
  "manage:project",
  "export:data", // CSV export across modules
  "manage:helpdesk", // reply to driver tickets, change status, manage KB articles
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Management-side permission matrix. DRIVER has no management permissions —
 *  drivers only use /me routes which are scoped to their own employee record.
 *
 *  Approval chain: attendance marked by Ops Lead/Project Lead and compliance
 *  checks recorded by HR land as "pending" and only take effect once a
 *  Program Head or Admin approves them (approve:attendance / approve:compliance
 *  — granted only to PROGRAM_HEAD here; ADMIN bypasses the permission system
 *  entirely, see lib/authz.ts). autoapprove:attendance opts a role out of that
 *  queue for its OWN marks only — grant it in /admin/rbac. Document verification is senior-only for the
 *  same reason: manage:documents is intentionally absent from HR_COMPLIANCE. */
export const ROLE_PERMISSIONS: Record<ProjectRole, Permission[]> = {
  // Program Heads keep the two-person HR + Operations review for leave.
  PROGRAM_HEAD: PERMISSIONS.filter((p) => p !== "approve:driver-leave"),
  PROJECT_LEAD: [
    "manage:daily", "review:operations", "archive:daily",
    "view:dashboard", "view:analytics", "view:roster", "manage:roster", "view:attendance",
    "manage:attendance", "view:leave", "manage:leave", "view:compliance",
    "view:documents", "view:audit", "manage:project", "export:data", "manage:helpdesk",
  ],
  OPS_LEAD: [
    "manage:daily", "review:operations",
    "view:dashboard", "view:analytics", "view:roster", "manage:roster", "view:attendance",
    "manage:attendance", "view:leave", "manage:leave", "view:compliance", "export:data",
    "manage:helpdesk",
  ],
  // Attendance, Leave and Shift Roster Plan, view and edit (see
  // ROLE_HIDDEN_TABS). They approve drivers' leave directly; review:operations
  // lets them approve everyone else's once HR has cleared it. view:dashboard is the base every project page loads from.
  FLEET_MANAGER: [
    "view:dashboard", "view:roster", "manage:roster", "view:attendance", "manage:attendance",
    "view:leave", "manage:leave", "manage:leave-categories", "review:operations",
    "approve:driver-leave",
  ],
  HR_COMPLIANCE: [
    "manage:daily", "review:hr", "archive:daily",
    "view:dashboard", "view:analytics", "view:roster", "view:attendance", "view:leave",
    "view:compliance", "manage:compliance", "manage:controls",
    "view:documents", "view:audit", "export:data", "manage:helpdesk",
  ],
  FINANCE: [
    "view:dashboard", "view:analytics", "view:roster", "view:attendance", "view:leave",
    "view:compliance", "export:data",
  ],
  MIS: [
    "view:dashboard", "view:analytics", "view:roster", "view:attendance", "view:leave",
    "view:compliance", "export:data",
  ],
  VIEWER: [
    "view:dashboard", "view:analytics", "view:roster", "view:attendance", "view:leave",
    "view:compliance",
  ],
  DRIVER: [],
  // Client login: sees nothing but the Document Share tab, and only documents
  // a senior manager has explicitly flagged sharedWithClient.
  CLIENT: ["view:shared-documents"],
};

/** Sidebar tabs left out for a role even though its permissions would show
 *  them: one permission (e.g. view:roster) covers several pages. This only
 *  tidies the menu; access itself is decided by the permissions above. */
export const ROLE_HIDDEN_TABS: Partial<Record<ProjectRole, readonly string[]>> = {
  FLEET_MANAGER: ["planning", "roster", "hiring", "analytics?tab=fleet", "safety", "daily-check", "approvals"],
};

/** First page a role opens in a project; everyone else starts on the dashboard. */
export const ROLE_LANDING: Partial<Record<ProjectRole, string>> = {
  CLIENT: "document-share", // client logins have no dashboard access
  FLEET_MANAGER: "attendance",
};

/** present/late/half_day are DERIVED from check-in/check-out times against the
 *  employee's shift (see lib/shift.ts deriveAttendanceStatus) — never picked
 *  directly. leave comes from leave approvals, week_off from the weekly
 *  pattern; absent is kept for historical rows. */
/** No more than this share of the active roster should be on leave on any one
 *  day. Approvals over it are warned about loudly, not silently blocked —
 *  a manager may still have a good reason. */
export const LEAVE_CAP_PERCENT = 15;

/** Training/onboarding groups a team member belongs to. */
export const COHORTS = ["Cohort 1", "Cohort 2", "Cohort 3", "Cohort 4"] as const;
export type Cohort = (typeof COHORTS)[number];

export const ATTENDANCE_STATUSES = [
  "present", "absent", "late", "half_day", "leave", "week_off",
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = {
  present: "Present",
  absent: "Absent",
  late: "Late",
  half_day: "Half day",
  leave: "On leave",
  week_off: "Week off",
};

/** Shared by Attendance and ComplianceRecord — the senior-approval chain. */
export const APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const APPROVAL_LABELS: Record<ApprovalStatus, string> = {
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
};

export const LEAVE_TYPES = ["annual", "sick", "personal", "unpaid", "other"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  annual: "Annual leave",
  sick: "Sick leave",
  personal: "Personal",
  unpaid: "Unpaid",
  other: "Other",
};

export const LEAVE_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const EMPLOYEE_STATUSES = ["active", "pipeline", "inactive"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

/** The client's canonical operational roles. Kept as free text on the
 *  Employee document (not an enum) so historical values still read back —
 *  the roster form offers these plus whatever a record already holds. */
export const JOB_ROLES = [
  "Driver", "Depot Ops", "Fleet Manager", "Team Lead", "AVOS", "AVOM", "Trainer",
] as const;

/** Legacy/imported spellings mapped onto the canonical list above. */
export const JOB_ROLE_ALIASES: Record<string, string> = {
  "avos cts": "AVOS",
  "mapper": "Driver", // client decision: mappers are drivers for compliance purposes
  "support": "Depot Ops",
  "avom cts": "AVOM",
  "cts-training mngr": "Trainer",
  "cts training manager": "Trainer",
  "training manager": "Trainer",
  "depot operations": "Depot Ops",
  "fleet mgr": "Fleet Manager",
  "teamlead": "Team Lead",
};

export function canonicalJobRole(raw: string): string {
  const v = raw.trim();
  const alias = JOB_ROLE_ALIASES[v.toLowerCase()];
  if (alias) return alias;
  const exact = JOB_ROLES.find((r) => r.toLowerCase() === v.toLowerCase());
  return exact ?? v;
}

/** Whether this reviewer may approve a leave request before HR has cleared it:
 *  only a driver's, and never one the reviewer filed (that would be one person
 *  doing both halves). Admins hold every permission but keep the HR step. */
export function skipsHrReview(
  reviewer: { id: string; role: ProjectRole | "ADMIN"; can: (p: Permission) => boolean },
  leave: { jobRole?: string | null; requestedBy?: string | null },
): boolean {
  return reviewer.role !== "ADMIN" && reviewer.can("approve:driver-leave")
    && canonicalJobRole(leave.jobRole ?? "") === "Driver" && leave.requestedBy !== reviewer.id;
}

export const DOCUMENT_STATUSES = ["pending", "verified", "rejected"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const COMPLIANCE_STATUSES = ["valid", "due_soon", "overdue", "missing", "not_applicable"] as const;
export type ComplianceStatus = (typeof COMPLIANCE_STATUSES)[number];

export const COMPLIANCE_LABELS: Record<ComplianceStatus, string> = {
  valid: "Valid",
  due_soon: "Due soon",
  overdue: "Overdue",
  missing: "Missing",
  not_applicable: "N/A",
};

/** Built-in control frequencies (days). Custom controls can use any number. */
export const FREQUENCY_PRESETS = [
  { label: "Monthly", days: 30 },
  { label: "Quarterly", days: 91 },
  { label: "Half-yearly", days: 182 },
  { label: "Yearly", days: 365 },
] as const;

/* ------------------------------ Helpdesk -------------------------------- */
export const TICKET_STATUSES = ["open", "in_progress", "resolved"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  resolved: "Resolved",
};

export const TICKET_CATEGORIES = [
  "general", "shift", "leave", "payroll", "vehicle", "document", "app", "other",
] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export const TICKET_CATEGORY_LABELS: Record<TicketCategory, string> = {
  general: "General question",
  shift: "Shift / schedule",
  leave: "Leave",
  payroll: "Payroll",
  vehicle: "Vehicle issue",
  document: "Documents",
  app: "App / login problem",
  other: "Other",
};

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_UPLOAD_MIMES = [
  "application/pdf", "image/jpeg", "image/png", "image/webp",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
];

/** Saved Docs / Emails / MOM: the extension picks the type — file.type is blank or wrong for .eml/.msg on Windows. */
export const SAVED_FILE_TYPES: Record<string, string> = {
  eml: "message/rfc822", msg: "application/vnd.ms-outlook",
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv", txt: "text/plain",
};
export const SAVED_ACCEPT = Object.keys(SAVED_FILE_TYPES).map((e) => `.${e}`).join(",");
/** MOM records are filed by this title prefix + date, so they need no schema field. */
export const MOM_PREFIX = "MOM — ";
/** Published hiring reports are Excel files filed the same way: prefix + date in the title. */
export const HIRING_PREFIX = "Hiring report — ";
/** Hiring scope for the project-wide plan (as opposed to one cohort's own numbers). */
export const ALL_COHORTS = "All cohorts";

export const BRAND = {
  name: "JSAN OpsDesk",
  company: "JSAN Consulting",
  primary: "#03548B",
  navy: "#062B45",
};
