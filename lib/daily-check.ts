import { Types, type HydratedDocument } from "mongoose";
import { Attendance, Employee, Project, type IProject } from "./models";
import { encryptSecret, decryptSecret } from "./crypto";
import { deriveAttendanceStatus, parseHHMM, parseShiftRange } from "./shift";
import { addDays } from "./compliance";
import { syncTeamShiftsFromAttendance } from "./team-shift-sync";
import { logAudit } from "./audit";

/** Auto attendance from "Daily check", the Google Apps Script app the team
 *  leads mark attendance in. It has no public API, so this speaks the same RPC
 *  its own page uses (google.script.run -> POST /callback); see
 *  docs/daily-check-api.md. Only what a team lead marked (present / absent)
 *  and the schedule's days off are written. A mark typed in OpsDesk is never
 *  overwritten, and editing an auto mark by hand turns it into a manual one. */

export const DAILY_CHECK = "daily-check";
const URL_RE = /^https:\/\/script\.google\.com\/(?:a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/;
export const isDailyCheckUrl = (u: string) => URL_RE.test(u);

export class DailyCheckError extends Error {}

async function call<T>(execUrl: string, fn: string, args: unknown[]): Promise<T> {
  if (!isDailyCheckUrl(execUrl)) throw new DailyCheckError("The Daily check link must be a script.google.com .../exec URL");
  let text: string;
  try {
    const res = await fetch(execUrl.replace(/\/exec$/, "/callback"), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "X-Same-Domain": "1" },
      body: "request=" + encodeURIComponent(JSON.stringify([fn, JSON.stringify(args), null, [0], null, null, 1, 0])),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) throw new DailyCheckError(`Daily check answered HTTP ${res.status}`);
    text = await res.text();
  } catch (err) {
    if (err instanceof DailyCheckError) throw err;
    throw new DailyCheckError(`Could not reach Daily check: ${(err as Error).message}`);
  }
  // Body: )]}'\n[["op.exec",[0,"<json>"]],...]  or  [["op.exec",null,[1,...],"Error: msg",...]],...]
  let exec: unknown[] | undefined;
  try { exec = (JSON.parse(text.slice(text.indexOf("\n"))) as unknown[][]).find((e) => e[0] === "op.exec"); } catch { /* below */ }
  if (!exec) throw new DailyCheckError("Daily check sent back something unreadable");
  const ok = exec[1] as [number, string] | null;
  if (ok && ok[0] === 0) return JSON.parse(ok[1]) as T;
  const msg = Array.isArray(exec[2]) ? String(exec[2][2] ?? "") : "";
  throw new DailyCheckError(msg.replace(/^(Exception|Error|ScriptError):\s*/i, "") || "Daily check refused the request");
}

/** Signs in once to prove the link, LDAP and PIN work; returns the session token. */
export async function dailyCheckLogin(url: string, ldap: string, pin: string): Promise<{ token: string; name: string }> {
  return call(url, "adminLogin", [pin, ldap.trim().toLowerCase()]);
}

/* ------------------------------ name matching ------------------------------ */

const STOP = new Set(["de", "del", "la", "las", "los", "y", "da", "do", "dos", "van", "von"]);
const FOLD: Record<string, string> = {
  "\u0142": "l", "\u00f8": "o", "\u00df": "ss", "\u00e6": "ae", "\u0153": "oe", "\u0111": "d",
};

/** "Salvatore Sambito (Alex)" -> ["salvatore","sambito"]; accents, case and
 *  word order stop mattering. */
export function nameTokens(name: string): string[] {
  return name.toLowerCase().replace(/[\u0142\u00f8\u00df\u00e6\u0153\u0111]/g, (c) => FOLD[c]!)
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\(.*?\)/g, " ")
    .split(/[^a-z]+/).filter((t) => t && !STOP.has(t));
}

/** Same word, or one typo apart (Carmona/Carmonas, Hernandez/Fernandez) once a word is long enough to tell. */
function close(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** LDAP first. Otherwise by name: every word of the shorter name must be in
 *  the longer one (one may be missing once it has 4+ words), and the best
 *  match must be unique. Someone with a clearly different LDAP is never
 *  matched on name alone. */
export function matchPerson<E extends { name: string; ldap?: string | null }>(
  person: { ldap: string; name: string }, emps: E[]
): { emp: E; by: "ldap" | "name" } | null {
  const ldap = person.ldap.trim().toLowerCase();
  const exact = emps.find((e) => e.ldap?.trim().toLowerCase() === ldap);
  if (exact) return { emp: exact, by: "ldap" };
  const a = nameTokens(person.name);
  let best: E | null = null, bestScore = 0, tie = false;
  for (const e of emps) {
    if (e.ldap && !close(e.ldap.trim().toLowerCase(), ldap)) continue;
    const b = nameTokens(e.name);
    const hits = a.filter((t) => b.some((u) => close(t, u))).length;
    const short = Math.min(a.length, b.length);
    if (hits < 2 || hits < short - (short >= 4 ? 1 : 0)) continue;
    const score = hits / Math.max(a.length, b.length);
    if (score > bestScore) { best = e; bestScore = score; tie = false; } else if (score === bestScore) tie = true;
  }
  return best && !tie ? { emp: best, by: "name" } : null;
}

/* ---------------------------------- sync ---------------------------------- */

/** Everything `adminExport` returns per person per day. The app never used all
 *  of it before; the whole row is kept on the attendance entry as `dailyCheck`
 *  so nothing the leads recorded is lost. */
export interface DcDay {
  date: string; ldap: string; name: string; cohort?: string;
  /** Team lead's mark: "present" | "absent" | "". */
  att: string; attTime: string; attNote: string; attBy: string; attMarkedAt?: string;
  /** Chronomaster clock-in, Alertmeter photo and its completion time. */
  chronoAt: string; photoAt: string; alertDoneAt?: string;
  /** Alertmeter result (passed | failed), breathalyzer result (negative | positive). */
  result: string; breathResult: string; breathAt?: string; breathBy?: string;
  shiftStart?: string; minutes?: number | null; early?: boolean;
  photoId?: string; breathPhotoId?: string; uploads?: number; isDepot?: boolean;
  dup?: string; hash?: string; key?: string;
}
interface DcExport {
  days: DcDay[]; offs: string[]; shifts: Record<string, string>;
  groups: { members: { ldap: string; name: string }[] }[];
}
/** One day from `adminDay`, used for the richer per-day shift records (end
 *  time, holiday/public-holiday/overtime/week-off flags) and the depot list. */
interface DcAdminDay {
  date: string; today: string; holiday: string;
  shifts: Record<string, { start: string; end: string; off: boolean; hol?: boolean; pub?: boolean; ot?: boolean }>;
  depots: { ldap: string; name: string; cohort?: string; shift: { start: string; end: string; off: boolean } }[];
}

export interface SyncResult {
  from: string; to: string; written: number; keptManual: number; ldapsFilled: number; unmatched: string[];
}

/** Pulls the last `days` days (today included) and writes them. Throws
 *  DailyCheckError when Daily check can't be read; the caller records it. */
export async function syncDailyCheck(project: HydratedDocument<IProject>, days = 2): Promise<SyncResult> {
  const cfg = project.attendanceSync;
  if (!cfg?.url || !cfg.ldap || !cfg.pinEnc) throw new DailyCheckError("Daily check isn't set up: add the link, LDAP and PIN in Settings");
  const url = cfg.url;
  const ldap = cfg.ldap;
  const pinEnc = cfg.pinEnc;
  // Their dates are Madrid dates; UTC would lag an hour or two around midnight.
  const to = new Intl.DateTimeFormat("en-CA", { timeZone: project.timezone || "Europe/Madrid" }).format(new Date());
  const from = addDays(to, -(days - 1));

  // Reuse the session; their app logs every sign-in, so don't sign in per pull.
  let token = cfg.tokenEnc ? decryptSecret(cfg.tokenEnc) : "";
  const exportRange = async (t: string) => call<DcExport>(url, "adminExport", [t, from, to]);
  const signIn = async () => {
    token = (await dailyCheckLogin(url, ldap, decryptSecret(pinEnc))).token;
    await Project.updateOne({ _id: project._id }, { $set: { "attendanceSync.tokenEnc": encryptSecret(token) } });
  };
  let data: DcExport;
  try {
    if (!token) throw new DailyCheckError("session has expired");
    data = await exportRange(token);
  } catch (err) {
    if (!(err instanceof DailyCheckError) || !/session has expired/i.test(err.message)) throw err;
    await signIn();
    data = await exportRange(token);
  }
  // Today's richer record: the depot roster (not in adminExport's groups) and
  // each shift's end time / holiday / public-holiday / overtime / week-off flags.
  let day: DcAdminDay | null = null;
  const readDay = async (t: string) => call<DcAdminDay>(url, "adminDay", [t, to]);
  try {
    day = await readDay(token);
  } catch (err) {
    if (err instanceof DailyCheckError && /session has expired/i.test(err.message)) {
      try { await signIn(); day = await readDay(token); } catch { day = null; }
    } else day = null;
  }

  // Everyone Daily check knows about, by LDAP (driver groups + depot list + anyone with a mark).
  const people = new Map<string, string>();
  for (const g of data.groups ?? []) for (const m of g.members) people.set(m.ldap, m.name);
  for (const d of data.days ?? []) if (!people.has(d.ldap)) people.set(d.ldap, d.name);
  for (const d of day?.depots ?? []) if (!people.has(d.ldap)) people.set(d.ldap, d.name);

  const emps = await Employee.find({ projectId: project._id, status: "active" });
  const empOf = new Map<string, (typeof emps)[number]>();
  const unmatched: string[] = [];
  let ldapsFilled = 0;
  for (const [ldap, name] of people) {
    const m = matchPerson({ ldap, name }, emps);
    if (!m) { unmatched.push(`${name} (${ldap})`); continue; }
    empOf.set(ldap, m.emp);
    // Matched on name and the roster has no LDAP yet: fill it in so next time it's exact.
    if (m.by === "name" && !m.emp.ldap) { m.emp.ldap = ldap; await m.emp.save(); ldapsFilled++; }
  }

  // What to write, per person per day: a team lead's mark wins; else a clock-in
  // on a scheduled day (the lead just hasn't pressed Present yet); else a day off.
  type Mark = {
    status: string; checkIn?: string; alertMeter?: "pass" | "fail"; breathalyzerValue?: number;
    notes: string; shift?: string; dailyCheck?: DcDay;
  };
  const marks = new Map<string, { empId: string; date: string; mark: Mark }>();
  for (const d of data.days ?? []) {
    const e = empOf.get(d.ldap);
    if (!e || d.date > to) continue;
    // That day's shift from Daily check when it has one (shift swaps and the
    // depot rota's own hours), else the roster's. adminDay has the end time and
    // off/holiday flags; adminExport only has the start.
    const dcShift = d.date === to ? day?.shifts?.[d.ldap] : undefined;
    const start = (dcShift && !dcShift.off ? dcShift.start : "") || data.shifts?.[`${d.date}|${d.ldap}`] || d.shiftStart;
    const end = dcShift && !dcShift.off ? dcShift.end : "";
    const shift = start ? `${start}-${end || start}` : e.shiftTiming;
    const startH = parseShiftRange(shift)?.startHour;
    // Only a time from 3h before to 4h after the start counts as the arrival:
    // Chronomaster also logs other moments (06:42 on a 23:00 shift is the night
    // before), and a lead marking late saves the marking moment (18:20 for 08:00).
    const arrival = (raw: string | undefined) => {
      const t = raw && /^\d{1,2}:\d{2}$/.test(raw) ? raw.padStart(5, "0") : undefined;
      const h = parseHHMM(t);
      if (!t || h === null) return undefined;
      if (startH == null) return t;
      const off = h - startH, wrapped = off > 12 ? off - 24 : off < -12 ? off + 24 : off;
      return wrapped >= -3 && wrapped <= 4 ? t : undefined;
    };
    // Real clock-in first, then the alertmeter photo, then whatever time the lead typed (usually just the shift start).
    const [checkIn, inFrom] = arrival(d.chronoAt) ? [arrival(d.chronoAt), "Chronomaster clock-in"]
      : arrival(d.photoAt) ? [arrival(d.photoAt), "alertmeter photo"]
      : arrival(d.attTime) ? [arrival(d.attTime), "time the lead entered"] : [undefined, ""];

    let lead: string;
    if (d.att === "present" || d.att === "absent") lead = `${d.att === "absent" ? "Absent" : "Present"} per Daily check${d.attBy ? ` (${d.attBy})` : ""}`;
    else if (start && checkIn && inFrom !== "time the lead entered") lead = "Clocked in, not marked by the team lead yet";
    else continue; // no mark and no believable clock-in on a scheduled day
    const status = d.att === "absent" ? "absent" : deriveAttendanceStatus(shift, checkIn, undefined) ?? "present";
    // Keep the useful bits of the row in the note as well as the raw record, so
    // the Attendance page reads like Daily check without opening the JSON.
    const notes = [
      lead,
      status !== "absent" && checkIn ? `in from ${inFrom}` : "",
      d.attNote,
      d.alertDoneAt ? `Alertmeter done ${d.alertDoneAt}` : "",
      d.result === "failed" ? "Alertmeter failed" : "",
      d.early ? "Alertmeter photo more than 30 min early" : "",
      (d.uploads ?? 0) > 1 ? `${d.uploads} Alertmeter photos` : "",
      d.dup ? "Duplicate Alertmeter photo" : "",
      d.breathAt ? `Breathalyzer ${d.breathAt}${d.breathBy ? ` (${d.breathBy})` : ""}` : "",
      d.breathResult === "positive" ? "Breathalyzer positive" : "",
    ].filter(Boolean).join(" - ");
    marks.set(`${e.id}|${d.date}`, {
      empId: e.id, date: d.date,
      mark: {
        status, notes: notes.slice(0, 300), shift: e.shiftTiming, dailyCheck: d,
        ...(status !== "absent" ? {
          checkIn,
          alertMeter: d.result === "passed" ? "pass" as const : d.result === "failed" ? "fail" as const : undefined,
          breathalyzerValue: d.breathResult === "negative" ? 0 : undefined,
        } : {}),
      },
    });
  }
  for (const key of data.offs ?? []) {
    const [date, ldap] = key.split("|");
    const e = ldap ? empOf.get(ldap) : undefined;
    if (!e || !date || date > to || marks.has(`${e.id}|${date}`)) continue;
    marks.set(`${e.id}|${date}`, { empId: e.id, date, mark: { status: "week_off", notes: "Day off per Daily check", shift: e.shiftTiming } });
  }

  const existing = await Attendance.find({ projectId: project._id, date: { $gte: from, $lte: to } })
    .select("employeeId date source status checkIn notes alertMeter breathalyzerValue dailyCheck").lean();
  const have = new Map(existing.map((a) => [`${a.employeeId}|${a.date}`, a]));
  const sameDc = (a: unknown, b: unknown) => (a === undefined ? b === undefined : !!b && JSON.stringify(a) === JSON.stringify(b));
  let keptManual = 0;
  const ops = [];
  const byDate = new Map<string, { employeeId: string; status: string; checkIn?: string }[]>();
  for (const [key, { empId, date, mark }] of marks) {
    const cur = have.get(key);
    if (cur && cur.source !== DAILY_CHECK) { keptManual++; continue; }
    if (cur && cur.status === mark.status && cur.checkIn === mark.checkIn && cur.notes === mark.notes
      && cur.alertMeter === mark.alertMeter && cur.breathalyzerValue === mark.breathalyzerValue
      && sameDc(cur.dailyCheck, mark.dailyCheck)) continue;
    const values: Record<string, unknown> = {
      ...mark, source: DAILY_CHECK, approvalStatus: "approved", approvedAt: new Date(),
      checkOut: undefined, breakMinutes: undefined, trainingMinutes: undefined, otherMinutes: undefined,
      fullDayTraining: undefined, productiveHours: undefined, shiftHours: undefined,
      markedBy: undefined, approvedBy: undefined, rejectionNote: undefined,
    };
    const $set: Record<string, unknown> = {}, $unset: Record<string, ""> = {};
    for (const [k, v] of Object.entries(values)) if (v === undefined) $unset[k] = ""; else $set[k] = v;
    ops.push({
      updateOne: {
        filter: { projectId: project._id, employeeId: new Types.ObjectId(empId), date },
        update: { $set, $unset }, upsert: true,
      },
    });
    byDate.set(date, [...(byDate.get(date) ?? []), { employeeId: empId, status: mark.status, checkIn: mark.checkIn }]);
  }
  if (ops.length) await Attendance.bulkWrite(ops, { ordered: false });
  for (const [date, entries] of byDate) await syncTeamShiftsFromAttendance(project._id, date, entries);

  const result = { from, to, written: ops.length, keptManual, ldapsFilled, unmatched };
  if (ops.length || ldapsFilled) {
    await logAudit({
      projectId: project._id, actorName: "Daily check sync", actorRole: "SYSTEM",
      action: "attendance.sync", entity: "attendance",
      summary: `Auto attendance ${from} to ${to}: ${ops.length} mark(s) from Daily check`
        + (ldapsFilled ? `, ${ldapsFilled} LDAP(s) filled on the roster` : "")
        + (keptManual ? `, ${keptManual} manual mark(s) left as they were` : ""),
      meta: { ...result },
    });
  }
  return result;
}

/** Runs a sync and records how it went on the project, so Settings can show it.
 *  `minGapMs` makes concurrent page loads share one pull instead of each running their own. */
export async function runDailyCheck(projectId: Types.ObjectId, opts: { days?: number; minGapMs?: number } = {}) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - (opts.minGapMs ?? 0));
  // Atomic claim: only one caller per gap gets to run.
  const project = await Project.findOneAndUpdate(
    { _id: projectId, ...(opts.minGapMs ? { $or: [{ "attendanceSync.lastRunAt": { $lt: cutoff } }, { "attendanceSync.lastRunAt": null }] } : {}) },
    { $set: { "attendanceSync.lastRunAt": now } },
    { returnDocument: "after" }
  );
  if (!project) return { skipped: true as const };
  try {
    const result = await syncDailyCheck(project, opts.days);
    await Project.updateOne({ _id: projectId }, {
      $set: { "attendanceSync.lastResult": result }, $unset: { "attendanceSync.lastError": "" },
    });
    return { skipped: false as const, ...result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await Project.updateOne({ _id: projectId }, { $set: { "attendanceSync.lastError": message } });
    throw err instanceof DailyCheckError ? err : new DailyCheckError(message);
  }
}
