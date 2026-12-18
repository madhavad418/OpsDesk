import { parseShiftRange } from "./shift";

/** Shift roster planner — pure logic, no database.
 *
 *  Everyone has the same two CONSECUTIVE days off every week (a fixed weekday
 *  pair) and works 14-day stints on ONE shift. A stint starts on the weekday
 *  right after the days off and ends with them, so after those two days off
 *  the person moves to the NEXT shift in sequence (S1 → S2 → S3 → S4 → S1):
 *    1. there are at least `minRestHours` between two shifts (the two-day
 *       week-off bridge guarantees it at every switch),
 *    2. everyone has `daysOff` days off in each Mon..Sun week,
 *    3. the shift changes every two weeks, sequentially, never repeating.
 *  Phases are staggered per person so the whole group is never off at once,
 *  and the daily demand per shift is covered as far as the rules allow.
 *
 *  Two modes. "fresh" builds a plan from nothing. "repair" starts from the
 *  plan already on file and changes as little as possible: existing days stay
 *  exactly as they are unless a new leave, a manager's request or a coverage
 *  gap forces a change — and whatever is changed must obey the rules.
 *
 *  "Relief" people (the rotational week-off cover) are planned after everyone
 *  else: they follow the same stint rhythm but only actually work the days a
 *  shift is still short. */

export type CellKind = "work" | "off" | "holiday" | "vacation" | "sick";
export interface RosterCell { kind: CellKind; shift?: string; ot?: boolean }

export interface PlanRules { minRestHours: number; daysOff: number; rotate: boolean; maxConsecutive: number }
export const DEFAULT_RULES: PlanRules = { minRestHours: 12, daysOff: 2, rotate: true, maxConsecutive: 6 };

/** One shift stint: 14 days, ending in the two-day week-off bridge. */
export const STINT_DAYS = 14;

/* ------------------------------- dates --------------------------------- */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
}
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
}
/** Mon = 0 … Sun = 6. */
export const weekdayIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
export const mondayOf = (date: string) => addDays(date, -weekdayIndex(date));
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/* ------------------------------- shifts -------------------------------- */
const startOf = (timing: string) => parseShiftRange(timing)?.startHour ?? 99;
/** A group's shifts in S1, S2, … order (earliest start first). */
export function sortShifts(shifts: string[]): string[] {
  return [...new Set(shifts.filter((s) => parseShiftRange(s)))].sort((a, b) => startOf(a) - startOf(b));
}
/** "08:00-17:00" -> "08:00". */
export const startLabel = (timing: string) => timing.split(/[-–—]/)[0]!.trim().padStart(5, "0");

/** S-number of a timing within its group. A one-off timing that isn't one of
 *  the group's shifts takes the code of the shift starting closest to it. */
export function shiftIndex(shifts: string[], timing: string | undefined): number {
  if (!timing) return -1;
  const i = shifts.indexOf(timing);
  if (i >= 0 || !shifts.length) return i;
  const st = startOf(timing);
  let best = 0;
  shifts.forEach((s, j) => { if (Math.abs(startOf(s) - st) < Math.abs(startOf(shifts[best]!) - st)) best = j; });
  return best;
}

/** The next shift in the rotation sequence (S1→S2→…→Sn→S1). */
export function nextShiftOf(shifts: string[], timing: string | undefined): string | undefined {
  if (!timing || shifts.length < 2) return undefined;
  const i = shiftIndex(shifts, timing);
  return i < 0 ? undefined : shifts[(i + 1) % shifts.length];
}

/** The workbook's cell text: "S1 08:00", "S1 08:00 OT", "OFF", "Public holiday", "Vacation", "Sick leave". */
export function cellLabel(cell: RosterCell | undefined, shifts: string[]): string {
  if (!cell) return "";
  if (cell.kind === "off") return "OFF";
  if (cell.kind === "holiday") return "Public holiday";
  if (cell.kind === "vacation") return "Vacation";
  if (cell.kind === "sick") return "Sick leave";
  if (!cell.shift) return "OFF";
  return `S${shiftIndex(shifts, cell.shift) + 1} ${startLabel(cell.shift)}${cell.ot ? " OT" : ""}`;
}

/** Workbook cell text back to a cell. Null when the text isn't a roster value. */
export function parseCellLabel(text: string, shifts: string[]): RosterCell | null {
  const t = text.trim();
  if (!t) return null;
  if (/^(off|wo|rest)\b/i.test(t)) return { kind: "off" };
  if (/holiday/i.test(t)) return { kind: "holiday" };
  if (/vacation|^pl$|annual/i.test(t)) return { kind: "vacation" };
  if (/sick/i.test(t)) return { kind: "sick" };
  const m = t.match(/^S(\d)(?:\s+(\d{1,2}):(\d{2}))?(\s+OT)?$/i);
  if (!m) return null;
  const base = shifts[Number(m[1]) - 1];
  if (!base) return null;
  let shift = base;
  if (m[2]) {
    const start = `${m[2].padStart(2, "0")}:${m[3]}`;
    if (start !== startLabel(base)) {
      // Same shift, different start that day: keep the shift's length.
      const dur = parseShiftRange(base)!.durationHours;
      const endMin = Math.round((Number(m[2]) + Number(m[3]) / 60 + dur) * 60) % 1440;
      shift = `${start}-${String(Math.floor(endMin / 60)).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`;
    }
  }
  return { kind: "work", shift, ...(m[4] ? { ot: true } : {}) };
}

/** Shifts that run at the same time, as groups: the four driver shifts give
 *  [S1, S2] (daytime) and [S3, S4] (night). Two shifts count as simultaneous
 *  when they overlap by more than an hour, so a short handover does not. */
export function overlapSets(shifts: string[]): string[][] {
  const span = shifts.map((s) => parseShiftRange(s));
  const overlap = (a: number, b: number) => {
    const x = span[a], y = span[b];
    if (!x || !y) return false;
    return [-24, 0, 24].some((k) => Math.min(x.endHour, y.endHour + k) - Math.max(x.startHour, y.startHour + k) > 1);
  };
  const seen = new Set<number>();
  const out: string[][] = [];
  shifts.forEach((_, i) => {
    if (seen.has(i)) return;
    const set = [i];
    seen.add(i);
    for (let q = 0; q < set.length; q++) shifts.forEach((__, j) => {
      if (!seen.has(j) && overlap(set[q]!, j)) { seen.add(j); set.push(j); }
    });
    out.push(set.sort((a, b) => a - b).map((k) => shifts[k]!));
  });
  return out;
}

/** Hours between the end of `prev` and the start of `next`, `gapDays` days later. */
export function restBetween(prev: string, gapDays: number, next: string): number {
  const a = parseShiftRange(prev), b = parseShiftRange(next);
  if (!a || !b) return Infinity;
  return gapDays * 24 + b.startHour - a.endHour;
}

const isWork = (c: RosterCell | undefined): c is RosterCell & { shift: string } => !!c && c.kind === "work" && !!c.shift;
const sameCell = (a: RosterCell | undefined, b: RosterCell | undefined) =>
  (a?.kind ?? "none") === (b?.kind ?? "none") && (isWork(a) ? a.shift : "") === (isWork(b) ? b.shift : "");

/** The shift someone mostly worked in a set of days (their "shift of the fortnight"). */
export function mainShift(cells: (RosterCell | undefined)[]): string | undefined {
  const n = new Map<string, number>();
  for (const c of cells) if (isWork(c)) n.set(c.shift, (n.get(c.shift) ?? 0) + 1);
  let best: string | undefined;
  for (const [s, k] of n) if (!best || k > n.get(best)!) best = s;
  return best;
}

/* ------------------------------ rule check ----------------------------- */
export interface RosterIssue { date: string; rule: "rest" | "daysOff" | "rotation" | "consecutive"; message: string }

/** Switch-point checks over a day window: every shift change must come after
 *  a full 14-day stint, land on the NEXT shift in sequence, and be bridged by
 *  at least two days off. Only switches inside [from, to] are judged; earlier
 *  days are read to know the stint that was running. */
function rotationBreaks(
  get: (date: string) => RosterCell | undefined,
  from: string, to: string, shifts: string[], rules: PlanRules
): RosterIssue[] {
  const out: RosterIssue[] = [];
  if (shifts.length < 2) return out;
  let stint: { shift: string; start: string; knownStart: boolean } | null = null;
  let offRun = 0;
  let seenWork = false;
  for (let d = addDays(from, -28); d <= to; d = addDays(d, 1)) {
    const c = get(d);
    const hadWorkBefore = seenWork;
    if (isWork(c)) seenWork = true;
    if (!isWork(c)) { offRun++; continue; }
    if (stint && c.shift !== stint.shift) {
      if (d >= from) {
        const len = diffDays(d, stint.start);
        if (stint.knownStart && len < STINT_DAYS) out.push({ date: d, rule: "rotation", message: `Switched to ${c.shift} after only ${len} day${len === 1 ? "" : "s"} on ${stint.shift} — stints run ${STINT_DAYS} days` });
        if (rules.rotate && nextShiftOf(shifts, stint.shift) !== c.shift) out.push({ date: d, rule: "rotation", message: `Went ${stint.shift} → ${c.shift}; the sequence is ${shifts.map((s, i) => `S${i + 1}`).join(" → ")}` });
        if (offRun < rules.daysOff) out.push({ date: d, rule: "rotation", message: `Started ${c.shift} after only ${offRun} day${offRun === 1 ? "" : "s"} off — the switch needs ${rules.daysOff} days of week off first` });
      }
      stint = { shift: c.shift, start: d, knownStart: true };
    } else if (!stint) stint = { shift: c.shift, start: d, knownStart: hadWorkBefore };
    offRun = 0;
  }
  return out;
}

/** Rule violations in one person's roster between `from` and `to` (reads a
 *  little before `from` for the rest/rotation rules). Weeks are only judged
 *  when all seven days are on file. */
export function personIssues(get: (date: string) => RosterCell | undefined, from: string, to: string, rules: PlanRules = DEFAULT_RULES, shifts: string[] = []): RosterIssue[] {
  const out: RosterIssue[] = [];
  let prev: { date: string; shift: string } | null = null;
  let run = 0;
  for (let d = addDays(from, -7); d <= to; d = addDays(d, 1)) {
    const c = get(d);
    if (isWork(c)) {
      run++;
      if (d >= from) {
        if (prev) {
          const rest = restBetween(prev.shift, diffDays(d, prev.date), c.shift);
          if (rest < rules.minRestHours) out.push({ date: d, rule: "rest", message: `Only ${Math.max(0, Math.round(rest * 10) / 10)}h rest after the ${prev.shift} shift on ${prev.date}` });
        }
        if (run === rules.maxConsecutive + 1) out.push({ date: d, rule: "consecutive", message: `More than ${rules.maxConsecutive} working days in a row` });
      }
      prev = { date: d, shift: c.shift };
    } else run = 0;
  }
  for (let w = mondayOf(from); w <= to; w = addDays(w, 7)) {
    const week = dayRange(w, addDays(w, 6)).map(get);
    if (week.some((c) => !c) || addDays(w, 6) > to || w < from) continue;
    const off = week.filter((c) => !isWork(c)).length;
    if (off < rules.daysOff) out.push({ date: w, rule: "daysOff", message: `Only ${off} day${off === 1 ? "" : "s"} off in the week of ${w}` });
    else if (!hasConsecutiveOff(week, rules.daysOff)) out.push({ date: w, rule: "daysOff", message: `The ${off} days off in the week of ${w} are split — week off must be ${rules.daysOff} consecutive days` });
  }
  out.push(...rotationBreaks(get, from, to, shifts, rules));
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/* ------------------------------- planner ------------------------------- */
export interface PlanPin { personId: string; type: "shift" | "avoid"; from: string; to: string; shift: string }
export interface PlanInput {
  from: string; // any date — planning starts on its Monday
  weeks: number;
  shifts: string[]; // the group's shifts, S1..Sn order
  demand: Record<string, number>; // people needed on each shift, every day
  people: string[]; // ids, in display order
  rules?: PlanRules;
  mode: "fresh" | "repair";
  /** Everything already on file: history before `from` and, in repair mode, the plan itself. */
  existing: Map<string, Map<string, RosterCell>>;
  /** Days someone cannot work: approved leave and "keep X off" requests. */
  unavailable?: Map<string, Set<string>>;
  /** Days the operation is closed (public holidays): nobody is rostered. */
  closed?: Set<string>;
  pins?: PlanPin[];
  demandOverrides?: { shift: string; from: string; to: string; count: number }[];
  /** `${personId}|${monday}` weeks that were just edited (e.g. swapped): their rule breaks are not excused. */
  touched?: Set<string>;
  /** Rotational week-off cover: planned last, working only the days still short. */
  relief?: Set<string>;
  /** Max people per shift per day (ride-along trainees capped by drivers on shift). */
  cap?: Map<string, Map<string, number>>;
  /** Extra days (0-6) to plan BEFORE the Monday, following the same rhythm,
   *  so a plan can start mid-week (e.g. on Sunday the 15th). */
  leadDays?: number;
  /** Limits on how many people can be on a set of simultaneous shifts in a
   *  day (one car each): the planner avoids going over, but never leaves a
   *  slot empty to do so. */
  caps?: { shifts: string[]; max: number }[];
  /** Approved leave days per person. They are already in `unavailable`; listed
   *  separately so the weekly days off are not spent on a day of leave. */
  leave?: Map<string, Set<string>>;
}
export interface PlanResult {
  from: string; to: string;
  cells: Map<string, Map<string, RosterCell>>;
  coverage: { date: string; shift: string; need: number; have: number }[];
  /** Person-days needed vs. filled over the whole window. */
  needed: number; filled: number;
}

/** One candidate rhythm for a person: starting shift, phase (where their
 *  fortnight boundaries fall inside the window) and where the first week's
 *  off pair sits. The rest of the window follows mechanically. */
interface Option {
  cells: RosterCell[];
  /** Work days as [dayIndex, shiftIndex] pairs — the coverage delta. */
  work: [number, number][];
  shift: number; // the shift of the first FULL stint in the window
  hard: number; soft: number; keep: boolean;
}

function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HARD = 1_000_000, SHORT = 1000, OVER = 4, CHANGE = 40;
/** A weekly day off landing on a day of leave: worse than leaving one slot unfilled. */
const LEAVE_CLASH = 1500;
/** Each person over a fleet limit on a day: matters far more than plain
 *  over-staffing, far less than an empty slot. */
const CAP_OVER = 150;

/** Off-pair positions inside a stint (0-based day positions; the bridge is
 *  always days 12–13). Consecutive pairs keep every work run ≤ 6. */
/** The two days off are a fixed CONSECUTIVE weekday pair (Mon=0..Sun=6):
 *  Mon-Tue, Tue-Wed, … Sat-Sun. Defined by weekday so every Mon..Sun week always
 *  has exactly two contiguous days off — never split. The shift steps to the next
 *  in sequence every 14 days, on weekday w+2, right after the week off. */
const OFF_PAIRS = [0, 1, 2, 3, 4, 5];

/** True if a week holds a run of at least n consecutive non-work days. */
function hasConsecutiveOff(week: (RosterCell | undefined)[], n: number): boolean {
  let run = 0;
  for (const c of week) {
    if (!isWork(c)) { if (++run >= n) return true; }
    else run = 0;
  }
  return false;
}

export function planRoster(input: PlanInput): PlanResult {
  const rules = input.rules ?? DEFAULT_RULES;
  const shifts = input.shifts;
  const K = shifts.length;
  const lead = Math.min(6, Math.max(0, Math.floor(input.leadDays ?? 0)));
  const from = addDays(mondayOf(input.from), -lead);
  const D = lead + input.weeks * 7;
  const to = addDays(from, D - 1);
  const days = dayRange(from, to);
  const closed = input.closed ?? new Set<string>();
  const relief = input.relief ?? new Set<string>();
  // A cap (ride-along supervision) means people only work days a slot is
  // actually open — the whole group is planned like relief.
  const flex = !!input.cap;
  const mains = flex ? [] : input.people.filter((p) => !relief.has(p));
  const flexPeople = flex ? input.people : input.people.filter((p) => relief.has(p));
  const rotation = shifts.map((_, i) => i).filter((i) => (input.demand[shifts[i]!] ?? 0) > 0);
  const seq = rotation.length > 1 ? rotation : shifts.map((_, i) => i);

  const need = days.map((date) => shifts.map((s) => {
    if (closed.has(date)) return 0;
    const o = input.demandOverrides?.filter((x) => x.shift === s && x.from <= date && x.to >= date).pop();
    let n = o ? o.count : input.demand[s] ?? 0;
    const cap = input.cap?.get(date)?.get(s);
    if (cap !== undefined) n = Math.min(n, cap);
    return n;
  }));

  const base = input.existing;
  const out = new Map<string, Map<string, RosterCell>>(input.people.map((p) => [p, new Map()]));

  /* ---- per-person rule scoring over the whole window ---- */
  const hardOf = (p: string, cells: (RosterCell | undefined)[]): number => {
    const hist = base.get(p);
    const get = (date: string) => (date < from ? hist?.get(date) : cells[diffDays(date, from)]);
    let hard = 0;
    let prev: { i: number; shift: string } | null = null;
    let run = 0;
    for (let b = 1; b <= 21; b++) {
      const c = hist?.get(addDays(from, -b));
      if (isWork(c)) { if (!prev) prev = { i: -b, shift: c.shift }; if (run === b - 1) run = b; }
      else if (prev) break;
    }
    let ranOver = false;
    cells.forEach((c, i) => {
      if (!isWork(c)) { run = 0; return; }
      if (prev && restBetween(prev.shift, i - prev.i, c.shift) < rules.minRestHours) hard++;
      prev = { i, shift: c.shift };
      if (++run > rules.maxConsecutive && !ranOver) { hard++; ranOver = true; }
    });
    for (let w = lead; w + 6 < D; w += 7) {
      const week = cells.slice(w, w + 7);
      const off = week.filter((c) => !isWork(c)).length;
      const open = week.filter((c, d) => !closed.has(days[w + d]!) && !input.unavailable?.get(p)?.has(days[w + d]!)).length;
      if (off < rules.daysOff && open > 7 - rules.daysOff) hard++;
      else if (off >= rules.daysOff && open === 7 && !hasConsecutiveOff(week, rules.daysOff)) hard++;
    }
    hard += rotationBreaks(get, from, to, shifts, rules).length;
    for (const pin of input.pins ?? []) {
      if (pin.personId !== p) continue;
      cells.forEach((c, i) => {
        const date = days[i]!;
        if (!isWork(c) || date < pin.from || date > pin.to) return;
        if (pin.type === "shift" && c.shift !== pin.shift) hard++;
        if (pin.type === "avoid" && c.shift === pin.shift) hard++;
      });
    }
    return hard;
  };

  /** Build the cells of one (startShift, offWeekdayPair) rhythm. The two days
   *  off fall on weekdays w, w+1 EVERY week, so they are always consecutive.
   *  Stints start on the "anchor" weekday right after that pair, and the shift
   *  steps to the next in sequence every 14 days on that weekday, so every
   *  switch comes straight after the week off. The first switch is the first
   *  anchor day at least 14 days in (day 14 for Sat-Sun off, 16-20 otherwise). */
  const rhythm = (p: string, s: number, w: number): RosterCell[] => {
    const anchor = (w + 2) % 7;
    return days.map((date, i) => {
      if (closed.has(date)) return { kind: "holiday" };
      if (input.unavailable?.get(p)?.has(date)) return { kind: "off" };
      const j = i - lead; // day 0 is the planning Monday; lead-in days are negative
      const wd = ((j % 7) + 7) % 7;
      if (wd === w || wd === w + 1) return { kind: "off" };
      const k = Math.max(0, Math.floor((j - anchor) / STINT_DAYS));
      const idx = ((s + k) % K + K) % K;
      return { kind: "work", shift: shifts[idx]! };
    });
  };

  const optionsOf = (p: string): Option[] => {
    const hist = base.get(p);
    const baseCells = days.map((date) => hist?.get(date));
    const hasBase = input.mode === "repair" && baseCells.some(Boolean);
    // Recent history, for sharing shifts and weekends fairly.
    const worked = shifts.map(() => 0);
    let weekendsOff = 0;
    for (let b = 1; b <= 56; b++) {
      const date = addDays(from, -b);
      const c = hist?.get(date);
      if (isWork(c)) { const i = shifts.indexOf(c.shift); if (i >= 0) worked[i]!++; }
      else if (c && b <= 28 && weekdayIndex(date) >= 5) weekendsOff++;
    }
    const lastShift = mainShift(dayRange(addDays(from, -14), addDays(from, -1)).map((d) => hist?.get(d)));
    let running = false; // a rotation is already under way just before the window
    for (let b = 1; b <= 28 && !running; b++) running = isWork(hist?.get(addDays(from, -b)));

    const finish = (cells: RosterCell[], keep: boolean, clash = 0): Option => {
      const work: [number, number][] = [];
      cells.forEach((c, i) => { if (isWork(c)) work.push([i, shifts.indexOf(c.shift)]); });
      const main = mainShift(cells);
      const shift = main ? shifts.indexOf(main) : -1;
      let hard = hardOf(p, cells);
      let soft = 0;
      if (keep) {
        // What was already on file is excused for rule breaks it already had.
        const baseHard = hardOf(p, baseCells.map((c) => c ?? { kind: "off" as const }));
        if (!input.touched?.has(`${p}|${from}`)) hard = Math.max(0, hard - baseHard);
      } else {
        if (shift >= 0) soft += 0.4 * worked[shift]!;
        if (lastShift && shift === shifts.indexOf(lastShift) && seq.length > 1) soft += 2;
        const weekendOffs = cells.filter((c, i) => !isWork(c) && weekdayIndex(days[i]!) >= 5).length;
        soft += 1.5 * weekendsOff * weekendOffs;
        soft += LEAVE_CLASH * clash;
      }
      if (hasBase) soft += CHANGE * cells.filter((c, i) => baseCells[i] && !sameCell(c, baseCells[i])).length;
      return { cells, work, shift, hard, soft, keep };
    };

    const list: Option[] = [];
    if (hasBase) {
      // Keep what is on file; extend unwritten days along the current stint.
      const cells = extendExisting(p, baseCells, days, hist, shifts, rules, closed, input.unavailable);
      list.push(finish(cells, true));
    } else if (running) {
      // Nothing is being kept inside the window, but this rotation is already
      // running: carry it on (same days off, next shift every 14 days). Other
      // rhythms are only considered when carrying on would break a rule, for
      // example because of new leave or a manager request.
      const cont = finish(extendExisting(p, days.map(() => undefined), days, hist, shifts, rules, closed, input.unavailable), false);
      if (cont.hard === 0) return [cont];
      list.push(cont);
    }
    const starts = seq.length ? seq : shifts.map((_, i) => i);
    const leaveDays = input.leave?.get(p);
    // Every option offs the same consecutive weekday pair each week; split
    // days off are never offered.
    for (const s of starts) for (const w of OFF_PAIRS) {
      let clash = 0;
      if (leaveDays) days.forEach((date, i) => {
        const wd = (((i - lead) % 7) + 7) % 7;
        if ((wd === w || wd === w + 1) && leaveDays.has(date)) clash++;
      });
      list.push(finish(rhythm(p, s, w), false, clash));
    }
    // Repair must not churn a row that is already legal: leave it exactly as
    // it is and let relief cover any gap the new absence created.
    const keepOpt = list.find((o) => o.keep);
    if (input.mode === "repair" && keepOpt && keepOpt.hard === 0) return [keepOpt];
    return list;
  };

  /* ---- coverage bookkeeping (incremental) ---- */
  const have = days.map(() => shifts.map(() => 0));
  const gapCost = (d: number, s: number) => {
    const gap = need[d]![s]! - have[d]![s]!;
    return gap > 0 ? SHORT * gap * gap : OVER * gap * gap;
  };
  const capSets = (input.caps ?? [])
    .map((c) => ({ idx: c.shifts.map((s) => shifts.indexOf(s)).filter((i) => i >= 0), max: c.max }))
    .filter((c) => c.idx.length > 0);
  const capCost = (d: number) => {
    let cost = 0;
    for (const set of capSets) {
      const over = set.idx.reduce((sum, i) => sum + have[d]![i]!, 0) - set.max;
      if (over > 0) cost += CAP_OVER * over * over;
    }
    return cost;
  };
  let coverTotal = 0;
  for (let d = 0; d < D; d++) for (let s = 0; s < K; s++) coverTotal += gapCost(d, s);

  const put = (opt: Option, sign: 1 | -1) => {
    for (const [d, s] of opt.work) {
      if (s < 0) continue;
      coverTotal -= gapCost(d, s) + capCost(d);
      have[d]![s]! += sign;
      coverTotal += gapCost(d, s) + capCost(d);
    }
  };

  const settle = (people: string[], options: Option[][], rand: () => number, rounds: number) => {
    const pick = options.map(() => 0);
    options.forEach((list, i) => { pick[i] = 0; put(list[0]!, 1); });
    const own = (i: number, o: number) => options[i]![o]!.hard * HARD + options[i]![o]!.soft;
    const total = () => coverTotal + pick.reduce((a, o, i) => a + own(i, o), 0);
    const best = (i: number): number => {
      put(options[i]![pick[i]!]!, -1);
      let bestO = pick[i]!, bestC = Infinity;
      options[i]!.forEach((opt, o) => {
        put(opt, 1);
        const c = coverTotal + own(i, o);
        put(opt, -1);
        if (c < bestC - 1e-9) { bestC = c; bestO = o; }
      });
      put(options[i]![bestO]!, 1);
      return bestO;
    };
    const descend = () => {
      for (let sweep = 0; sweep < 40; sweep++) {
        let moved = false;
        for (let i = 0; i < options.length; i++) {
          const o = best(i);
          if (o !== pick[i]) { pick[i] = o; moved = true; }
        }
        if (!moved) break;
      }
    };
    const order = options.map((_, i) => i).sort((a, b) => options[a]!.filter((o) => !o.hard).length - options[b]!.filter((o) => !o.hard).length);
    if (input.mode === "fresh") for (const i of order) pick[i] = best(i);
    descend();
    for (let r = 0; r < rounds && options.length > 1; r++) {
      const saved = [...pick], cost = total();
      for (let k = 0; k < Math.max(2, Math.ceil(options.length / 5)); k++) {
        const i = Math.floor(rand() * options.length);
        const ok = options[i]!.map((o, n) => (o.hard ? -1 : n)).filter((n) => n >= 0);
        if (!ok.length) continue;
        put(options[i]![pick[i]!]!, -1);
        pick[i] = ok[Math.floor(rand() * ok.length)]!;
        put(options[i]![pick[i]!]!, 1);
      }
      descend();
      if (total() >= cost - 1e-9) {
        pick.forEach((o, i) => put(options[i]![o]!, -1));
        saved.forEach((o, i) => { pick[i] = o; put(options[i]![o]!, 1); });
      }
    }
    people.forEach((p, i) => {
      options[i]![pick[i]!]!.cells.forEach((c, d) => out.get(p)!.set(days[d]!, c));
    });
  };

  /* ---- main group ---- */
  const rand = rng(`${from}|${input.people.length}|${shifts.join()}`);
  if (mains.length) {
    const mainOptions = mains.map(optionsOf);
    settle(mains, mainOptions, rand, input.mode === "fresh" ? 14 : 4);
  }

  /* ---- flex people (relief cover, capped groups): same rhythm, but they
     only actually work the days a slot is still open ---- */
  for (const p of flexPeople) {
    const baseCells = days.map((date) => base.get(p)?.get(date));
    const opts = optionsOf(p);
    // Repair keeps what is on file: it already covered the demand, so the
    // minimal change is to leave it — unless a new leave made it rule-breaking.
    const keep = opts.find((o) => o.keep);
    let bestOpt: Option | null = null, bestGain = -Infinity;
    if (input.mode === "repair" && keep && keep.hard === 0) {
      bestOpt = keep;
    } else {
      for (const opt of opts) {
        if (opt.hard) continue;
        let gain = 0;
        for (const [d, s] of opt.work) {
          if (s < 0) continue;
          gain += have[d]![s]! < need[d]![s]! ? SHORT : -OVER;
        }
        gain -= opt.soft;
        if (gain > bestGain) { bestGain = gain; bestOpt = opt; }
      }
      if (!bestOpt) bestOpt = keep ?? opts[0] ?? null;
    }
    if (bestOpt) {
      const cells = bestOpt.cells.map((c, i) => {
        if (!isWork(c)) return c;
        const s = shifts.indexOf(c.shift);
        const locked = input.mode === "repair" && !!baseCells[i];
        if (!locked && s >= 0 && have[i]![s]! >= need[i]![s]!) return { kind: "off" as const };
        return c;
      });
      cells.forEach((c, i) => {
        out.get(p)!.set(days[i]!, c);
        if (isWork(c)) { const s = shifts.indexOf(c.shift); if (s >= 0) have[i]![s]!++; }
      });
    }
  }

  const coverage: PlanResult["coverage"] = [];
  let needed = 0, filled = 0;
  days.forEach((date, d) => shifts.forEach((s, k) => {
    coverage.push({ date, shift: s, need: need[d]![k]!, have: have[d]![k]! });
    needed += need[d]![k]!; filled += Math.min(need[d]![k]!, have[d]![k]!);
  }));
  return { from, to, cells: out, coverage, needed, filled };
}

/** Carry a roster on: days being kept stay verbatim (closed/leave days
 *  adjusted) and every unwritten day follows the rhythm already running: the
 *  same consecutive days off each week, and the next shift in sequence every
 *  14 days, counted from the first anchor day (the weekday right after the
 *  days off) of the stint in progress. */
function extendExisting(
  p: string,
  baseCells: (RosterCell | undefined)[],
  days: string[],
  hist: Map<string, RosterCell> | undefined,
  shifts: string[],
  rules: PlanRules,
  closed: Set<string>,
  unavailable?: Map<string, Set<string>>
): RosterCell[] {
  void rules;
  const K = shifts.length;
  const first = days[0]!;
  // What is known: history before the window plus whatever is kept inside it.
  const all = new Map<string, RosterCell>();
  for (const [date, c] of hist ?? []) if (date < first) all.set(date, c);
  baseCells.forEach((c, i) => { if (c) all.set(days[i]!, c); });

  // The consecutive off weekday pair, read from what is on file.
  const offWd = new Array<number>(7).fill(0);
  for (const [date, c] of all) if (c.kind === "off") offWd[weekdayIndex(date)]!++;
  let w = 5, bestScore = 0;
  for (let cand = 0; cand <= 5; cand++) {
    const score = offWd[cand]! + offWd[cand + 1]!;
    if (score > bestScore) { bestScore = score; w = cand; }
  }
  const anchor = (w + 2) % 7;
  const anchorOnOrAfter = (date: string) => {
    let d = date;
    while (weekdayIndex(d) !== anchor) d = addDays(d, 1);
    return d;
  };

  // The stint in progress: the shift last worked and the anchor day it counts from.
  let lastWork: { date: string; shift: string } | null = null;
  let stintStart: string | null = null;
  for (let d = addDays(first, -28); d < first; d = addDays(d, 1)) {
    const c = all.get(d);
    if (!isWork(c)) continue;
    if (!lastWork || c.shift !== lastWork.shift) stintStart = anchorOnOrAfter(d);
    lastWork = { date: d, shift: c.shift };
  }
  return days.map((date, i) => {
    const b = baseCells[i];
    if (closed.has(date)) return b && !isWork(b) ? b : { kind: "holiday" };
    if (unavailable?.get(p)?.has(date)) return b && !isWork(b) ? b : { kind: "off" };
    if (b) {
      if (isWork(b)) {
        if (!lastWork || b.shift !== lastWork.shift) stintStart = anchorOnOrAfter(date);
        lastWork = { date, shift: b.shift };
      }
      return b;
    }
    const wd = weekdayIndex(date);
    if (wd === w || wd === w + 1) return { kind: "off" };
    if (!lastWork || !stintStart || !K) return { kind: "off" };
    const stintNo = Math.max(0, Math.floor(diffDays(date, stintStart) / STINT_DAYS));
    const idx = (Math.max(0, shiftIndex(shifts, lastWork.shift)) + stintNo) % K;
    return { kind: "work", shift: shifts[idx]! };
  });
}

/** People a group can put on the road each day once everyone has their days off. */
export const dailyCapacity = (people: number, rules: PlanRules = DEFAULT_RULES) => Math.floor((people * (7 - rules.daysOff)) / 7);

/** A starting demand when none has been saved: everyone not on a day off, spread evenly over the shifts. */
export function suggestDemand(people: number, shifts: string[], rules: PlanRules = DEFAULT_RULES): Record<string, number> {
  const each = shifts.length ? Math.floor(dailyCapacity(people, rules) / shifts.length) : 0;
  return Object.fromEntries(shifts.map((s) => [s, each]));
}