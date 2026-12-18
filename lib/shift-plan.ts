import { chatJson } from "./ai-analyst";

/** Auto-assign: teams come from the people rostered on a shift that day, not
 *  from cars. Plain-English conditions are turned by AI into the small rule
 *  set below — the AI never builds the plan itself, so it can't invent people
 *  or shifts, and anything it can't map is reported back, not guessed. */

/** Someone available to work `shift` on the day being planned. */
export interface PlanPerson { id: string; name: string; role: string; cohort?: string; shift: string }

export interface PlanRules {
  exclude: string[];             // never put on a team
  skipShifts: string[];          // plan nothing on these shifts
  maxTeams: Record<string, number>; // at most N teams on a shift
  prefer: string[];              // seated before everyone else, in this order
  apart: [string, string][];     // never on the same team
  together: [string, string][];  // same team when there's room
  understood: string[];          // what was applied, in plain words
  unsupported: string[];         // conditions the planner can't express
}

export const NO_RULES: PlanRules = { exclude: [], skipShifts: [], maxTeams: {}, prefer: [], apart: [], together: [], understood: [], unsupported: [] };

/** Mon = 0 … Sun = 6, matching Employee.weeklyPattern. */
export const weekdayIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

export function buildPlan(
  shifts: string[],
  people: PlanPerson[],
  required: { role: string; count: number }[],
  rules: PlanRules = NO_RULES
): { shift: string; crew: { employeeId: string; role: string }[] }[] {
  const key = (a: string, b: string) => [a, b].sort().join("|");
  const apart = new Set(rules.apart.map(([a, b]) => key(a, b)));
  const together = new Set(rules.together.map(([a, b]) => key(a, b)));
  const rank = new Map(rules.prefer.map((id, i) => [id, i]));
  const lead = required[0]!;
  const plan: { shift: string; crew: { employeeId: string; role: string }[] }[] = [];

  for (const shift of shifts) {
    if (rules.skipShifts.includes(shift)) continue;
    const pool = people
      .filter((p) => p.shift === shift && !rules.exclude.includes(p.id))
      .sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9)); // stable: keeps name order otherwise
    // One team per lead-role group (e.g. per Driver); the other seats fill from who's left.
    let teams = Math.ceil(pool.filter((p) => p.role === lead.role).length / lead.count);
    if (rules.maxTeams[shift] !== undefined) teams = Math.min(teams, rules.maxTeams[shift]!);

    const used = new Set<string>();
    for (let t = 0; t < teams; t++) {
      const crew: { employeeId: string; role: string }[] = [];
      for (const r of required) {
        for (let i = 0; i < r.count; i++) {
          const fits = (p: PlanPerson) => !used.has(p.id) && p.role === r.role && crew.every((c) => !apart.has(key(c.employeeId, p.id)));
          // ponytail: greedy partner-first; a "together" pair can still split if one was seated
          // earlier for an unrelated seat. Move to a matching pass if pairs start mattering.
          const pick = pool.find((p) => fits(p) && crew.some((c) => together.has(key(c.employeeId, p.id)))) ?? pool.find(fits);
          if (!pick) continue;
          used.add(pick.id);
          crew.push({ employeeId: pick.id, role: r.role });
        }
      }
      plan.push({ shift, crew });
    }
  }
  return plan;
}

const SYSTEM = `You turn a shift manager's plain-English conditions into planning rules for ONE day's shift plan.
You get the shifts (S1, S2, ... each with its hours), the team template, and the people available that day, each with a short id (p1, p2, ...).

The planner makes one team per lead-role person on each shift and can ONLY apply these rules:
- exclude: people never put on a team
- skipShifts: shifts with no teams at all
- maxTeams: at most N teams on a shift
- prefer: people seated first (order matters)
- apart: pairs never on the same team
- together: pairs put on the same team (only possible when the team template has 2+ seats)

RULES
- Use ONLY ids and shift labels from the input. Expand groups ("Cohort 1 drivers", "everyone on S3", "all AVOS") into the matching ids.
- If a condition names someone who is not in the list, they are not working that day: say so in "unsupported".
- Anything the rules above cannot express (minimum staffing, adding people, hours, breaks, vehicles, swapping shifts) goes in "unsupported" with a short reason. Never stretch a rule to cover it.
- "understood": one short line per applied rule, using names and S-labels but NEVER p-ids; summarise groups instead of listing them, e.g. "Leave out Alessandro Palombini", "At most 3 teams on S2", "Seat Cohort 1 people first (26 people)".

OUTPUT: ONE JSON object, nothing else.
{"exclude":["p3"],"skipShifts":["S4"],"maxTeams":{"S2":3},"prefer":["p7"],"apart":[["p1","p2"]],"together":[["p4","p5"]],"understood":["..."],"unsupported":["..."]}
Use empty arrays / {} for rules not asked for.`;

/** Plain-English conditions → validated PlanRules. Everything the model
 *  returns is checked against the real ids and shifts; anything else is dropped. */
export async function interpretConditions(
  conditions: string,
  ctx: { date: string; shifts: string[]; required: { role: string; count: number }[]; people: PlanPerson[] }
): Promise<PlanRules> {
  const label = new Map(ctx.shifts.map((s, i) => [s, `S${i + 1}`]));
  const shiftOf = new Map(ctx.shifts.map((s, i) => [`S${i + 1}`, s]));
  const idOf = new Map(ctx.people.map((p, i) => [`p${i + 1}`, p.id]));
  const day = new Date(`${ctx.date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

  const input = [
    `DAY: ${day}`,
    `SHIFTS: ${ctx.shifts.map((s) => `${label.get(s)} = ${s}`).join(", ")}`,
    `TEAM TEMPLATE: ${ctx.required.map((r) => `${r.count}x ${r.role}`).join(" + ")}`,
    `PEOPLE AVAILABLE (id | name | role | cohort | shift):`,
    ...ctx.people.map((p, i) => `p${i + 1} | ${p.name} | ${p.role} | ${p.cohort ?? "-"} | ${label.get(p.shift)}`),
    ``,
    `CONDITIONS: ${conditions}`,
  ].join("\n");

  // A full roster plus group expansion ("Cohort 1 people") took ~3.6k of the
  // default 4k tokens in testing and sometimes ran dry mid-thought, so more room here.
  const raw = await chatJson("JSAN OpsDesk Shift Planner", [{ role: "system", content: SYSTEM }, { role: "user", content: input }], 10000);

  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const ids = (v: unknown) => strs(v).map((x) => idOf.get(x)).filter((x): x is string => !!x);
  const pairs = (v: unknown) => (Array.isArray(v) ? v : [])
    .map((p) => ids(p))
    .filter((p): p is [string, string] => p.length === 2 && p[0] !== p[1]);
  const maxTeams: Record<string, number> = {};
  for (const [k, n] of Object.entries((raw.maxTeams as Record<string, unknown>) ?? {})) {
    const s = shiftOf.get(k) ?? (ctx.shifts.includes(k) ? k : undefined);
    if (s && Number.isInteger(n) && (n as number) >= 0) maxTeams[s] = n as number;
  }
  return {
    exclude: ids(raw.exclude),
    skipShifts: strs(raw.skipShifts).map((s) => shiftOf.get(s) ?? s).filter((s) => ctx.shifts.includes(s)),
    maxTeams,
    prefer: ids(raw.prefer),
    apart: pairs(raw.apart),
    together: pairs(raw.together),
    understood: strs(raw.understood).slice(0, 15).map((s) => s.slice(0, 200)),
    unsupported: strs(raw.unsupported).slice(0, 15).map((s) => s.slice(0, 200)),
  };
}
