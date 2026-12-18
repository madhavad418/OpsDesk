/** Plan vs actual — the one rule both the Shift Roster Plan and Attendance
 *  use to compare a person's planned day (RosterDay, with approved leave laid
 *  over it) with what was marked. Pure: safe on the client and the server. */

export type PlanKind = "work" | "off" | "holiday" | "vacation" | "sick";
export interface PlanDay { kind: PlanKind; shift?: string; ot?: boolean }

export type MatchTone = "ok" | "warn" | "pending";
export interface PlanMatch { tone: MatchTone; label: string }

const ON_SHIFT = new Set(["present", "late", "half_day"]);

export const PLAN_KIND_LABEL: Record<PlanKind, string> = {
  work: "Working", off: "Week off", holiday: "Public holiday", vacation: "Vacation", sick: "Sick leave",
};

/** Short text for a planned day: "08:00-17:00", "Week off", … */
export function planLabel(p: PlanDay | undefined): string {
  if (!p) return "Not planned";
  if (p.kind === "work") return `${p.shift ?? "Working"}${p.ot ? " · OT" : ""}`;
  return PLAN_KIND_LABEL[p.kind];
}

/** Compare the plan with the attendance status for one person-day.
 *  `past` = the day is before today (an unmarked past rostered day is a gap;
 *  today's is still pending). Undefined when there is no plan to compare. */
export function planVsActual(plan: PlanDay | undefined, status: string | undefined, past: boolean): PlanMatch | undefined {
  if (!plan) return undefined;
  const worked = !!status && ON_SHIFT.has(status);
  if (plan.kind === "work") {
    if (worked) return { tone: "ok", label: "Worked as rostered" };
    if (!status) return past ? { tone: "warn", label: "Rostered — not marked" } : { tone: "pending", label: "Rostered — not marked yet" };
    if (status === "absent") return { tone: "warn", label: "Absent on a rostered day" };
    if (status === "leave") return { tone: "warn", label: "On leave on a rostered day — repair the plan" };
    return { tone: "warn", label: "Marked week off on a rostered day" };
  }
  if (worked) {
    return { tone: "warn", label: plan.kind === "off" || plan.kind === "holiday" ? `Worked on a planned ${PLAN_KIND_LABEL[plan.kind].toLowerCase()}` : `Worked during planned ${PLAN_KIND_LABEL[plan.kind].toLowerCase()}` };
  }
  return { tone: "ok", label: `${PLAN_KIND_LABEL[plan.kind]} as planned` };
}

/** What "Fill from schedule" puts in for a planned day. */
export function statusFromPlan(plan: PlanDay): { status: "present" | "week_off" | "leave"; notes?: string } {
  if (plan.kind === "work") return { status: "present" };
  if (plan.kind === "off") return { status: "week_off" };
  if (plan.kind === "holiday") return { status: "week_off", notes: "Public holiday (roster plan)" };
  return { status: "leave", notes: `${PLAN_KIND_LABEL[plan.kind]} (roster plan)` };
}
