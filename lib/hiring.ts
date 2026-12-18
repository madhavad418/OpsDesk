import * as XLSX from "xlsx";
import { ALL_COHORTS, COHORTS, JOB_ROLES, canonicalJobRole } from "./constants";

type Nums = Record<string, number>;
export interface HiringSource {
  roleTargets?: Nums; cohortTargets?: Record<string, Nums>;
  rolePipeline?: Nums; cohortPipeline?: Record<string, Nums>;
}
type Person = { jobRole: string; cohort?: string; status: string };

export interface HiringRow {
  scope: string; role: string;
  demand: number; active: number;
  /** Typed candidates not on the roster; roster people marked Pipeline are added on top. */
  typedPipeline: number; rosterPipeline: number;
}
export const pipelineOf = (r: Pick<HiringRow, "typedPipeline" | "rosterPipeline">) => r.typedPipeline + r.rosterPipeline;
export const toHireOf = (r: HiringRow) => Math.max(0, r.demand - r.active - pipelineOf(r));

/** Every scope × role with its saved numbers and live roster counts. Roles are the client's list plus anything already in use. */
export function hiringRows(src: HiringSource, people: Person[]): { scopes: string[]; roles: string[]; rows: HiringRow[] } {
  const cohorts = new Set<string>([...COHORTS, ...Object.keys(src.cohortTargets ?? {}), ...Object.keys(src.cohortPipeline ?? {})]);
  // People without a cohort land in "Unassigned" so they belong to a scope like anyone else.
  for (const p of people) cohorts.add(p.cohort || "Unassigned");
  const scopes = [ALL_COHORTS, ...[...cohorts].sort()];

  const known = new Set<string>(JOB_ROLES);
  const extra = new Set<string>([
    ...people.map((p) => p.jobRole), ...Object.keys(src.roleTargets ?? {}), ...Object.keys(src.rolePipeline ?? {}),
    ...Object.values(src.cohortTargets ?? {}).flatMap(Object.keys), ...Object.values(src.cohortPipeline ?? {}).flatMap(Object.keys),
  ]);
  const roles = [...JOB_ROLES as readonly string[], ...[...extra].filter((r) => r && !known.has(r)).sort()];

  const rows: HiringRow[] = [];
  for (const scope of scopes) {
    const all = scope === ALL_COHORTS;
    for (const role of roles) {
      const mine = people.filter((p) => p.jobRole === role && (all || (p.cohort || "Unassigned") === scope));
      rows.push({
        scope, role,
        demand: (all ? src.roleTargets?.[role] : src.cohortTargets?.[scope]?.[role]) ?? 0,
        active: mine.filter((p) => p.status === "active").length,
        typedPipeline: (all ? src.rolePipeline?.[role] : src.cohortPipeline?.[scope]?.[role]) ?? 0,
        rosterPipeline: mine.filter((p) => p.status === "pipeline").length,
      });
    }
  }
  return { scopes, roles, rows };
}

export interface ScopeTotals { scope: string; demand: number; active: number; pipeline: number; deficit: number | null; toHire: number }
export function hiringTotals(rows: HiringRow[]): ScopeTotals[] {
  return [...new Set(rows.map((r) => r.scope))].map((scope) => {
    const rs = rows.filter((r) => r.scope === scope);
    const demand = rs.reduce((n, r) => n + r.demand, 0);
    const active = rs.reduce((n, r) => n + r.active, 0);
    return {
      scope, demand, active,
      pipeline: rs.reduce((n, r) => n + pipelineOf(r), 0),
      deficit: demand ? active - demand : null,
      toHire: rs.reduce((n, r) => n + toHireOf(r), 0),
    };
  });
}

export function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "Europe/Madrid" }).format(new Date());
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Summary sheet + a tidy "Hiring plan" sheet (Cohort, Role, Demand, Pipeline are read back by the importer). */
export function hiringWorkbook(rows: HiringRow[], meta: { project: string; date: string; note?: string }): Buffer {
  const summary: (string | number)[][] = [
    [`Hiring report — ${meta.project}`], [`As of ${meta.date}`], ...(meta.note ? [["Note", meta.note]] : []), [],
    ["Cohort", "Demand", "Active", "Pipeline", "Deficit", "Still to hire"],
    ...hiringTotals(rows).map((t) => [t.scope, t.demand, t.active, t.pipeline, t.deficit ?? "", t.toHire]),
  ];
  // Pipeline here is the typed number so a re-import is exact; roster people marked Pipeline get their own column (only when there are any).
  const withRoster = rows.some((r) => r.rosterPipeline);
  const detail: (string | number)[][] = [
    ["Cohort", "Role", "Demand", "Active", "Pipeline", ...(withRoster ? ["On roster as Pipeline"] : []), "Deficit", "Still to hire"],
    ...rows.filter((r) => r.demand || r.active || pipelineOf(r)).map((r) => [
      r.scope, r.role, r.demand, r.active, r.typedPipeline, ...(withRoster ? [r.rosterPipeline] : []),
      r.demand ? r.active - r.demand : "", toHireOf(r),
    ]),
  ];
  const wb = XLSX.utils.book_new();
  const s1 = XLSX.utils.aoa_to_sheet(summary); s1["!cols"] = [{ wch: 16 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];
  const s2 = XLSX.utils.aoa_to_sheet(detail); s2["!cols"] = detail[0].map((h, i) => ({ wch: i < 2 ? 16 : String(h).length + 4 }));
  XLSX.utils.book_append_sheet(wb, s1, "Summary");
  XLSX.utils.book_append_sheet(wb, s2, "Hiring plan");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

/* ------------------------------ sheet import ------------------------------ */

export interface ParsedChange { scope: string; role: string; demand?: number; pipeline?: number }
export interface ParsedSheet { changes: ParsedChange[]; errors: string[]; mode: "numbers" | "candidates" | null; rowsRead: number }

const ROLE = ["role", "job role", "position", "designation"];
const COHORT = ["cohort", "batch", "group"];
const DEMAND = ["demand", "target", "required", "requirement", "required hc", "planned hc", "hc required", "headcount required"];
const PIPELINE = ["pipeline", "in pipeline", "hiring pipeline", "candidates", "offers", "in process"];
const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Reads the first sheet that has a Role header (title rows above it are fine).
 *  With Demand/Pipeline columns the numbers are taken as typed; with neither,
 *  every row is one candidate and rows are counted into Pipeline. Blank cells
 *  leave a number alone, 0 clears it. Unknown roles/cohorts are reported, not guessed. */
export function parseHiringSheet(buf: Buffer, known: { scopes: string[]; roles: string[] }): ParsedSheet {
  let wb: XLSX.WorkBook;
  try { wb = XLSX.read(buf, { type: "buffer" }); }
  catch { return { changes: [], errors: ["Couldn't read that file — use .xlsx, .xls or .csv"], mode: null, rowsRead: 0 }; }

  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: "" });
    const h = rows.slice(0, 15).findIndex((r) => r.some((c) => ROLE.includes(norm(c))));
    if (h < 0) continue;

    const head = rows[h].map(norm);
    const col = (names: string[]) => head.findIndex((c) => names.includes(c));
    const [cRole, cCohort, cDemand, cPipe] = [col(ROLE), col(COHORT), col(DEMAND), col(PIPELINE)];
    const mode = cDemand >= 0 || cPipe >= 0 ? "numbers" : "candidates";
    const roleOf = new Map(known.roles.map((r) => [r.toLowerCase(), r]));

    const errors: string[] = [];
    const numbers = new Map<string, ParsedChange>();
    const counts = new Map<string, number>();
    let read = 0;

    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i], n = i + 1;
      if (r.every((c) => String(c).trim() === "")) continue;
      read++;

      const rawRole = String(r[cRole] ?? "").trim();
      if (!rawRole) { errors.push(`Row ${n}: role is blank`); continue; }
      const role = roleOf.get(canonicalJobRole(rawRole).toLowerCase());
      if (!role) { errors.push(`Row ${n}: unknown role "${rawRole}"`); continue; }

      const rawCohort = cCohort >= 0 ? String(r[cCohort] ?? "").trim() : "";
      let scope = ALL_COHORTS;
      if (rawCohort && !/^(all|all cohorts|project|overall|total)$/i.test(rawCohort)) {
        const hit = known.scopes.find((s) => s.toLowerCase() === rawCohort.toLowerCase());
        if (!hit) { errors.push(`Row ${n}: unknown cohort "${rawCohort}"`); continue; }
        scope = hit;
      }

      if (mode === "candidates") {
        for (const s of new Set([ALL_COHORTS, scope])) counts.set(`${s}|${role}`, (counts.get(`${s}|${role}`) ?? 0) + 1);
        continue;
      }

      let bad = false;
      const num = (c: number, label: string): number | undefined => {
        const raw = c < 0 ? "" : String(r[c] ?? "").trim();
        if (raw === "") return undefined;
        const v = Number(raw.replace(/,/g, ""));
        if (!Number.isInteger(v) || v < 0 || v > 10000) { errors.push(`Row ${n}: ${label} "${raw}" isn't a whole number from 0 to 10000`); bad = true; return undefined; }
        return v;
      };
      const demand = num(cDemand, "Demand"), pipeline = num(cPipe, "Pipeline");
      if (bad || (demand === undefined && pipeline === undefined)) continue;
      const k = `${scope}|${role}`;
      numbers.set(k, {
        ...numbers.get(k), scope, role,
        ...(demand !== undefined ? { demand } : {}), ...(pipeline !== undefined ? { pipeline } : {}),
      });
    }

    const changes = mode === "candidates"
      ? [...counts].map(([k, pipeline]) => { const [scope, role] = k.split("|"); return { scope, role, pipeline }; })
      : [...numbers.values()];
    return { changes, errors, mode, rowsRead: read };
  }
  return { changes: [], errors: ["No Role column found — the sheet needs a header row with Role, plus Demand and/or Pipeline (or one row per candidate)."], mode: null, rowsRead: 0 };
}

/** What a set of changes would alter against the saved numbers — the import preview. */
export function diffHiring(rows: HiringRow[], changes: ParsedChange[]) {
  const at = new Map(rows.map((r) => [`${r.scope}|${r.role}`, r]));
  const out: { scope: string; role: string; demand?: [number, number]; pipeline?: [number, number] }[] = [];
  for (const c of changes) {
    const r = at.get(`${c.scope}|${c.role}`);
    const demand: [number, number] | undefined = c.demand !== undefined && c.demand !== (r?.demand ?? 0) ? [r?.demand ?? 0, c.demand] : undefined;
    const pipeline: [number, number] | undefined = c.pipeline !== undefined && c.pipeline !== (r?.typedPipeline ?? 0) ? [r?.typedPipeline ?? 0, c.pipeline] : undefined;
    if (demand || pipeline) out.push({ scope: c.scope, role: c.role, ...(demand ? { demand } : {}), ...(pipeline ? { pipeline } : {}) });
  }
  return out;
}

/** Merges changes into the project's four number maps — roles not mentioned are untouched, 0 removes an entry. */
export function applyHiring(p: HiringSource & { markModified(path: string): unknown }, changes: ParsedChange[]): void {
  const roleT: Nums = { ...(p.roleTargets ?? {}) }, roleP: Nums = { ...(p.rolePipeline ?? {}) };
  const cohT: Record<string, Nums> = structuredClone(p.cohortTargets ?? {}), cohP: Record<string, Nums> = structuredClone(p.cohortPipeline ?? {});
  const put = (m: Nums, role: string, n: number) => { if (n > 0) m[role] = n; else delete m[role]; };
  for (const c of changes) {
    const all = c.scope === ALL_COHORTS;
    if (c.demand !== undefined) put(all ? roleT : (cohT[c.scope] ??= {}), c.role, c.demand);
    if (c.pipeline !== undefined) put(all ? roleP : (cohP[c.scope] ??= {}), c.role, c.pipeline);
  }
  for (const m of [cohT, cohP]) for (const k of Object.keys(m)) if (!Object.keys(m[k]).length) delete m[k];
  p.roleTargets = roleT; p.rolePipeline = roleP; p.cohortTargets = cohT; p.cohortPipeline = cohP;
  for (const f of ["roleTargets", "rolePipeline", "cohortTargets", "cohortPipeline"]) p.markModified(f);
}
