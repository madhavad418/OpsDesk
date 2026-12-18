export type RosterKind = "work" | "off" | "holiday" | "vacation" | "sick";

export interface RosterCellView {
  kind: RosterKind;
  shift?: string;
  ot?: boolean;
  source: string;
}

export interface RosterIssue {
  date: string;
  rule: "rest" | "daysOff" | "rotation" | "consecutive";
  message: string;
}

export interface RosterPerson {
  id: string;
  name: string;
  ldap?: string;
  cohort?: string;
  jobRole: string;
  shiftTiming?: string;
  relief: boolean;
  currentShift?: string;
  cells: Record<string, RosterCellView>;
  issues: RosterIssue[];
}

export interface CoverageRow { date: string; shift: string; need: number; have: number }

export interface RosterRules {
  minRestHours: number;
  daysOff: number;
  rotate: boolean;
  maxConsecutive: number;
}

export interface RosterGroup {
  key: string;
  shifts: string[];
  demand: Record<string, number>;
  relief: string[];
  rideAlong: boolean;
  capBy?: string;
  fleetCap?: number;
  rules: RosterRules;
  people: RosterPerson[];
  coverage: CoverageRow[];
}

export interface RosterPin {
  id: string;
  type: "off" | "shift" | "avoid";
  employeeId: string;
  from: string;
  to: string;
  shift?: string;
  note?: string;
  by?: string;
  at?: string;
}

export interface RosterDemandOverride {
  id: string;
  group: string;
  shift: string;
  from: string;
  to: string;
  count: number;
  note?: string;
}

export interface RosterGroupSettings {
  shifts?: string[];
  demand?: Record<string, number>;
  relief?: string[];
  rideAlong?: boolean;
  capBy?: string;
  fleetCap?: number;
  rules?: Partial<RosterRules>;
}

export interface RosterSettings {
  groups?: Record<string, RosterGroupSettings>;
  closed?: string[];
  pins?: RosterPin[];
  demandOverrides?: RosterDemandOverride[];
}

/** What attendance recorded for a person-day (days up to today only). */
export interface ActualDay { status: string; checkIn?: string; checkOut?: string; approvalStatus?: string }

export interface RosterResponse {
  /** employeeId → date → attendance; null when the role can't see attendance. */
  actual?: Record<string, Record<string, ActualDay>> | null;
  canViewAttendance?: boolean;
  from: string;
  to: string;
  groups: RosterGroup[];
  settings: RosterSettings;
  closed: string[];
  canManage: boolean;
  today: string;
}

export interface GenerateResult {
  group: string;
  batchId: string;
  from: string;
  to: string;
  updated: number;
  needed: number;
  filled: number;
  issues: unknown[];
}

export interface ImportResponse {
  ok: boolean;
  sheet: string;
  matched: number;
  daysWritten: number;
  unmatched: { name: string; ldap: string; days: number; group: string }[];
  rows: { name: string; ldap: string; matched: boolean; days: number; group: string }[];
}

export interface ChangeResponse {
  ok: boolean;
  understood: string;
  changes: unknown[];
  applied: { id: string; label: string }[];
  unsupported: string[];
  results: GenerateResult[];
}
