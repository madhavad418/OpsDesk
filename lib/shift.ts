/** Parses free-text shift timing strings into hour offsets (0-24, may exceed
 *  24 for overnight shifts) so they can be rendered on a timeline and summed
 *  into weekly hours. Handles both the seeded 12-hour format ("5:00AM-2:00PM")
 *  and 24-hour format ("09:00-18:00" / "9:00-18:00"). Returns null if the
 *  string can't be parsed (e.g. empty, "Unassigned shift").
 */
export interface ShiftRange {
  startHour: number; // 0-24
  endHour: number; // startHour < endHour always; wraps past 24 for overnight
  durationHours: number;
}

function parseClock(raw: string): number | null {
  const s = raw.trim();
  const ampm = s.match(/^(\d{1,2}):?(\d{2})?\s*(AM|PM)$/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = Number(ampm[2] ?? "0");
    const suffix = ampm[3]!.toUpperCase();
    if (h === 12) h = 0;
    if (suffix === "PM") h += 12;
    return h + m / 60;
  }
  const h24 = s.match(/^(\d{1,2}):(\d{2})$/);
  if (h24) {
    return Number(h24[1]) + Number(h24[2]) / 60;
  }
  return null;
}

export function parseShiftRange(shiftTiming: string | undefined | null): ShiftRange | null {
  if (!shiftTiming) return null;
  const parts = shiftTiming.split(/[-–—]/).map((p) => p.trim());
  if (parts.length !== 2) return null;
  const start = parseClock(parts[0]!);
  let end = parseClock(parts[1]!);
  if (start === null || end === null) return null;
  if (end <= start) end += 24; // overnight shift wraps to the next day
  return { startHour: start, endHour: end, durationHours: end - start };
}

/** One canonical spelling per shift. The roster holds the same shift typed
 *  more than one way ("8am-5pm" and "08:00-17:00"), so anything parseable
 *  becomes 24-hour "HH:mm-HH:mm"; unparseable text is returned trimmed.
 *  Compare shifts through this, never with raw ===. */
export function normalizeShift(shiftTiming: string | undefined | null): string {
  const raw = (shiftTiming ?? "").trim();
  const r = parseShiftRange(raw);
  if (!r) return raw;
  const hhmm = (h: number) => {
    const mins = Math.round((h % 24) * 60);
    return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  };
  return `${hhmm(r.startHour)}-${hhmm(r.endHour)}`;
}

/** "HH:mm" (24h, what a native `<input type="time">` gives you) → decimal
 *  hours 0-24. Unlike parseClock this never takes AM/PM. */
export function parseHHMM(s: string | undefined | null): number | null {
  if (!s) return null;
  const m = s.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return h + min / 60;
}

// Minutes after scheduled start still counted as on-time.
const GRACE_MINUTES = 15;
// Below this fraction of the scheduled shift worked, it's a half day.
const HALF_DAY_THRESHOLD = 0.5;
// No shift on file to compare against: treat 4h+ worked as a full present.
const HALF_DAY_HOURS_NO_SCHEDULE = 4;

/** Hours on the clock between check-in and check-out, minus the break.
 *  Handles overnight (out numerically before in). Null until checked out. */
export function workedHours(
  checkIn: string | undefined | null,
  checkOut: string | undefined | null,
  breakMinutes = 0
): number | null {
  const inH = parseHHMM(checkIn);
  const outH = parseHHMM(checkOut);
  if (inH === null || outH === null) return null;
  // Break comes off the clock — a long lunch isn't time on shift.
  return Math.max(0, (outH <= inH ? outH + 24 : outH) - inH - breakMinutes / 60);
}

/** Raw check-in → check-out span in hours — the driving time. Handles
 *  overnight (out numerically before in). Null until checked out. */
function spanHours(
  checkIn: string | undefined | null,
  checkOut: string | undefined | null
): number | null {
  const inH = parseHHMM(checkIn);
  const outH = parseHHMM(checkOut);
  if (inH === null || outH === null) return null;
  return Math.max(0, (outH <= inH ? outH + 24 : outH) - inH);
}

/** The pre-2026-09-30 computed productive formula, kept for the car
 *  delivery sync (called span-only) — attendance productive hours are now
 *  typed; read them via productiveOf. Formula:
 *  driving hours (check-in → check-out span) + training − break.
 *
 *  Typed training is time on top of the driving span (2h driving + 6h
 *  training − 1h break = 7 production hours), so it is added and the break
 *  is deducted. Other duties stay recorded on the row but are NOT added.
 *
 *  Full-day training is the exception that keeps this honest: the checkbox
 *  derives trainingMinutes FROM the span itself (training = span − break),
 *  so adding it back would double-count the same hours — those rows count
 *  the net span instead.
 *
 *  Called without training/break this reduces to the span itself, so
 *  span-only callers (fullDayTrainingHours, team-shift delivered hours)
 *  keep working unchanged. Null until checked out. */
export function productiveHours(
  checkIn: string | undefined | null,
  checkOut: string | undefined | null,
  trainingMinutes = 0,
  breakMinutes = 0,
  fullDayTraining = false
): number | null {
  const span = spanHours(checkIn, checkOut);
  if (span === null) return null;
  const training = fullDayTraining ? 0 : trainingMinutes / 60;
  return Math.max(0, span + training - breakMinutes / 60);
}

/** Productive + training beyond this many hours in a day is overtime. */
export const OVERTIME_AFTER_HOURS = 8;

type HoursRow = {
  checkOut?: string | null; trainingMinutes?: number | null; fullDayTraining?: boolean | null;
  productiveHours?: number | null; shiftHours?: number | null;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Productive hours as typed by the manager (training NOT included).
 *  Until 2026-09-30 the field was computed as span + training − break, so
 *  rows saved before then (checked out, no shiftHours stored) still carry
 *  their training inside — stripped here so old and new rows mean the same. */
export function productiveOf(a: HoursRow): number | undefined {
  if (a.productiveHours == null) return undefined;
  if (!(a.checkOut && a.shiftHours == null)) return a.productiveHours;
  if (a.fullDayTraining) return 0;
  return Math.max(0, r2(a.productiveHours - (a.trainingMinutes ?? 0) / 60));
}

/** Productive + training over OVERTIME_AFTER_HOURS. Undefined when neither is recorded. */
export function overtimeOf(a: HoursRow): number | undefined {
  const p = productiveOf(a);
  const t = (a.trainingMinutes ?? 0) / 60;
  if (p === undefined && !t) return undefined;
  return Math.max(0, r2((p ?? 0) + t - OVERTIME_AFTER_HOURS));
}

/** Training credit for a day spent entirely on training: the on-shift span
 *  minus the break, so the "Full-day training" checkbox can fill the
 *  Training field itself instead of someone re-typing a number that has to
 *  agree with In/Out by hand. Snapped to 15 minutes like the other hour
 *  fields. Null until checked out. */
export function fullDayTrainingHours(
  checkIn: string | undefined | null,
  checkOut: string | undefined | null,
  breakMinutes = 0
): number | null {
  const span = spanHours(checkIn, checkOut);
  if (span === null) return null;
  return Math.max(0, Math.round((span - breakMinutes / 60) * 4) / 4);
}

/** Present/Late/Half-day are never picked by hand — they're derived from
 *  when someone checked in and out, against their scheduled shift.
 *  Returns null when there's no check-in to judge (caller then leaves the
 *  day unmarked, or the manager picks Absent/Leave/Week off/Training/Other
 *  by hand instead — those bypass this function entirely). */
export function deriveAttendanceStatus(
  shiftTiming: string | undefined | null,
  checkIn: string | undefined | null,
  checkOut: string | undefined | null,
  breakMinutes = 0
): "present" | "late" | "half_day" | null {
  const inH = parseHHMM(checkIn);
  if (inH === null) return null;

  const shift = parseShiftRange(shiftTiming);
  const late = shift !== null && inH > shift.startHour + GRACE_MINUTES / 60;

  const worked = workedHours(checkIn, checkOut, breakMinutes);
  if (worked === null) return late ? "late" : "present"; // shift still in progress

  const shortShift = shift
    ? worked < shift.durationHours * HALF_DAY_THRESHOLD
    : worked < HALF_DAY_HOURS_NO_SCHEDULE;
  if (shortShift) return "half_day";
  return late ? "late" : "present";
}
