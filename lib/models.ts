import mongoose, { Schema, model, models, Types } from "mongoose";
import type {
  ProjectRole, AttendanceStatus, LeaveType, LeaveStatus,
  EmployeeStatus, DocumentStatus, ApprovalStatus,
  TicketStatus, TicketCategory, Permission,
} from "./constants";

/* ------------------------------- User ---------------------------------- */
export interface IUser {
  _id: Types.ObjectId;
  email: string;
  name: string;
  passwordHash: string;
  globalRole: "ADMIN" | "USER";
  status: "active" | "disabled";
  mustChangePassword: boolean;
  lastLoginAt?: Date;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    globalRole: { type: String, enum: ["ADMIN", "USER"], default: "USER" },
    status: { type: String, enum: ["active", "disabled"], default: "active" },
    mustChangePassword: { type: Boolean, default: false },
    lastLoginAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

/* ------------------------------ Project --------------------------------- */
/**
 * DO NOT collapse this into a single-tenant model. The client's "standalone"
 * requirement refers to infrastructure/compliance independence (own DB,
 * own deployment, no shared services with unrelated apps like the screening
 * portal), not to single-tenancy. OpsDesk stays SaaS multi-project by design:
 * one Admin account, N Project documents, each with its own roster,
 * attendance, leave, compliance controls and audit trail (see requireProjectAccess
 * in lib/authz.ts for the per-project isolation boundary). New client
 * programs are onboarded as a new Project — never a new deployment.
 */
export interface IProject {
  depot?: { lat: number; lng: number; radius: number };
  _id: Types.ObjectId;
  name: string;
  slug: string;
  client: string;
  country: string;
  city?: string;
  timezone: string;
  status: "active" | "archived";
  description?: string;
  shiftTemplates: string[];
  carCount?: number;
  /** Target headcount per job role, e.g. { Driver: 70, "Depot Ops": 5 }.
   *  Drives the "required vs actual" gap on the roster; absent means no
   *  target has been set for that role. */
  roleTargets?: Record<string, number>;
  /** Demand per cohort: { "Cohort 1": { Driver: 30, ... }, ... }. Independent
   *  of roleTargets, which stays the project-wide plan shown under
   *  "All cohorts" — the roster flags it when the two drift apart. */
  cohortTargets?: Record<string, Record<string, number>>;
  /** Hiring pipeline: candidates in process but not on the roster yet, typed as
   *  plain numbers per role (project-wide) and per cohort/role. Roster people
   *  with status "pipeline" are counted on top of these. */
  rolePipeline?: Record<string, number>;
  cohortPipeline?: Record<string, Record<string, number>>;
  /** How many vehicles each shift is supposed to have on the road, e.g.
   *  { "08:00-17:00": 5 }. The fleet view measures operational against this. */
  vehicleTargets?: Record<string, number>;
  /** What one deployable team is made of, e.g. [{role:"Driver",count:1},
   *  {role:"AVOS",count:1}]. The readiness engine checks every planned
   *  team-shift against this. Empty = one Driver per team. */
  teamRoles?: { role: string; count: number }[];
  /** Weekly internal-control QA sweep: managers re-verify a random slice of
   *  the compliance records currently on file (any control, any employee) —
   *  distinct from Random mode, which draws untested PEOPLE for a fresh
   *  test. This audits documents already filed. */
  complianceAudit?: { enabled: boolean; percent: number; weekday: number };
  /** Auto attendance from the Daily check app (lib/daily-check.ts). PIN and
   *  session token are stored encrypted (lib/crypto.ts), never returned. */
  attendanceSync?: {
    enabled: boolean; url?: string; ldap?: string; pinEnc?: string; tokenEnc?: string;
    lastRunAt?: Date; lastResult?: Record<string, unknown>; lastError?: string;
  };
  /** Shift roster plan settings (lib/roster-store.ts): each group's shifts and
   *  daily demand, days the operation is closed, and the managers' standing
   *  requests the planner must keep honouring. */
  rosterPlan?: RosterPlanSettings;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface RosterPlanSettings {
  groups?: Record<string, {
    shifts?: string[];
    demand?: Record<string, number>;
    /** Employee ids of the rotational week-off cover — they hold the same
     *  stint rhythm but only actually work days a shift is still short. */
    relief?: string[];
    /** Ride-along trainees: never more on a shift/day than the capBy group. */
    rideAlong?: boolean;
    /** Group key of the drivers whose daily headcount caps this group. */
    capBy?: string;
    /** Vehicles available at once: the most people that can be on simultaneous
     *  shifts (daytime S1+S2, night S3+S4) in a day. */
    fleetCap?: number;
    rules?: { minRestHours?: number; daysOff?: number; rotate?: boolean; maxConsecutive?: number };
  }>;
  closed?: string[];
  pins?: { id: string; type: "off" | "shift" | "avoid"; employeeId: string; from: string; to: string; shift?: string; note?: string; by?: string; at?: string }[];
  demandOverrides?: { id: string; group: string; shift: string; from: string; to: string; count: number; note?: string }[];
}

const ProjectSchema = new Schema<IProject>(
  {
    depot: { type: Schema.Types.Mixed },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    client: { type: String, default: "", trim: true },
    country: { type: String, default: "", trim: true },
    city: { type: String, trim: true },
    timezone: { type: String, default: "Europe/Madrid" },
    status: { type: String, enum: ["active", "archived"], default: "active" },
    description: String,
    shiftTemplates: { type: [String], default: [] },
    carCount: Number,
    // Plain object rather than a Map: it round-trips through JSON unchanged
    // and the key set is whatever job roles the project actually uses.
    roleTargets: { type: Schema.Types.Mixed, default: {} },
    cohortTargets: { type: Schema.Types.Mixed, default: {} },
    rolePipeline: { type: Schema.Types.Mixed, default: {} },
    cohortPipeline: { type: Schema.Types.Mixed, default: {} },
    vehicleTargets: { type: Schema.Types.Mixed, default: {} },
    teamRoles: { type: Schema.Types.Mixed, default: [] },
    complianceAudit: {
      enabled: { type: Boolean, default: false },
      percent: { type: Number, default: 20 },
      weekday: { type: Number, default: 1 }, // Monday
    },
    attendanceSync: {
      enabled: { type: Boolean, default: false },
      url: String, ldap: String, pinEnc: String, tokenEnc: String,
      lastRunAt: Date, lastResult: Schema.Types.Mixed, lastError: String,
    },
    rosterPlan: { type: Schema.Types.Mixed, default: {} },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

/* ----------------------------- Membership ------------------------------- */
export interface IMembership {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  projectId: Types.ObjectId;
  role: ProjectRole;
  addedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const MembershipSchema = new Schema<IMembership>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    role: { type: String, required: true },
    addedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
MembershipSchema.index({ userId: 1, projectId: 1 }, { unique: true });
MembershipSchema.index({ projectId: 1 });

/* ------------------------------ Employee -------------------------------- */
export interface IEmployee {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  name: string;
  email?: string;
  ldap?: string;
  jobRole: string; // Driver, Mapper, Team Lead, ...
  /** Legacy: no longer settable when adding or editing someone. Kept because
   *  Daily Control's open-seat maths still reads it off existing rows. */
  car?: string;
  /** Training/onboarding group — "Cohort 1".."Cohort 4". */
  cohort?: string;
  shiftTiming?: string;
  status: EmployeeStatus;
  phone?: string;
  startDate?: Date;
  /** Onboarding milestones — Training tab. All plain YYYY-MM-DD strings,
   *  entered by hand as each one happens; undated until then. */
  googleOnboardingDate?: string;
  firstTravelDate?: string;
  trainingStartDate?: string;
  /** Only set while trainingResult is "completed" — the employee PATCH route clears it otherwise. */
  trainingCompletionDate?: string;
  /** Training outcome; production-ready requires "completed". Unset = still in training. */
  trainingResult?: "completed" | "failed" | null;
  trainingComment?: string | null;
  notes?: string;
  weeklyPattern?: string[]; // 7 entries Mon..Sun: shift string or "WO"
  /** Total leave days allotted (the "leave umbrella"), covering every leave
   *  type except "unpaid" — unpaid leave exists specifically for once this
   *  runs out, so it never draws against it. Undefined = not enforced
   *  (unlimited), preserving existing employees' behavior. See
   *  lib/leave-balance.ts for how remaining balance is derived. */
  leaveUmbrella?: number | null;
  /** HR / compliance / safety restriction that stops deployment regardless
   *  of everything else being in order. `until` absent = open-ended. */
  deploymentBlock?: { reason: string; since: string; until?: string } | null;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const EmployeeSchema = new Schema<IEmployee>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, lowercase: true, trim: true },
    ldap: { type: String, trim: true },
    jobRole: { type: String, default: "Driver", trim: true },
    car: String,
    cohort: { type: String, trim: true },
    shiftTiming: String,
    status: { type: String, default: "active" },
    phone: String,
    startDate: Date,
    googleOnboardingDate: String,
    firstTravelDate: String,
    trainingStartDate: String,
    trainingCompletionDate: String,
    trainingResult: String,
    trainingComment: String,
    notes: String,
    weeklyPattern: { type: [String], default: undefined },
    leaveUmbrella: Number,
    deploymentBlock: { type: Schema.Types.Mixed, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
EmployeeSchema.index({ projectId: 1, status: 1 });
EmployeeSchema.index({ projectId: 1, email: 1 });

/* ----------------------------- Attendance ------------------------------- */
export interface IAttendance {
  driverProof?: Types.ObjectId;
  driverProofAt?: Date;
  breathRequestedAt?: Date;
  /** Breathalyzer done by a Depot Ops specialist in the driver portal's Depot tasks. */
  breathResult?: "negative" | "positive";
  breathAt?: Date;
  breathBy?: string;
  breathById?: Types.ObjectId;
  /** Alertmeter result as reported by the driver with their photo (staff record the checked result in alertMeter). */
  driverAlertMeter?: "pass" | "fail";
  /** Portal check-in against the shift start: + minutes late, − minutes early. */
  checkInOffsetMinutes?: number;
  /** Driver's reason when the check-in was late or early beyond the grace period. */
  checkInReason?: string;
  /** Portal check-out before the minimum hours: time worked, and the driver's reason. */
  earlyCheckOutWorkedMinutes?: number;
  earlyCheckOutReason?: string;
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  employeeId: Types.ObjectId;
  date: string; // YYYY-MM-DD (project timezone)
  status: AttendanceStatus;
  shift?: string;
  checkIn?: string;
  checkOut?: string;
  /** Total break taken, in minutes — comes off the worked time. */
  breakMinutes?: number;
  /** Time in training / on other duties that day, in minutes. Training plus
   *  productiveHours decides overtime (lib/shift.ts overtimeOf); other is
   *  recorded for reporting only. Neither changes the derived
   *  present/late/half-day status. */
  trainingMinutes?: number;
  otherMinutes?: number;
  /** "Full-day training" checkbox: the whole span is training, so
   *  trainingMinutes is auto-filled from check-in/out/break instead of typed
   *  by hand — see fullDayTrainingHours in lib/shift.ts. The auto-derived
   *  minutes are NOT added into productiveHours (that would double-count the
   *  span); those rows count the net span. */
  fullDayTraining?: boolean;
  /** Daily pre-shift safety checks, entered alongside the clock times.
   *  Cleared (like checkIn/checkOut) whenever the day isn't on-shift. */
  alertMeter?: "pass" | "fail";
  breathalyzerValue?: number;
  /** Typed by the manager; training NOT included. Rows saved before
   *  2026-09-30 hold the old computed value (span + training − break) — read
   *  it through lib/shift.ts productiveOf, never raw. */
  productiveHours?: number;
  /** (check-out − check-in) − break, computed on write. Its presence also
   *  marks a row as saved under the typed-productive model (see productiveOf). */
  shiftHours?: number;
  notes?: string;
  /** The raw row Daily check returned for this person and day (clock-in,
   *  Alertmeter photo/done time, breathalyzer time/by, early/duplicate flags,
   *  upload count, depot flag). Kept whole so the UI can show everything the
   *  team leads recorded without another call. */
  dailyCheck?: Record<string, unknown>;
  /** "daily-check" = filled automatically from the Daily check app. Absent =
   *  typed in OpsDesk. A manual save clears it, and the sync never touches a
   *  row without it. */
  source?: string;
  markedBy?: Types.ObjectId;
  /** Senior-approval chain: Program Head/Admin marks auto-approve; everyone
   *  else's marks land "pending" until reviewed. See lib/authz.ts approve:attendance. */
  approvalStatus: ApprovalStatus;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  rejectionNote?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AttendanceSchema = new Schema<IAttendance>(
  {
    driverProof: Schema.Types.ObjectId,
    driverProofAt: Date,
    breathRequestedAt: Date,
    breathResult: String,
    breathAt: Date,
    breathBy: String,
    breathById: Schema.Types.ObjectId,
    driverAlertMeter: String,
    checkInOffsetMinutes: Number,
    checkInReason: { type: String, maxlength: 500 },
    earlyCheckOutWorkedMinutes: Number,
    earlyCheckOutReason: { type: String, maxlength: 500 },
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: "Employee", required: true },
    date: { type: String, required: true },
    status: { type: String, required: true },
    shift: String,
    checkIn: String,
    checkOut: String,
    breakMinutes: Number,
    trainingMinutes: Number,
    otherMinutes: Number,
    fullDayTraining: Boolean,
    alertMeter: String,
    breathalyzerValue: Number,
    // Must exist in the schema or Mongoose strict mode strips every $set of it
    // (and strictQuery hides it from find filters) — the interface alone is
    // not enough. See IAttendance's doc comment for the formula.
    productiveHours: Number,
    shiftHours: Number,
    notes: String,
    dailyCheck: { type: Schema.Types.Mixed },
    source: String,
    markedBy: { type: Schema.Types.ObjectId, ref: "User" },
    approvalStatus: { type: String, default: "pending" },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    approvedAt: Date,
    rejectionNote: String,
  },
  { timestamps: true }
);
AttendanceSchema.index({ projectId: 1, employeeId: 1, date: 1 }, { unique: true });
AttendanceSchema.index({ projectId: 1, date: 1 });
AttendanceSchema.index({ projectId: 1, approvalStatus: 1 });

/* ---------------------------- LeaveRequest ------------------------------ */
export interface ILeaveRequest {
  requiresHR?: boolean;
  hrBy?: Types.ObjectId;
  hrAt?: Date;
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  employeeId: Types.ObjectId;
  /** Legacy free-text classification, kept for historical rows created before
   *  Leave Categories existed. New requests use categoryId/categoryName
   *  instead — see lib/leave-balance.ts. */
  type: LeaveType;
  categoryId?: Types.ObjectId;
  categoryName?: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  days: number;
  reason?: string;
  /** Supporting evidence (medical note, travel proof, etc.) — mandatory on
   *  every new request, admin-filed or self-filed; see lib/validators.ts.
   *  A request filed before that rule may still be missing one — the
   *  approver is then required to attach one before they can approve it. */
  documentId?: Types.ObjectId;
  /** Was this leave requested with notice, or on short notice / an emergency?
   *  The approver's call, made at approval time — not the requester's, and
   *  not implied by the category. Unset until approved. */
  plannedType?: "planned" | "unplanned";
  status: LeaveStatus;
  requestedBy?: Types.ObjectId;
  decidedBy?: Types.ObjectId;
  decidedAt?: Date;
  decisionNote?: string;
  createdAt: Date;
  updatedAt: Date;
}

const LeaveRequestSchema = new Schema<ILeaveRequest>(
  {
    requiresHR: Boolean,
    hrBy: Schema.Types.ObjectId,
    hrAt: Date,
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: "Employee", required: true },
    type: { type: String },
    categoryId: { type: Schema.Types.ObjectId, ref: "LeaveCategory" },
    categoryName: String,
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    days: { type: Number, required: true, min: 0.5 },
    reason: String,
    documentId: { type: Schema.Types.ObjectId, ref: "Document" },
    plannedType: String,
    status: { type: String, default: "pending" },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedAt: Date,
    decisionNote: String,
  },
  { timestamps: true }
);
LeaveRequestSchema.index({ projectId: 1, status: 1 });
LeaveRequestSchema.index({ projectId: 1, employeeId: 1 });

/* --------------------------- LeaveCategory ------------------------------- */
export interface ILeaveCategory {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  key: string; // stable slug (e.g. "annual_vacation"), unique per project, immutable once created
  name: string;
  classification: string; // e.g. "Planned", "Statutory / Protected" — informational grouping label
  paidNote: string; // free text: "Yes" / "Benefit / CBA" / "Social Security benefit" / "No" / etc — real-world values aren't a clean boolean, keep as text
  durationNote: string; // free text description of the statutory days/duration
  hasAnnualQuota: boolean;
  annualQuotaDays?: number; // ONLY set when there's a real enforceable per-year DAY quota (e.g. Annual Vacation). Leave undefined for event-based or hour-based entitlements even if hasAnnualQuota is true — this field alone drives leave-balance deduction, see lib/leave-balance.ts.
  operationalNote?: string;
  active: boolean; // soft-disable only — never hard-delete, existing LeaveRequests may reference this category
  order: number;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const LeaveCategorySchema = new Schema<ILeaveCategory>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    key: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    classification: { type: String, required: true, trim: true },
    paidNote: { type: String, required: true, trim: true },
    durationNote: { type: String, required: true, trim: true },
    hasAnnualQuota: { type: Boolean, default: false },
    annualQuotaDays: Number,
    operationalNote: String,
    active: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
LeaveCategorySchema.index({ projectId: 1, key: 1 }, { unique: true });
LeaveCategorySchema.index({ projectId: 1, active: 1, order: 1 });

/* -------------------------- ComplianceControl --------------------------- */
/** Random "surprise" testing. Every `intervalDays` the system draws `percent`%
 *  of the people this control applies to, skipping anyone already drawn in the
 *  last `cooldownDays` so the same faces don't keep coming up. */
export interface SurpriseConfig {
  enabled: boolean;
  /** Cadence: 7 weekly, 14 fortnightly, 30 monthly, 91 quarterly. */
  intervalDays: number;
  /** When in the cadence a round fires: weekday 0-6 for weekly/fortnightly,
   *  day-of-month 1-28 otherwise. The daily sweep draws on that date. */
  anchorDay: number;
  percent: number;
  /** "Refresh": days until someone already drawn is eligible again. */
  cooldownDays: number;
  /** Someone with no approved record yet owes a first-time test and is kept
   *  out of the rotation until it is on file. */
  requireBaseline: boolean;
}

export interface IComplianceControl {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  key: string;
  name: string;
  description?: string;
  frequencyDays: number; // 30 monthly, 91 quarterly, ...
  /** One-and-done check (induction, licence verification): once an approved
   *  record exists it never falls due again and frequencyDays is ignored. */
  oneTime: boolean;
  /** Event-driven check (post-collision, reasonable-suspicion drug test):
   *  nothing is ever due and nobody is ever "missing" — a record is filed
   *  only when the event happens. frequencyDays is ignored. */
  adHoc?: boolean;
  /** Validity comes from the document itself — a licence, permit or
   *  certificate with a printed expiry — rather than from a fixed cadence.
   *  frequencyDays is ignored; each record carries its own expiresAt. */
  expiryBased?: boolean;
  /** "training" controls (induction, vehicle training, assessment) feed
   *  training readiness rather than compliance readiness on the dashboard. */
  category?: "compliance" | "training";
  /** Optional plain-language rule the AI checks every uploaded document
   *  against ("the points balance must be over 8.5"). Not met → the upload
   *  is still filed, but as a fail with the AI's comment, pending review. */
  aiRule?: string;
  dueSoonDays: number; // window before due date flagged "due soon"
  appliesToJobRoles: string[]; // empty = all employees
  requiresEvidence: boolean;
  active: boolean;
  surprise?: SurpriseConfig;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ComplianceControlSchema = new Schema<IComplianceControl>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    key: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    description: String,
    frequencyDays: { type: Number, required: true, min: 1 },
    oneTime: { type: Boolean, default: false },
    adHoc: { type: Boolean, default: false },
    expiryBased: { type: Boolean, default: false },
    category: { type: String, default: "compliance" },
    aiRule: String,
    dueSoonDays: { type: Number, default: 3 }, // client requirement: alert 3 days before due date
    appliesToJobRoles: { type: [String], default: [] },
    requiresEvidence: { type: Boolean, default: true },
    active: { type: Boolean, default: true },
    surprise: {
      enabled: { type: Boolean, default: false },
      intervalDays: { type: Number, default: 30 },
      anchorDay: { type: Number, default: 1 },
      percent: { type: Number, default: 10 },
      cooldownDays: { type: Number, default: 90 },
      requireBaseline: { type: Boolean, default: true },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
ComplianceControlSchema.index({ projectId: 1, key: 1 }, { unique: true });

/* --------------------------- ComplianceRecord --------------------------- */
export interface IComplianceRecord {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  controlId: Types.ObjectId;
  employeeId: Types.ObjectId;
  completedAt: string; // YYYY-MM-DD
  /** For expiry-based controls: when the document was issued and when it
   *  stops being valid. completedAt mirrors issuedAt so history sorts by it. */
  issuedAt?: string;
  expiresAt?: string;
  result: "pass" | "fail" | "pending"; // lab/check outcome
  note?: string;
  documentId?: Types.ObjectId;
  recordedBy?: Types.ObjectId;
  /** Senior-approval chain, independent of `result` (the check's own outcome).
   *  HR-recorded entries land "pending" until a Program Head/Admin reviews
   *  them; only approved records count toward the official compliance matrix
   *  (see lib/compliance.ts). */
  approvalStatus: ApprovalStatus;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  rejectionNote?: string;
  /** How the record entered the system. "ocr" = AI read the uploaded evidence
   *  and filled the fields itself; the matrix/approvals UI labels those so a
   *  human knows a model, not a person, produced the date and result. */
  source?: "manual" | "csv" | "ocr";
  /** Set by the AI uploader when something didn't line up (name on the
   *  document ≠ employee, unreadable date, wrong document type…). A record
   *  with an anomaly is always forced to approvalStatus "pending" so a senior
   *  reviewer has to look before it counts toward compliance. */
  anomaly?: string;
  ocrSummary?: string;
  /** Verdict of the control's custom AI rule on this document, if it has one. */
  aiRuleResult?: "pass" | "fail" | "unknown";
  aiRuleComment?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ComplianceRecordSchema = new Schema<IComplianceRecord>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    controlId: { type: Schema.Types.ObjectId, ref: "ComplianceControl", required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: "Employee", required: true },
    completedAt: { type: String, required: true },
    issuedAt: String,
    expiresAt: String,
    result: { type: String, enum: ["pass", "fail", "pending"], default: "pass" },
    note: String,
    documentId: { type: Schema.Types.ObjectId, ref: "Document" },
    recordedBy: { type: Schema.Types.ObjectId, ref: "User" },
    approvalStatus: { type: String, default: "pending" },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    approvedAt: Date,
    rejectionNote: String,
    source: { type: String, default: "manual" },
    anomaly: String,
    ocrSummary: String,
    aiRuleResult: String,
    aiRuleComment: String,
  },
  { timestamps: true }
);
ComplianceRecordSchema.index({ projectId: 1, controlId: 1, employeeId: 1, completedAt: -1 });

/* ---------------------------- SurpriseDraw ------------------------------ */
/** One round of random testing: who the system picked, when, and by when
 *  they have to produce a result. Whether an individual has complied is NOT
 *  stored here — it is derived from ComplianceRecords dated on or after the
 *  draw, so the two can never drift apart. */
export interface ISurpriseDraw {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  controlId: Types.ObjectId;
  drawnAt: Date;
  drawnOn: string; // YYYY-MM-DD — also the once-a-day idempotency key
  dueBy: string; // YYYY-MM-DD
  employeeIds: Types.ObjectId[];
  poolSize: number; // how many people the control covered at draw time
  /** Unset when the daily cron drew it; set when a manager forced one. */
  drawnBy?: Types.ObjectId;
  /** How many of the pool were outside the cooldown when this round ran. An
   *  empty round with eligibleCount 0 is legitimate: the constraint is hard. */
  eligibleCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const SurpriseDrawSchema = new Schema<ISurpriseDraw>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    controlId: { type: Schema.Types.ObjectId, ref: "ComplianceControl", required: true },
    drawnAt: { type: Date, default: Date.now },
    drawnOn: { type: String, required: true },
    dueBy: { type: String, required: true },
    employeeIds: [{ type: Schema.Types.ObjectId, ref: "Employee" }],
    poolSize: { type: Number, default: 0 },
    drawnBy: { type: Schema.Types.ObjectId, ref: "User" },
    eligibleCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);
SurpriseDrawSchema.index({ projectId: 1, controlId: 1, drawnAt: -1 });
// One draw per control per day, so a cron retry or a double-click can't stack
// two rounds on the same people.
SurpriseDrawSchema.index({ controlId: 1, drawnOn: 1 }, { unique: true });

/* ------------------------- ComplianceAuditBatch -------------------------- */
/** One weekly internal-control round: a random `percent`% of the compliance
 *  records currently on file (across every control and employee) are picked
 *  for a manager to re-open and confirm the document is genuine. Distinct
 *  from SurpriseDraw — this samples EXISTING records, not untested people. */
/** Which protocol the sampled row came from. Rows drawn before the audit
 *  covered anything but compliance have no `kind` — they are compliance. */
export type AuditItemKind = "compliance" | "attendance" | "leave";

export interface IComplianceAuditItem {
  kind: AuditItemKind;
  /** _id of the sampled row in ITS OWN collection — a ComplianceRecord, an
   *  Attendance or a LeaveRequest depending on `kind`. */
  recordId: Types.ObjectId;
  /** Compliance rows only. */
  controlId?: Types.ObjectId;
  employeeId: Types.ObjectId;
  status: "pending" | "validated" | "flagged";
  /** Evidence uploaded by the reviewer during the check itself — separate
   *  from whatever document the underlying row already had. */
  documentId?: Types.ObjectId;
  validatedBy?: Types.ObjectId;
  validatedAt?: Date;
  note?: string;
}

export interface IComplianceAuditBatch {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  drawnAt: Date;
  drawnOn: string; // YYYY-MM-DD — also the once-a-day idempotency key
  dueBy: string; // YYYY-MM-DD, one week out
  poolSize: number; // how many records were eligible at draw time
  items: IComplianceAuditItem[];
  drawnBy?: Types.ObjectId; // unset when the weekly cron drew it
  createdAt: Date;
  updatedAt: Date;
}

const ComplianceAuditItemSchema = new Schema<IComplianceAuditItem>(
  {
    kind: { type: String, default: "compliance" },
    recordId: { type: Schema.Types.ObjectId, required: true },
    controlId: { type: Schema.Types.ObjectId, ref: "ComplianceControl" },
    employeeId: { type: Schema.Types.ObjectId, ref: "Employee", required: true },
    status: { type: String, default: "pending" },
    documentId: { type: Schema.Types.ObjectId, ref: "Document" },
    validatedBy: { type: Schema.Types.ObjectId, ref: "User" },
    validatedAt: Date,
    note: String,
  },
  { _id: false }
);

const ComplianceAuditBatchSchema = new Schema<IComplianceAuditBatch>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    drawnAt: { type: Date, default: Date.now },
    drawnOn: { type: String, required: true },
    dueBy: { type: String, required: true },
    poolSize: { type: Number, default: 0 },
    items: { type: [ComplianceAuditItemSchema], default: [] },
    drawnBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
ComplianceAuditBatchSchema.index({ projectId: 1, drawnAt: -1 });
ComplianceAuditBatchSchema.index({ projectId: 1, drawnOn: 1 }, { unique: true });

/* ------------------------------- OcrJob --------------------------------- */
/** One uploaded evidence file in the AI bulk uploader. Files are stored at
 *  upload time and read one job at a time by /ocr-jobs/[id]/process (the
 *  browser drives the queue so a batch survives navigation and serverless
 *  time limits). The Document + ComplianceRecord are only created once the
 *  AI has matched a team member — unmatched/errored jobs never clutter the
 *  Documents page. */
export type OcrJobStatus = "queued" | "processing" | "done" | "needs_review" | "error" | "dismissed";
export interface IOcrJob {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  controlId: Types.ObjectId;
  batchId: string;
  filename: string;
  mime: string;
  size: number;
  gridId: Types.ObjectId;
  documentId?: Types.ObjectId;
  status: OcrJobStatus;
  /** Set when a person uploaded this file for one specific team member from
   *  the matrix — no name matching runs; their choice is the review. */
  pinnedEmployeeId?: Types.ObjectId;
  employeeId?: Types.ObjectId;
  employeeName?: string;
  matchScore?: number;
  candidates: { employeeId: Types.ObjectId; name: string; score: number }[];
  recordId?: Types.ObjectId;
  approvalStatus?: string;
  completedAt?: string;
  expiresAt?: string;
  result?: string;
  extraction?: Record<string, unknown>;
  anomalies: string[];
  error?: string;
  aiModel?: string;
  uploadedBy: Types.ObjectId;
  processedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const OcrCandidateSchema = new Schema(
  { employeeId: { type: Schema.Types.ObjectId, ref: "Employee" }, name: String, score: Number },
  { _id: false }
);

const OcrJobSchema = new Schema<IOcrJob>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    controlId: { type: Schema.Types.ObjectId, ref: "ComplianceControl", required: true },
    batchId: { type: String, required: true },
    filename: { type: String, required: true },
    mime: { type: String, required: true },
    size: { type: Number, required: true },
    gridId: { type: Schema.Types.ObjectId, required: true },
    documentId: { type: Schema.Types.ObjectId, ref: "Document" },
    status: { type: String, default: "queued" },
    pinnedEmployeeId: { type: Schema.Types.ObjectId, ref: "Employee" },
    employeeId: { type: Schema.Types.ObjectId, ref: "Employee" },
    employeeName: String,
    matchScore: Number,
    candidates: { type: [OcrCandidateSchema], default: [] },
    recordId: { type: Schema.Types.ObjectId, ref: "ComplianceRecord" },
    approvalStatus: String,
    completedAt: String,
    expiresAt: String,
    result: String,
    extraction: Schema.Types.Mixed,
    anomalies: { type: [String], default: [] },
    error: String,
    aiModel: String,
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    processedAt: Date,
  },
  { timestamps: true }
);
OcrJobSchema.index({ projectId: 1, createdAt: -1 });
OcrJobSchema.index({ projectId: 1, status: 1 });

/* ------------------------------ Document -------------------------------- */
export interface IDocument {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  /** Absent for company-wide documents (e.g. a full driver register) that
   *  aren't evidence for one specific employee. */
  employeeId?: Types.ObjectId;
  controlId?: Types.ObjectId;
  title: string;
  filename: string;
  mime: string;
  size: number;
  gridId: Types.ObjectId;
  status: DocumentStatus;
  uploadedBy: Types.ObjectId;
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  note?: string;
  /** Set when the file is evidence for a leave request or a compliance
   *  record: it is verified/rejected with that decision and must not be
   *  listed or counted as a document awaiting its own verification. */
  attachedTo?: "leave" | "record" | "saved"; // "saved" = filed on the Saved Docs / Emails / MOM page, not compliance evidence
  /** Client-portal sharing. A senior manager (manage:documents) flags a
   *  document visible to CLIENT-role logins; shareAccessHash is an optional
   *  extra password gate (bcrypt), independent of the client's own login. */
  sharedWithClient: boolean;
  shareAccessHash?: string;
  /** Which client logins see it. Absent/empty = every client login of the
   *  project (all files shared before per-client picking) — see lib/client-share.ts. */
  sharedWithUserIds?: Types.ObjectId[];
  /** Admin "Delete": the document disappears from every list, count and the
   *  client view, but the record and its GridFS file are kept for the audit
   *  trail — documents are never destroyed. */
  deletedAt?: Date;
  deletedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const DocumentSchema = new Schema<IDocument>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: "Employee" },
    controlId: { type: Schema.Types.ObjectId, ref: "ComplianceControl" },
    title: { type: String, required: true, trim: true },
    filename: { type: String, required: true },
    mime: { type: String, required: true },
    size: { type: Number, required: true },
    gridId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, default: "pending" },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    verifiedBy: { type: Schema.Types.ObjectId, ref: "User" },
    verifiedAt: Date,
    note: String,
    attachedTo: String,
    sharedWithClient: { type: Boolean, default: false },
    shareAccessHash: String,
    // default undefined, not []: absent means "all clients" for older files.
    sharedWithUserIds: { type: [Schema.Types.ObjectId], ref: "User", default: undefined },
    deletedAt: Date,
    deletedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
// Every find/count skips deleted documents unless the query asks about
// deletedAt itself — one guard here instead of one in each of ~20 routes.
// (Aggregations don't run query middleware: add the same $match by hand.)
DocumentSchema.pre(["find", "findOne", "countDocuments"], function () {
  if (!("deletedAt" in this.getFilter())) this.where({ deletedAt: { $exists: false } });
});
/** Documents that need a standalone verification decision. */
export const PENDING_DOC_QUERY = { status: "pending", attachedTo: { $exists: false } } as const;
DocumentSchema.index({ projectId: 1, sharedWithClient: 1 });
DocumentSchema.index({ projectId: 1, status: 1 });
DocumentSchema.index({ projectId: 1, employeeId: 1 });

/* ------------------------------ AuditLog -------------------------------- */
export interface IAuditLog {
  _id: Types.ObjectId;
  projectId?: Types.ObjectId;
  actorId?: Types.ObjectId;
  actorName: string;
  actorRole?: string;
  action: string; // e.g. employee.create, leave.approve
  entity: string; // employee | attendance | leave | control | record | document | user | project | member | auth
  entityId?: string;
  summary: string;
  meta?: Record<string, unknown>;
  ip?: string;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project" },
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    actorName: { type: String, required: true },
    actorRole: String,
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: String,
    summary: { type: String, required: true },
    meta: Schema.Types.Mixed,
    ip: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
AuditLogSchema.index({ projectId: 1, createdAt: -1 });
AuditLogSchema.index({ createdAt: -1 });

/* ------------------------------- Ticket --------------------------------- */
/** Helpdesk ticket doubling as the chat thread — messages are embedded so a
 *  conversation is one atomic document read/push.
 *  ponytail: unbounded embedded array; split messages into their own
 *  collection if threads ever exceed a few hundred messages. */
export interface ITicketMessage {
  authorId: Types.ObjectId;
  authorName: string;
  staff: boolean; // true = ops/management side, false = the driver
  body: string;
  at: Date;
}

export interface ITicket {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  employeeId?: Types.ObjectId; // the driver's roster record, when linked
  createdBy: Types.ObjectId;
  createdByName: string;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  messages: ITicketMessage[];
  lastMessageAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const TicketMessageSchema = new Schema<ITicketMessage>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    authorName: { type: String, required: true },
    staff: { type: Boolean, required: true },
    body: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false }
);

const TicketSchema = new Schema<ITicket>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: "Employee" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    createdByName: { type: String, required: true },
    subject: { type: String, required: true, trim: true },
    category: { type: String, default: "general" },
    status: { type: String, default: "open" },
    messages: { type: [TicketMessageSchema], default: [] },
    lastMessageAt: { type: Date, required: true },
  },
  { timestamps: true }
);
TicketSchema.index({ projectId: 1, status: 1, lastMessageAt: -1 });
TicketSchema.index({ createdBy: 1, lastMessageAt: -1 });

/* ------------------------------ KbArticle ------------------------------- */
export interface IKbArticle {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  title: string;
  category?: string;
  body: string; // plain text, rendered pre-wrap
  published: boolean; // drafts are staff-only
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const KbArticleSchema = new Schema<IKbArticle>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    title: { type: String, required: true, trim: true },
    category: { type: String, trim: true },
    body: { type: String, required: true },
    published: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
KbArticleSchema.index({ projectId: 1, published: 1 });

/* ----------------------------- Notification ----------------------------- */
export interface INotification {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  projectId?: Types.ObjectId;
  text: string;
  href: string;
  readAt?: Date;
  createdAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    projectId: { type: Schema.Types.ObjectId, ref: "Project" },
    text: { type: String, required: true },
    href: { type: String, required: true },
    readAt: Date,
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
NotificationSchema.index({ userId: 1, createdAt: -1 });
NotificationSchema.index({ userId: 1, readAt: 1 });

/* ---------------------------- RolePermission ---------------------------- */
/** Admin-edited override of one role's permission set. Roles without a doc
 *  fall back to the code defaults in constants.ROLE_PERMISSIONS — deleting
 *  the doc is "reset to default". */
export interface IRolePermission {
  _id: Types.ObjectId;
  role: ProjectRole;
  permissions: Permission[];
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const RolePermissionSchema = new Schema<IRolePermission>(
  {
    role: { type: String, required: true, unique: true },
    permissions: { type: [String], default: [] },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

/* -------------------------------- Fleet ---------------------------------- */
/** Where a vehicle actually is, operationally. Only "operational" counts as
 *  deployable; everything else is a hole in the day's coverage. */
export const VEHICLE_STATUSES = ["operational", "maintenance", "inspection", "broken_down", "retired"] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

export interface IVehicle {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  /** Short operational name — "Car-1". Unique within the project. */
  code: string;
  plate?: string;
  model?: string;
  status: VehicleStatus;
  /** Hard deployment blocker from Safety — independent of status, so a car
   *  that is mechanically fine but under investigation still cannot go out. */
  safetyHold: boolean;
  safetyHoldReason?: string;
  /** Which shift this vehicle serves, matching the project's shift templates. */
  shift?: string;
  /** The driver it is currently assigned to, if any. */
  assignedTo?: Types.ObjectId;
  /** What is wrong, when the status is not operational. */
  issue?: string;
  issueSince?: Date;
  lastServiceOn?: string; // YYYY-MM-DD
  nextServiceOn?: string; // YYYY-MM-DD — amber on the dashboard inside 14 days
  notes?: string;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const VehicleSchema = new Schema<IVehicle>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    code: { type: String, required: true, trim: true },
    plate: { type: String, trim: true, uppercase: true },
    model: { type: String, trim: true },
    status: { type: String, default: "operational" },
    safetyHold: { type: Boolean, default: false },
    safetyHoldReason: String,
    shift: { type: String, trim: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: "Employee" },
    issue: String,
    issueSince: Date,
    lastServiceOn: String,
    nextServiceOn: String,
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
VehicleSchema.index({ projectId: 1, code: 1 }, { unique: true });
VehicleSchema.index({ projectId: 1, status: 1 });

/* ----------------------------- Team shifts ------------------------------- */
export const TEAM_SHIFT_STATUSES = ["planned", "started", "completed", "cancelled"] as const;
export type TeamShiftStatus = (typeof TEAM_SHIFT_STATUSES)[number];
/** Controlled reason codes for capacity that did not get delivered. Free text
 *  is not allowed here: the lost-hours panel groups by these. */
export const LOST_REASONS = ["employee_absence", "vehicle_maintenance", "client_issue", "training", "other"] as const;
export type LostReason = (typeof LOST_REASONS)[number];

/** One deployable unit on one date: a crew plus a vehicle on a shift. This
 *  is the denominator for readiness and delivery — nothing is "ready" or
 *  "delivered" except a planned team-shift. */
export interface ITeamShift {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  date: string; // YYYY-MM-DD
  shift: string; // matches a project shift template
  code: string; // "T-08:00-17:00-01"
  vehicleId?: Types.ObjectId;
  crew: { employeeId: Types.ObjectId; role: string }[];
  planned: boolean;
  plannedHours: number;
  completionStatus: TeamShiftStatus;
  /** Hours actually delivered; defaults to plannedHours on completion. */
  deliveredHours?: number;
  /** Mandatory when the shift is cancelled or short — see LOST_REASONS. */
  lostReason?: LostReason;
  notes?: string;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const TeamShiftSchema = new Schema<ITeamShift>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    date: { type: String, required: true },
    shift: { type: String, required: true },
    code: { type: String, required: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: "Vehicle" },
    crew: {
      type: [new Schema({ employeeId: { type: Schema.Types.ObjectId, ref: "Employee", required: true }, role: String }, { _id: false })],
      default: [],
    },
    planned: { type: Boolean, default: true },
    plannedHours: { type: Number, default: 8 },
    completionStatus: { type: String, default: "planned" },
    deliveredHours: Number,
    lostReason: String,
    notes: String,
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
TeamShiftSchema.index({ projectId: 1, date: 1, shift: 1 });
TeamShiftSchema.index({ projectId: 1, date: 1, code: 1 }, { unique: true });

/* ------------------------------ Incidents -------------------------------- */
export const INCIDENT_TYPES = ["accident", "near_miss", "injury", "vehicle_damage", "property_damage", "other"] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];
export const INCIDENT_SEVERITIES = ["low", "medium", "high", "critical"] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export const INCIDENT_STATUSES = ["open", "investigating", "closed"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

/** A safety event. Drives the dashboard's incident count, days-since-last
 *  and overdue-actions figures; a vehicle it involves can be flagged from it. */
export interface IIncident {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  occurredOn: string; // YYYY-MM-DD
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  title: string;
  description?: string;
  vehicleId?: Types.ObjectId;
  employeeId?: Types.ObjectId;
  /** Corrective action and when it must be done by. Overdue = past actionDue
   *  while still open/investigating. */
  action?: string;
  actionDue?: string; // YYYY-MM-DD
  /** Who owns the corrective action — a team (Fleet, Ops, Safety) or a person. */
  actionOwner?: string;
  closedAt?: Date;
  reportedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const IncidentSchema = new Schema<IIncident>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    occurredOn: { type: String, required: true },
    type: { type: String, default: "other" },
    severity: { type: String, default: "low" },
    status: { type: String, default: "open" },
    title: { type: String, required: true, trim: true },
    description: String,
    vehicleId: { type: Schema.Types.ObjectId, ref: "Vehicle" },
    employeeId: { type: Schema.Types.ObjectId, ref: "Employee" },
    action: String,
    actionDue: String,
    actionOwner: String,
    closedAt: Date,
    reportedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
IncidentSchema.index({ projectId: 1, occurredOn: -1 });
IncidentSchema.index({ projectId: 1, status: 1 });

/* ---------------------------- Mail settings ------------------------------ */
/** One SMTP account for the whole workspace — JSAN sends as itself, whichever
 *  project a report belongs to. Single document, id "default".
 *
 *  The password is stored encrypted (see lib/crypto.ts) and NEVER returned by
 *  any API; the UI shows only whether one is set. */
export interface IMailSettings {
  _id: string;
  host: string;
  port: number;
  secure: boolean;
  username?: string;
  /** AES-256-GCM ciphertext. Absent = no auth (open relay / IP allowlist). */
  passwordEnc?: string;
  fromName: string;
  fromEmail: string;
  replyTo?: string;
  enabled: boolean;
  lastTestAt?: Date;
  lastTestOk?: boolean;
  lastTestError?: string;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const MailSettingsSchema = new Schema<IMailSettings>(
  {
    _id: { type: String, default: "default" },
    host: { type: String, required: true, trim: true },
    port: { type: Number, default: 587 },
    secure: { type: Boolean, default: false },
    username: { type: String, trim: true },
    passwordEnc: String,
    fromName: { type: String, default: "JSAN OpsDesk", trim: true },
    fromEmail: { type: String, required: true, trim: true, lowercase: true },
    replyTo: { type: String, trim: true, lowercase: true },
    enabled: { type: Boolean, default: false },
    lastTestAt: Date,
    lastTestOk: Boolean,
    lastTestError: String,
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, _id: false }
);

/* --------------------------- Report schedules ---------------------------- */
export type ReportCadence = "daily" | "weekly" | "monthly";

/** A standing instruction to email the analytics report. Recipients are free
 *  email addresses, so a client or auditor can be on the list without ever
 *  having a login. */
export interface IReportSchedule {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  name: string;
  cadence: ReportCadence;
  /** 0-6, Monday=0 — weekly only. */
  weekday: number;
  /** 1-28 — monthly only (28 so February never skips). */
  dayOfMonth: number;
  /** "07:00" in the project's timezone. The cron sweeps hourly and fires any
   *  schedule whose hour has arrived and hasn't run today. */
  sendAt: string;
  /** How much history each report covers. */
  rangeDays: number;
  recipients: string[];
  /** Attach the branded PDF as well as the inline HTML summary. */
  attachPdf: boolean;
  /** Only send when something actually needs attention — turns a routine
   *  report into an alert. */
  onlyIfIssues: boolean;
  /** With onlyIfIssues, the minimum count of overdue+missing compliance
   *  checks that counts as "needs attention". */
  issueThreshold: number;
  active: boolean;
  lastRunOn?: string; // YYYY-MM-DD — the once-a-day idempotency key
  lastRunAt?: Date;
  lastRunOk?: boolean;
  lastRunNote?: string;
  /** Claim stamp: set while one sweep is sending, so a second sweep running
   *  at the same moment (cron + in-app tick) can't send the report twice. */
  sendingAt?: Date;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ReportScheduleSchema = new Schema<IReportSchedule>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    name: { type: String, required: true, trim: true },
    cadence: { type: String, default: "weekly" },
    weekday: { type: Number, default: 0 },
    dayOfMonth: { type: Number, default: 1 },
    sendAt: { type: String, default: "07:00" },
    rangeDays: { type: Number, default: 30 },
    recipients: { type: [String], default: [] },
    attachPdf: { type: Boolean, default: false },
    onlyIfIssues: { type: Boolean, default: false },
    issueThreshold: { type: Number, default: 1 },
    active: { type: Boolean, default: true },
    lastRunOn: String,
    lastRunAt: Date,
    lastRunOk: Boolean,
    lastRunNote: String,
    sendingAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
ReportScheduleSchema.index({ projectId: 1, active: 1 });

/* ------------------------------- exports -------------------------------- */
/* ------------------------------ AlertState ------------------------------ */
export const ALERT_STATUSES = ["open", "planned", "in_progress", "done"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
/** Where the team is with one dashboard alert. The alert is an audit entry;
 *  nothing here is written until somebody moves it off "open". */
export interface IAlertState {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  alertId: Types.ObjectId;
  status: AlertStatus;
  note?: string;
  updatedBy?: Types.ObjectId;
  updatedAt: Date;
}
const AlertStateSchema = new Schema<IAlertState>({
  projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
  alertId: { type: Schema.Types.ObjectId, ref: "AuditLog", required: true },
  status: { type: String, default: "open" },
  note: String,
  updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  updatedAt: { type: Date, default: Date.now },
});
AlertStateSchema.index({ projectId: 1, alertId: 1 }, { unique: true });
/* ------------------------------ Roster day ------------------------------ */
/** One person's roster entry for one date: the shift roster plan (imported
 *  from the fleet roster workbook, auto-generated, or edited by hand). When a
 *  date has an entry it wins over Employee.weeklyPattern for that day. */
export const ROSTER_KINDS = ["work", "off", "holiday", "vacation", "sick"] as const;
export type RosterKind = (typeof ROSTER_KINDS)[number];

export interface IRosterDay {
  _id: Types.ObjectId;
  projectId: Types.ObjectId;
  employeeId: Types.ObjectId;
  date: string; // YYYY-MM-DD
  kind: RosterKind;
  /** Shift timing ("08:00-17:00") when kind is "work". */
  shift?: string;
  /** Worked as overtime (the workbook's "OT" suffix). */
  ot?: boolean;
  source: "import" | "auto" | "manual";
  /** One import / generation / change request, so a run can be traced. */
  batchId?: string;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const RosterDaySchema = new Schema<IRosterDay>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: "Employee", required: true },
    date: { type: String, required: true },
    kind: { type: String, enum: ROSTER_KINDS, required: true },
    shift: String,
    ot: Boolean,
    source: { type: String, default: "manual" },
    batchId: String,
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
RosterDaySchema.index({ projectId: 1, employeeId: 1, date: 1 }, { unique: true });
RosterDaySchema.index({ projectId: 1, date: 1 });

export const AlertState = (models.AlertState as mongoose.Model<IAlertState>) ?? model<IAlertState>("AlertState", AlertStateSchema);

export const User = (models.User as mongoose.Model<IUser>) ?? model<IUser>("User", UserSchema);
export const Project = (models.Project as mongoose.Model<IProject>) ?? model<IProject>("Project", ProjectSchema);
export const Membership = (models.Membership as mongoose.Model<IMembership>) ?? model<IMembership>("Membership", MembershipSchema);
export const Employee = (models.Employee as mongoose.Model<IEmployee>) ?? model<IEmployee>("Employee", EmployeeSchema);
export const Attendance = (models.Attendance as mongoose.Model<IAttendance>) ?? model<IAttendance>("Attendance", AttendanceSchema);
export const LeaveRequest = (models.LeaveRequest as mongoose.Model<ILeaveRequest>) ?? model<ILeaveRequest>("LeaveRequest", LeaveRequestSchema);
export const LeaveCategory = (models.LeaveCategory as mongoose.Model<ILeaveCategory>) ?? model<ILeaveCategory>("LeaveCategory", LeaveCategorySchema);
export const ComplianceControl = (models.ComplianceControl as mongoose.Model<IComplianceControl>) ?? model<IComplianceControl>("ComplianceControl", ComplianceControlSchema);
export const ComplianceRecord = (models.ComplianceRecord as mongoose.Model<IComplianceRecord>) ?? model<IComplianceRecord>("ComplianceRecord", ComplianceRecordSchema);
export const SurpriseDraw = (models.SurpriseDraw as mongoose.Model<ISurpriseDraw>) ?? model<ISurpriseDraw>("SurpriseDraw", SurpriseDrawSchema);
export const ComplianceAuditBatch = (models.ComplianceAuditBatch as mongoose.Model<IComplianceAuditBatch>) ?? model<IComplianceAuditBatch>("ComplianceAuditBatch", ComplianceAuditBatchSchema);
export const OcrJob = (models.OcrJob as mongoose.Model<IOcrJob>) ?? model<IOcrJob>("OcrJob", OcrJobSchema);
export const DocumentModel = (models.Document as mongoose.Model<IDocument>) ?? model<IDocument>("Document", DocumentSchema);
export const AuditLog = (models.AuditLog as mongoose.Model<IAuditLog>) ?? model<IAuditLog>("AuditLog", AuditLogSchema);
export const Ticket = (models.Ticket as mongoose.Model<ITicket>) ?? model<ITicket>("Ticket", TicketSchema);
export const KbArticle = (models.KbArticle as mongoose.Model<IKbArticle>) ?? model<IKbArticle>("KbArticle", KbArticleSchema);
export const Notification = (models.Notification as mongoose.Model<INotification>) ?? model<INotification>("Notification", NotificationSchema);
export const RolePermission = (models.RolePermission as mongoose.Model<IRolePermission>) ?? model<IRolePermission>("RolePermission", RolePermissionSchema);
export const TeamShift = (models.TeamShift as mongoose.Model<ITeamShift>) ?? model<ITeamShift>("TeamShift", TeamShiftSchema);
export const Incident = (models.Incident as mongoose.Model<IIncident>) ?? model<IIncident>("Incident", IncidentSchema);
export const Vehicle = (models.Vehicle as mongoose.Model<IVehicle>) ?? model<IVehicle>("Vehicle", VehicleSchema);
export const MailSettings = (models.MailSettings as mongoose.Model<IMailSettings>) ?? model<IMailSettings>("MailSettings", MailSettingsSchema);
export const ReportSchedule = (models.ReportSchedule as mongoose.Model<IReportSchedule>) ?? model<IReportSchedule>("ReportSchedule", ReportScheduleSchema);
export const RosterDay = (models.RosterDay as mongoose.Model<IRosterDay>) ?? model<IRosterDay>("RosterDay", RosterDaySchema);
