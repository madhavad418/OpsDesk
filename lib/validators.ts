import { z } from "zod";
import {
  ATTENDANCE_STATUSES, EMPLOYEE_STATUSES, PROJECT_ROLES,
  TICKET_STATUSES, TICKET_CATEGORIES, PERMISSIONS,
} from "./constants";
import { checkPwnedPassword } from "./pwned-password";

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");

/** Every schema that sets/resets a password chains through this — rejects
 *  anything found in a known breach corpus via HaveIBeenPwned. Skips the
 *  network call for lengths the surrounding .min()/.max() will already
 *  reject, so that message wins instead of a wasted API round trip. */
function notPwned(base: z.ZodString) {
  return base.refine(
    async (pw) => {
      if (pw.length < 8 || pw.length > 100) return true;
      const { pwned } = await checkPwnedPassword(pw);
      return !pwned;
    },
    { message: "This password has appeared in a known data breach — please choose a different one." }
  );
}

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  recaptchaToken: z.string().min(1),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: notPwned(z.string().min(8, "Password must be at least 8 characters").max(100)),
});

export const createUserSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().email(),
  password: notPwned(z.string().min(8).max(100)),
  globalRole: z.enum(["ADMIN", "USER"]).default("USER"),
  mustChangePassword: z.boolean().default(true),
  memberships: z
    .array(z.object({ projectId: objectId, role: z.enum(PROJECT_ROLES) }))
    .default([]),
});

export const updateUserSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  email: z.string().email().optional(),
  /** When given, the user's full set of project roles (projects left out are removed). */
  memberships: z.array(z.object({ projectId: objectId, role: z.enum(PROJECT_ROLES) })).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  globalRole: z.enum(["ADMIN", "USER"]).optional(),
  newPassword: notPwned(z.string().min(8).max(100)).optional(),
  mustChangePassword: z.boolean().optional(),
});

export const createProjectSchema = z.object({
  name: z.string().min(2).max(80),
  slug: z
    .string()
    .min(2)
    .max(50)
    .regex(/^[a-z0-9-]+$/, "Lowercase letters, numbers and dashes only"),
  client: z.string().max(80).default(""),
  country: z.string().max(60).default(""),
  city: z.string().max(60).optional(),
  timezone: z.string().max(50).default("Europe/Madrid"),
  description: z.string().max(500).optional(),
  shiftTemplates: z.array(z.string().max(40)).default([]),
  carCount: z.number().int().min(0).max(1000).optional(),
});

export const updateProjectSchema = createProjectSchema
  .partial()
  .extend({
    status: z.enum(["active", "archived"]).optional(),
    // Shift templates were renamed in the editor (same slot, new time range)
    // — cascade the rename into every roster row currently on the old string.
    shiftRenames: z.array(z.object({
      from: z.string().min(1).max(40), to: z.string().min(1).max(40),
    })).max(20).optional(),
  });

export const employeeSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email().optional().or(z.literal("")),
  ldap: z.string().max(60).optional(),
  jobRole: z.string().min(2).max(60),
  // car is no longer settable from the UI — kept out of the schema so a stale
  // client can't write one. Existing values stay untouched in the database.
  cohort: z.string().max(30).optional(),
  shiftTiming: z.string().max(40).optional(),
  status: z.enum(EMPLOYEE_STATUSES).default("active"),
  phone: z.string().max(30).optional(),
  startDate: dateOnly.optional(),
  googleOnboardingDate: dateOnly.optional(),
  firstTravelDate: dateOnly.optional(),
  trainingStartDate: dateOnly.optional(),
  trainingCompletionDate: dateOnly.optional(),
  trainingResult: z.enum(["completed", "failed"]).optional(),
  trainingComment: z.string().max(500).optional(),
  notes: z.string().max(1000).optional(),
  weeklyPattern: z.array(z.string().max(40)).length(7).optional(),
  // null = no umbrella (unlimited/not enforced); absent on a PATCH = leave
  // unchanged. Nullable so the field can be explicitly cleared — a plain
  // `undefined` would vanish from the JSON body and be indistinguishable
  // from "not sent".
  leaveUmbrella: z.number().int().min(0).max(365).nullable().optional(),
  // null lifts the block; absent leaves it untouched.
  deploymentBlock: z.object({
    reason: z.string().min(2).max(300),
    since: dateOnly,
    until: dateOnly.optional(),
  }).nullable().optional(),
});

// Zod 4 still applies .default() under .partial(), which would reset status
// to "active" on any PATCH that omits it — so status is re-declared default-free.
export const updateEmployeeSchema = employeeSchema.partial().extend({
  status: z.enum(EMPLOYEE_STATUSES).optional(),
  // null clears the value; absent leaves it unchanged.
  googleOnboardingDate: dateOnly.nullable().optional(),
  firstTravelDate: dateOnly.nullable().optional(),
  trainingStartDate: dateOnly.nullable().optional(),
  trainingCompletionDate: dateOnly.nullable().optional(),
  trainingResult: z.enum(["completed", "failed"]).nullable().optional(),
  trainingComment: z.string().trim().max(500).nullable().optional(),
});

/** Bulk shift assignment from the roster. An empty string clears the shift —
 *  distinct from omitting the field, which isn't allowed here. */
export const bulkShiftSchema = z.object({
  employeeIds: z.array(objectId).min(1).max(1000),
  shiftTiming: z.string().max(40),
});

export const resetEmployeePasswordSchema = z.object({
  newPassword: notPwned(z.string().min(8).max(100)),
  mustChangePassword: z.boolean().default(true),
});

export const employeeImportSchema = z.object({
  rows: z.array(z.object({
    name: z.string().max(100).optional(),
    email: z.string().max(200).optional(),
    ldap: z.string().max(60).optional(),
    jobRole: z.string().max(60).optional(),
    cohort: z.string().max(30).optional(),
    shiftTiming: z.string().max(40).optional(),
    status: z.string().max(20).optional(),
    phone: z.string().max(30).optional(),
    startDate: dateOnly.optional(),
    notes: z.string().max(1000).optional(),
  })).min(1).max(2000),
});

export const recordImportSchema = z.object({
  rows: z.array(z.object({
    employee: z.string().max(200).optional(),
    controlKey: z.string().max(40).optional(),
    completedAt: z.string().max(20).optional(),
    expiresAt: z.string().max(20).optional(),
    result: z.string().max(10).optional(),
    note: z.string().max(500).optional(),
  })).min(1).max(2000),
});

export const markAttendanceSchema = z.object({
  date: dateOnly,
  entries: z
    .array(
      z.object({
        employeeId: objectId,
        status: z.enum(ATTENDANCE_STATUSES),
        shift: z.string().max(40).optional(),
        checkIn: z.string().max(10).optional(),
        checkOut: z.string().max(10).optional(),
        breakMinutes: z.number().int().min(0).max(720).optional(),
        trainingMinutes: z.number().int().min(0).max(720).optional(),
        otherMinutes: z.number().int().min(0).max(720).optional(),
        fullDayTraining: z.boolean().optional(),
        alertMeter: z.enum(["pass", "fail"]).optional(),
        breathalyzerValue: z.number().min(0).max(5).optional(),
        // Typed by the manager, in hours; training is recorded separately.
        productiveHours: z.number().min(0).max(24).optional(),
        notes: z.string().max(300).optional(),
      })
    )
    .min(1)
    .max(500),
});

export const attendanceReviewSchema = z.object({
  date: dateOnly,
  action: z.enum(["approve", "reject"]),
  employeeIds: z.array(objectId).max(500).optional(),
  note: z.string().max(500).optional(),
});

export const createLeaveSchema = z.object({
  employeeId: objectId,
  categoryId: objectId,
  startDate: dateOnly,
  endDate: dateOnly,
  reason: z.string().max(500).optional(),
  // Mandatory: the document must already be uploaded (via the documents
  // endpoint) before the request is filed.
  documentId: objectId,
});

export const myLeaveSchema = createLeaveSchema.omit({ employeeId: true }).extend({
  employeeId: objectId.optional(), // which of my own employee records (multi-project)
});

export const leaveCategorySchema = z.object({
  name: z.string().min(2).max(80),
  classification: z.string().min(2).max(60),
  paidNote: z.string().min(1).max(80),
  durationNote: z.string().min(1).max(120),
  hasAnnualQuota: z.boolean().default(false),
  annualQuotaDays: z.number().int().min(0).max(365).nullable().optional(),
  operationalNote: z.string().max(300).optional(),
  order: z.number().int().min(0).max(999).default(0),
});
export const updateLeaveCategorySchema = leaveCategorySchema.partial().extend({
  active: z.boolean().optional(),
});

export const decideLeaveSchema = z.object({
  action: z.enum(["approve", "reject", "cancel"]),
  note: z.string().max(500).optional(),
  // Required by the route (not here) only when action === "approve": which it
  // was, and — only if the request has no attachment yet — the document to
  // attach. Zod can't see the other field to make either conditionally
  // required, so the route checks both explicitly.
  plannedType: z.enum(["planned", "unplanned"]).optional(),
  documentId: objectId.optional(),
});

export const controlSchema = z.object({
  key: z
    .string()
    .min(2)
    .max(40)
    .regex(/^[A-Z0-9_]+$/, "Uppercase letters, numbers and underscores"),
  name: z.string().min(2).max(80),
  description: z.string().max(500).optional(),
  frequencyDays: z.number().int().min(1).max(3650),
  oneTime: z.boolean().default(false),
  adHoc: z.boolean().default(false),
  expiryBased: z.boolean().default(false),
  category: z.enum(["compliance", "training"]).default("compliance"),
  // "" clears the rule on edit (omitting the key would leave it untouched).
  aiRule: z.string().max(500).optional(),
  dueSoonDays: z.number().int().min(0).max(365).default(3),
  appliesToJobRoles: z.array(z.string().max(60)).default([]),
  requiresEvidence: z.boolean().default(true),
  // Random testing. cooldownDays is what stops the same people being drawn
  // round after round, so it may not be zero.
  surprise: z
    .object({
      enabled: z.boolean().default(false),
      intervalDays: z.number().int().min(1).max(730).default(30),
      // weekday 0-6 for weekly/fortnightly, day-of-month 1-28 otherwise (28 so
      // February never skips a month).
      anchorDay: z.number().int().min(0).max(28).default(1),
      percent: z.number().int().min(1).max(100).default(10),
      cooldownDays: z.number().int().min(1).max(730).default(90),
      requireBaseline: z.boolean().default(true),
    })
    .optional(),
});

// NOT controlSchema.partial(): several fields carry .default(...), and Zod
// still resolves those defaults for a key the caller omits even once the
// field is wrapped optional — so .partial() alone turns "leave unchanged"
// into "silently reset to the create-time default" (this really happened:
// PATCHing only {active:false} reset category to "compliance" and wiped
// appliesToJobRoles). Every field here is plain .optional() with no default,
// so an omitted key parses to undefined and Object.assign leaves it alone.
export const updateControlSchema = z.object({
  key: z.string().min(2).max(40).regex(/^[A-Z0-9_]+$/, "Uppercase letters, numbers and underscores").optional(),
  name: z.string().min(2).max(80).optional(),
  description: z.string().max(500).optional(),
  frequencyDays: z.number().int().min(1).max(3650).optional(),
  oneTime: z.boolean().optional(),
  adHoc: z.boolean().optional(),
  expiryBased: z.boolean().optional(),
  category: z.enum(["compliance", "training"]).optional(),
  aiRule: z.string().max(500).optional(),
  dueSoonDays: z.number().int().min(0).max(365).optional(),
  appliesToJobRoles: z.array(z.string().max(60)).optional(),
  requiresEvidence: z.boolean().optional(),
  surprise: z
    .object({
      enabled: z.boolean().optional(),
      intervalDays: z.number().int().min(1).max(730).optional(),
      anchorDay: z.number().int().min(0).max(28).optional(),
      percent: z.number().int().min(1).max(100).optional(),
      cooldownDays: z.number().int().min(1).max(730).optional(),
      requireBaseline: z.boolean().optional(),
    })
    .optional(),
  active: z.boolean().optional(),
});

export const surpriseDrawSchema = z.object({ controlId: objectId });

/** { "Driver": 70, ... } — a role with no entry simply has no target.
 *  `cohort` omitted writes the project-wide plan ("All cohorts"); given, it
 *  writes that cohort's own demand. */
export const roleTargetsSchema = z.object({
  cohort: z.string().min(1).max(30).optional(),
  targets: z.record(z.string().min(1).max(60), z.number().int().min(0).max(10000)),
});

/** Hiring numbers for one scope ("All cohorts" or a cohort). Only the roles listed are changed. */
const hiringNumbers = z.record(z.string().min(1).max(60), z.number().int().min(0).max(10000));
export const hiringNumbersSchema = z.object({
  scope: z.string().min(1).max(30),
  demand: hiringNumbers.optional(),
  pipeline: hiringNumbers.optional(),
});
export const hiringPublishSchema = z.object({
  shareWithClient: z.boolean().default(false),
  emailTo: z.array(z.string().email()).max(10).default([]),
  note: z.string().trim().max(500).optional(),
});

export const complianceAuditSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  percent: z.number().int().min(1).max(100).default(20),
  weekday: z.number().int().min(0).max(6).default(1), // Monday
});

export const validateAuditItemSchema = z.object({
  batchId: objectId,
  recordId: objectId,
  // "attach" files evidence against the sampled row without deciding it yet,
  // so a reviewer can upload first and mark it valid afterwards.
  action: z.enum(["validate", "flag", "attach"]),
  note: z.string().max(500).optional(),
  documentId: objectId.optional(),
});

export const recordCheckSchema = z.object({
  controlId: objectId,
  employeeId: objectId,
  completedAt: dateOnly,
  // Expiry-based controls only. The route enforces expiresAt for them — zod
  // can't see the control to make it conditionally required.
  issuedAt: dateOnly.optional(),
  expiresAt: dateOnly.optional(),
  result: z.enum(["pass", "fail", "pending"]).default("pass"),
  note: z.string().max(500).optional(),
  documentId: objectId.optional(),
});

export const verifyDocumentSchema = z.object({
  action: z.enum(["verify", "reject"]),
  note: z.string().max(500).optional(),
});

/** Edit a document's details (not the file itself). null employeeId = Company-wide. */
export const editDocumentSchema = z.object({
  title: z.string().trim().min(1).max(200),
  employeeId: objectId.nullable(),
});

export const shareDocumentSchema = z.object({
  shared: z.boolean(),
  // Present + non-null → set/reset the access password. Present + null →
  // remove password protection. Absent → leave the password untouched.
  password: z.string().min(4).max(100).nullable().optional(),
  // Which client logins see it; absent = leave the current recipients as they are.
  userIds: z.array(objectId).max(100).optional(),
});

export const unlockDocumentSchema = z.object({
  password: z.string().max(100).optional(),
});

export const recordReviewSchema = z.object({
  action: z.enum(["approve", "reject"]),
  note: z.string().max(500).optional(),
});

export const ocrJobActionSchema = z.object({
  employeeId: objectId.optional(),
  action: z.enum(["dismiss"]).optional(),
});

export const createTicketSchema = z.object({
  subject: z.string().min(3).max(120),
  category: z.enum(TICKET_CATEGORIES).default("general"),
  body: z.string().min(1).max(2000),
  employeeId: objectId.optional(), // which of my own records (multi-project)
});

export const ticketMessageSchema = z.object({
  body: z.string().min(1).max(2000),
});

export const ticketStatusSchema = z.object({
  status: z.enum(TICKET_STATUSES),
});

export const kbArticleSchema = z.object({
  title: z.string().min(3).max(120),
  category: z.string().max(40).optional(),
  body: z.string().min(1).max(20000),
  published: z.boolean().default(true),
});

export const kbUpdateSchema = kbArticleSchema.partial();

/** SMTP account. `password` absent = keep the stored one; `clearPassword`
 *  removes it (for a relay that authenticates by IP instead). */
export const mailSettingsSchema = z.object({
  host: z.string().min(1).max(200),
  port: z.number().int().min(1).max(65535).default(587),
  secure: z.boolean().default(false),
  username: z.string().max(200).optional(),
  password: z.string().max(500).optional(),
  clearPassword: z.boolean().optional(),
  fromName: z.string().min(1).max(80).default("JSAN OpsDesk"),
  fromEmail: z.string().email(),
  replyTo: z.string().email().optional().or(z.literal("")),
  enabled: z.boolean().default(false),
});

export const mailTestSchema = z.object({
  to: z.string().email().optional(),
});

/** A standing instruction to email the analytics report. */
export const reportScheduleSchema = z.object({
  name: z.string().min(2).max(80),
  cadence: z.enum(["daily", "weekly", "monthly"]).default("weekly"),
  weekday: z.number().int().min(0).max(6).default(0),
  dayOfMonth: z.number().int().min(1).max(28).default(1),
  sendAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM").default("07:00"),
  rangeDays: z.number().int().min(1).max(366).default(30),
  recipients: z.array(z.string().email()).min(1).max(50),
  attachPdf: z.boolean().default(false),
  onlyIfIssues: z.boolean().default(false),
  issueThreshold: z.number().int().min(1).max(10000).default(1),
  active: z.boolean().default(true),
});
export const updateReportScheduleSchema = reportScheduleSchema.partial();

/** A question for the analytics assistant, plus the prior turns so a
 *  follow-up like "and by role?" resolves. History carries text only. */
export const analystAskSchema = z.object({
  question: z.string().min(2).max(500),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  history: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(4000),
  })).max(10).default([]),
});

/** A vehicle in the fleet. An empty issue string clears the fault note. */
export const vehicleSchema = z.object({
  code: z.string().min(1).max(40),
  plate: z.string().max(20).optional(),
  model: z.string().max(60).optional(),
  status: z.enum(["operational", "maintenance", "inspection", "broken_down", "retired"]).default("operational"),
  safetyHold: z.boolean().optional(),
  safetyHoldReason: z.string().max(300).optional(),
  shift: z.string().max(40).optional(),
  assignedTo: objectId.nullable().optional(),
  issue: z.string().max(300).optional(),
  lastServiceOn: dateOnly.optional(),
  nextServiceOn: dateOnly.optional(),
  notes: z.string().max(500).optional(),
});
export const updateVehicleSchema = vehicleSchema.partial();

/** { "08:00-17:00": 5 } — how many vehicles a shift needs on the road. */
export const vehicleTargetsSchema = z.object({
  targets: z.record(z.string().min(1).max(40), z.number().int().min(0).max(10000)),
});

export const incidentSchema = z.object({
  occurredOn: dateOnly,
  type: z.enum(["accident", "near_miss", "injury", "vehicle_damage", "property_damage", "other"]).default("other"),
  severity: z.enum(["low", "medium", "high", "critical"]).default("low"),
  status: z.enum(["open", "investigating", "closed"]).default("open"),
  title: z.string().min(3).max(120),
  description: z.string().max(2000).optional(),
  vehicleId: objectId.nullable().optional(),
  employeeId: objectId.nullable().optional(),
  action: z.string().max(500).optional(),
  actionDue: dateOnly.optional(),
  actionOwner: z.string().max(80).optional(),
});
export const updateIncidentSchema = incidentSchema.partial();

/** A planned team-shift. Crew roles are free strings validated against the
 *  project team template by the readiness engine, not here. */
export const teamShiftSchema = z.object({
  date: dateOnly,
  shift: z.string().min(1).max(40),
  vehicleId: objectId.nullable().optional(),
  crew: z.array(z.object({ employeeId: objectId, role: z.string().min(1).max(60) })).max(12).default([]),
  planned: z.boolean().default(true),
  plannedHours: z.number().min(0).max(24).optional(),
  completionStatus: z.enum(["planned", "started", "completed", "cancelled"]).default("planned"),
  deliveredHours: z.number().min(0).max(24).optional(),
  lostReason: z.enum(["employee_absence", "vehicle_maintenance", "client_issue", "training", "other"]).optional(),
  notes: z.string().max(500).optional(),
});
export const updateTeamShiftSchema = teamShiftSchema.partial();

/** Build the day's team-shifts from the roster: one per operational vehicle
 *  on each shift, crewed from the people rostered on that shift. */
export const generateTeamShiftsSchema = z.object({
  date: dateOnly,
  /** Replace any existing planned (not started/completed) team-shifts. */
  replace: z.boolean().default(false),
  /** Plain-English conditions the AI turns into planning rules (lib/shift-plan.ts). */
  conditions: z.string().trim().max(1000).optional(),
});

export const teamRolesSchema = z.object({
  roles: z.array(z.object({ role: z.string().min(1).max(60), count: z.number().int().min(1).max(10) })).max(8),
});

export const updateRolePermissionsSchema = z.object({
  role: z.enum(PROJECT_ROLES),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
});

export const addMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(PROJECT_ROLES),
});

export const alertStatusSchema = z.object({
  status: z.enum(["open", "planned", "in_progress", "done"]),
  note: z.string().max(300).optional(),
});

export const updateMemberSchema = z.object({
  role: z.enum(PROJECT_ROLES),
});

/** Settings → Auto attendance. PIN is write-only; leave it out to keep the saved one. */
export const attendanceSyncSchema = z.object({
  enabled: z.boolean().optional(),
  url: z.string().trim().max(300).optional(),
  ldap: z.string().trim().toLowerCase().max(60).optional(),
  pin: z.string().trim().regex(/^\d{4,8}$/, "The PIN is 4 to 8 digits").optional(),
});

/* ---------------------- Shift roster planner ---------------------------- */

const timeRange = z
  .string()
  .trim()
  .regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/, "Expected a shift like 08:00-17:00");

const rosterRulesSchema = z.object({
  minRestHours: z.number().min(0).max(24).optional(),
  daysOff: z.number().int().min(1).max(4).optional(),
  rotate: z.boolean().optional(),
  maxConsecutive: z.number().int().min(1).max(14).optional(),
});

const rosterPinSchema = z
  .object({
    id: z.string().min(1).max(80),
    type: z.enum(["off", "shift", "avoid"]),
    employeeId: objectId,
    from: dateOnly,
    to: dateOnly,
    shift: timeRange.optional(),
    note: z.string().max(300).optional(),
    by: z.string().max(80).optional(),
    at: z.string().max(40).optional(),
  })
  .refine((p) => p.from <= p.to, { message: "The request ends before it starts", path: ["to"] })
  .refine((p) => p.type === "off" || !!p.shift, {
    message: "A shift or avoid request needs a shift",
    path: ["shift"],
  });

const rosterDemandOverrideSchema = z
  .object({
    id: z.string().min(1).max(80),
    group: z.string().min(1).max(120),
    shift: timeRange,
    from: dateOnly,
    to: dateOnly,
    count: z.number().int().min(0).max(500),
    note: z.string().max(300).optional(),
  })
  .refine((o) => o.from <= o.to, { message: "The override ends before it starts", path: ["to"] });

const rosterGroupSchema = z.object({
  shifts: z.array(timeRange).min(1).max(8).optional(),
  demand: z.record(z.string(), z.number().int().min(0).max(500)).optional(),
  relief: z.array(objectId).max(500).optional(),
  rideAlong: z.boolean().optional(),
  capBy: z.string().min(1).max(120).optional(),
  fleetCap: z.number().int().min(1).max(500).optional(),
  rules: rosterRulesSchema.optional(),
});

/** Generate (or repair) a group's plan. Omit `group` to do every group. */
export const rosterGenerateSchema = z.object({
  group: z.string().min(1).max(120).optional(),
  from: dateOnly,
  weeks: z.number().int().min(1).max(16).default(4),
  mode: z.enum(["fresh", "repair"]).default("fresh"),
});

/** Manual grid edits. "kind": null clears the day. */
export const rosterCellsSchema = z.object({
  edits: z
    .array(
      z
        .object({
          employeeId: objectId,
          date: dateOnly,
          kind: z.enum(["work", "off", "holiday", "vacation", "sick"]).nullable(),
          shift: timeRange.optional(),
          ot: z.boolean().optional(),
        })
        .refine((e) => e.kind !== "work" || !!e.shift, {
          message: "Choose the shift being worked",
          path: ["shift"],
        })
    )
    .min(1)
    .max(2000),
});

/** A group's planning settings, closed days and the standing requests the
 *  planner keeps honouring. Groups merge; the three lists replace. */
export const rosterSettingsSchema = z.object({
  groups: z.record(z.string().min(1).max(120), rosterGroupSchema).optional(),
  closed: z.array(dateOnly).max(366).optional(),
  pins: z.array(rosterPinSchema).max(500).optional(),
  demandOverrides: z.array(rosterDemandOverrideSchema).max(500).optional(),
});

/** Plain-English change request, turned into pins/overrides by the AI. */
export const rosterChangeRequestSchema = z.object({
  text: z.string().trim().min(3, "Describe the change").max(1200),
  group: z.string().min(1).max(120).optional(),
  from: dateOnly,
  weeks: z.number().int().min(1).max(16).default(4),
});
