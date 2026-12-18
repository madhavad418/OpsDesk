/** Human wording for a surprise-mode schedule. Client-safe (no model imports)
 *  so the matrix header, Controls list, dialog preview and Random tab all
 *  say the same thing. */

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export interface SurpriseScheduleLike {
  intervalDays: number;
  anchorDay: number;
  percent: number;
  cooldownDays: number;
  requireBaseline?: boolean;
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** e.g. "monthly on the 15th", "fortnightly on Mondays". */
export function surpriseCadence(cfg: SurpriseScheduleLike): string {
  const weekly = cfg.intervalDays <= 14;
  const when = weekly ? `on ${WEEKDAYS[cfg.anchorDay] ?? "Monday"}s` : `on the ${ordinal(cfg.anchorDay)}`;
  const cadence =
    cfg.intervalDays <= 7 ? "weekly"
    : cfg.intervalDays <= 14 ? "fortnightly"
    : cfg.intervalDays <= 31 ? "monthly"
    : "quarterly";
  return `${cadence} ${when}`;
}

/** Full one-liner for lists: "Random — 10% drawn monthly on the 15th · eligible again after 90d · first-time test required". */
export function surpriseSummary(cfg: SurpriseScheduleLike): string {
  return `Random — ${cfg.percent}% drawn ${surpriseCadence(cfg)} · eligible again after ${cfg.cooldownDays}d${cfg.requireBaseline === false ? "" : " · first-time test required"}`;
}
