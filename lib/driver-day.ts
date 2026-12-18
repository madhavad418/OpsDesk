export type DriverDay = { date: string; shift: string; ot: boolean; working: boolean; confirmed?: boolean };
export function driverDay(
  date: string,
  worker: { weeklyPattern?: string[]; shiftTiming?: string },
  plan?: { kind: string; shift?: string; ot?: boolean } | null,
  leave = false,
): DriverDay {
  const weekly = worker.weeklyPattern?.[(new Date(date).getUTCDay() + 6) % 7];
  const label: Record<string, string> = {
    off: "Day off",
    holiday: "Public holiday",
    vacation: "Vacation",
    sick: "Sick leave",
  };
  const shift = leave
    ? "Leave"
    : plan && plan.kind !== "work"
      ? label[plan.kind] || plan.kind
      : plan?.shift ||
        (!plan && weekly === "WO" ? "Day off" : weekly && weekly !== "WO" ? weekly : worker.shiftTiming) ||
        "Unassigned";
  const working = !leave && (plan ? plan.kind === "work" : weekly !== "WO");
  return { date, shift, working, ot: working && !!plan?.ot };
}
