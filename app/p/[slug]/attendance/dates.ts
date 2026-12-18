/** Local-time date helpers for the Attendance pages. Deliberately local, not
 *  UTC like lib/compliance's addDays: a manager marking "today" means their
 *  today, and the roster's shift dates are project-local. */

export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shiftDate(date: string, delta: number): string {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  let d = from;
  let guard = 0;
  while (d <= to && guard < 366) {
    out.push(d);
    d = shiftDate(d, 1);
    guard++;
  }
  return out;
}

/** Monday = 0 … Sunday = 6, matching the roster's weekly pattern. */
export function weekdayIndex(date: string): number {
  return (new Date(date + "T12:00:00").getDay() + 6) % 7;
}
