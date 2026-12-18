import type { IReportSchedule } from "./models";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
}

/** "Every Monday at 07:00" — one sentence, so the UI and the API agree on how
 *  a schedule reads. */
export function nextRunDescription(
  s: Pick<IReportSchedule, "cadence" | "weekday" | "dayOfMonth" | "sendAt" | "active">
): string {
  if (!s.active) return "Paused";
  if (s.cadence === "daily") return `Every day at ${s.sendAt}`;
  if (s.cadence === "weekly") return `Every ${DAYS[s.weekday] ?? "Monday"} at ${s.sendAt}`;
  return `The ${ordinal(s.dayOfMonth)} of each month at ${s.sendAt}`;
}
