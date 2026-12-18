import { AiAnalystError, chatJson } from "./ai-analyst";
import type { IProject, RosterPlanSettings } from "./models";
import { saveRosterSettings } from "./roster-store";

/** Turns a manager's plain-English change request into the same standing
 *  requests the planner already understands (pins + demand overrides), then a
 *  repair run produces the edited plan. The model never writes dates, ids or
 *  shifts directly to the database: everything it returns is resolved against
 *  the real people/groups/shifts and clamped to the requested window here. */

export interface AiRosterPerson { id: string; name: string; currentShift?: string; relief: boolean }
export interface AiRosterGroup { key: string; shifts: string[]; rideAlong: boolean; people: AiRosterPerson[] }
export interface AiRosterContext { from: string; to: string; groups: AiRosterGroup[] }

export type RosterChangeType = "off" | "shift" | "avoid" | "demand";

export interface RosterChange {
  type: RosterChangeType;
  group: string;
  employeeId?: string;
  employeeName?: string;
  shift?: string;
  from: string;
  to: string;
  count?: number;
  note?: string;
}

export interface RosterInterpretation {
  understood: string;
  changes: RosterChange[];
  unsupported: string[];
  model: string;
}

const SYSTEM = `You convert a manager's plain-English shift-roster request into structured changes for JSAN OpsDesk.

The roster rules in force: one 14-day stint on a single shift, then the NEXT shift in sequence (S1→S2→…→S1), with the two days off bridging every switch. Every person gets 2 days off per week and at least 12 hours between shifts. Do not propose anything that breaks those rules; if the request would, still encode the closest legal change and mention the concern in "understood".

SUPPORTED CHANGE TYPES
- "off": the person cannot work at all between from and to (leave, training, personal).
- "shift": the person must work only that shift between from and to. Use only when they should hold that shift for the whole range; a permanent move should still be expressed for this window only.
- "avoid": keep the person off that shift between from and to.
- "demand": change how many people a group needs on one shift between from and to. Requires group, shift, count.

RULES FOR YOUR OUTPUT
- Use ONLY people ids, group keys and shift timings that appear in the supplied JSON. Never invent them.
- Dates must be YYYY-MM-DD inside the requested window. from <= to.
- A one-day request is that single date for both from and to.
- Swaps of two people between two shifts on specific dates are NOT supported; say so in "unsupported" and emit no change for that part.
- If a name matches nobody, list it in "unsupported" rather than guessing.
- "count" is an integer 0-500; 0 closes that shift.

OUTPUT one JSON object, nothing else, no markdown:
{
  "understood": "one or two sentences restating what will change",
  "changes": [
    {"type":"off","employeeId":"...","from":"YYYY-MM-DD","to":"YYYY-MM-DD","note":"optional"},
    {"type":"shift","employeeId":"...","shift":"08:00-17:00","from":"...","to":"..."},
    {"type":"avoid","employeeId":"...","shift":"23:00-08:00","from":"...","to":"..."},
    {"type":"demand","group":"Driver · Cohort 1","shift":"11:00-20:00","count":6,"from":"...","to":"..."}
  ],
  "unsupported": ["parts of the request that could not be encoded"]
}
Every change may carry a short "note".`;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const asDate = (v: unknown): string | null => (typeof v === "string" && DATE_RE.test(v) ? v : null);

/** "S2", "11:00" or the exact timing all resolve to one of the group's shifts. */
function resolveShift(raw: unknown, shifts: string[]): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const t = raw.trim();
  if (shifts.includes(t)) return t;
  const s = t.match(/^S(\d{1,2})$/i);
  if (s) return shifts[Number(s[1]) - 1];
  const start = t.match(/^(\d{1,2}):(\d{2})$/);
  if (start) {
    const label = `${start[1]!.padStart(2, "0")}:${start[2]}`;
    return shifts.find((x) => x.startsWith(label));
  }
  return shifts.find((x) => x.startsWith(t.slice(0, 5)));
}

export async function interpretRosterChanges(
  text: string,
  ctx: AiRosterContext
): Promise<RosterInterpretation> {
  const parsed = await chatJson(
    "JSAN OpsDesk Roster",
    [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: `ROSTER (JSON):\n${JSON.stringify(ctx)}\n\nREQUEST: ${text}`,
      },
    ],
    2500
  );

  const understood = typeof parsed.understood === "string" && parsed.understood.trim()
    ? parsed.understood.trim().slice(0, 400)
    : "";
  if (!understood) throw new AiAnalystError("The assistant returned no explanation of the change.");

  const unsupported: string[] = Array.isArray(parsed.unsupported)
    ? parsed.unsupported.filter((s): s is string => typeof s === "string" && !!s.trim()).map((s) => s.slice(0, 200)).slice(0, 10)
    : [];

  const groups = new Map(ctx.groups.map((g) => [g.key, g]));
  const people = new Map<string, { group: AiRosterGroup; person: AiRosterPerson }>();
  for (const g of ctx.groups) {
    for (const p of g.people) people.set(p.id, { group: g, person: p });
  }
  const byName = new Map<string, { group: AiRosterGroup; person: AiRosterPerson }>();
  for (const g of ctx.groups) {
    for (const p of g.people) {
      const k = p.name.toLowerCase();
      if (!byName.has(k)) byName.set(k, { group: g, person: p });
    }
  }

  const changes: RosterChange[] = [];
  const seen = new Set<string>();
  const rawChanges = Array.isArray(parsed.changes) ? parsed.changes : [];

  for (const raw of rawChanges.slice(0, 40)) {
    if (!raw || typeof raw !== "object") continue;
    const c = raw as Record<string, unknown>;
    const type = c.type;
    if (type !== "off" && type !== "shift" && type !== "avoid" && type !== "demand") continue;

    // Group: explicit key, else the group the named person belongs to.
    let group = typeof c.group === "string" ? groups.get(c.group) : undefined;
    let person: AiRosterPerson | undefined;
    if (typeof c.employeeId === "string") person = people.get(c.employeeId)?.person;
    if (!person && typeof c.employeeName === "string") person = byName.get(c.employeeName.toLowerCase())?.person;
    if (!person && typeof c.name === "string") person = byName.get(c.name.toLowerCase())?.person;

    if (type !== "demand") {
      if (!person) {
        const label = typeof c.employeeName === "string" ? c.employeeName : typeof c.name === "string" ? c.name : "that person";
        unsupported.push(`Couldn't find ${label} on this roster`);
        continue;
      }
      const owner = people.get(person.id)!;
      if (group && group.key !== owner.group.key) {
        unsupported.push(`${person.name} is not in ${group.key}`);
        continue;
      }
      group = owner.group;
    }
    if (!group) {
      unsupported.push(`Couldn't tell which group "${String(c.group ?? "")}" refers to`);
      continue;
    }

    let shift: string | undefined;
    if (type !== "off") {
      shift = resolveShift(c.shift, group.shifts);
      if (!shift) {
        unsupported.push(`"${String(c.shift ?? "")}" is not a shift in ${group.key}`);
        continue;
      }
    }

    const rawFrom = asDate(c.from);
    const rawTo = asDate(c.to) ?? rawFrom;
    if (!rawFrom || !rawTo) {
      unsupported.push(`A change for ${person?.name ?? group.key} had no start date`);
      continue;
    }
    let from = rawFrom;
    let to = rawTo;
    if (to < from) [from, to] = [to, from];
    // Clamp into the window instead of rejecting the whole request.
    const start = from < ctx.from ? ctx.from : from;
    const end = to > ctx.to ? ctx.to : to;
    if (end < ctx.from || start > ctx.to) {
      unsupported.push(`The dates for ${person?.name ?? group.key} fall outside ${ctx.from} – ${ctx.to}`);
      continue;
    }

    let count: number | undefined;
    if (type === "demand") {
      const n = typeof c.count === "number" ? c.count : Number(c.count);
      if (!Number.isFinite(n) || n < 0 || n > 500) {
        unsupported.push(`The headcount for ${group.key} ${shift} was not a sensible number`);
        continue;
      }
      count = Math.round(n);
    }

    const change: RosterChange = {
      type, group: group.key, from: start, to: end,
      ...(person ? { employeeId: person.id, employeeName: person.name } : {}),
      ...(shift ? { shift } : {}),
      ...(count !== undefined ? { count } : {}),
      ...(typeof c.note === "string" && c.note.trim() ? { note: c.note.trim().slice(0, 200) } : {}),
    };
    const key = [change.type, change.employeeId ?? "", change.group, change.shift ?? "", change.from, change.to, change.count ?? ""].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    changes.push(change);
  }

  return { understood, changes, unsupported, model: "qwen/qwen3.7-flash" };
}

export interface AppliedRosterChange extends RosterChange { id: string; label: string }

/** Store the changes as standing requests on the project. Returns the groups
 *  that need re-planning. */
export async function applyRosterChanges(
  project: IProject,
  changes: RosterChange[],
  actorName: string
): Promise<{ settings: RosterPlanSettings; groups: string[]; applied: AppliedRosterChange[] }> {
  const cur: RosterPlanSettings = JSON.parse(JSON.stringify(project.rosterPlan ?? {}));
  const pins = [...(cur.pins ?? [])];
  const overrides = [...(cur.demandOverrides ?? [])];
  const groups = new Set<string>();
  const applied: AppliedRosterChange[] = [];
  const stamp = Date.now().toString(36);
  const at = new Date().toISOString();

  changes.forEach((c, i) => {
    const id = `cr-${stamp}-${i}`;
    const note = c.note ?? "Requested in plain English";
    if (c.type === "demand") {
      const exists = overrides.some((o) => o.group === c.group && o.shift === c.shift && o.from === c.from && o.to === c.to && o.count === c.count);
      if (!exists) {
        overrides.push({ id, group: c.group, shift: c.shift!, from: c.from, to: c.to, count: c.count ?? 0, note });
      }
      applied.push({ ...c, id, label: `${c.group} · ${c.shift} needs ${c.count} (${c.from} → ${c.to})` });
    } else {
      const exists = pins.some((p) => p.type === c.type && p.employeeId === c.employeeId && p.from === c.from && p.to === c.to && p.shift === c.shift);
      if (!exists) {
        pins.push({
          id, type: c.type as "off" | "shift" | "avoid", employeeId: c.employeeId!,
          from: c.from, to: c.to, ...(c.shift ? { shift: c.shift } : {}),
          note, by: actorName, at,
        });
      }
      const what = c.type === "off" ? "off" : `${c.type === "avoid" ? "avoid " : ""}${c.shift}`;
      applied.push({ ...c, id, label: `${c.employeeName ?? c.employeeId} · ${what} (${c.from} → ${c.to})` });
    }
    groups.add(c.group);
  });

  const settings = await saveRosterSettings(project, { ...cur, pins, demandOverrides: overrides }, actorName);
  return { settings, groups: [...groups], applied };
}
