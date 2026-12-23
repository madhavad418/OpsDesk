import { PUNCTUAL_GRACE } from "@/lib/daily-rules";
import { workedHours } from "@/lib/shift";

/** One step of a driver's portal day, as staff read it before approving. */
export interface PortalCheckItem {
  label: string;
  text: string;
  /** ok = done and fine; warn = done with a reason to read; bad = failed or missing. */
  tone: "ok" | "warn" | "bad";
}
export interface PortalCheck {
  items: PortalCheckItem[];
  /** Steps never done: shown as "Missing: …". */
  missing: string[];
  /** Anything a reviewer must look at: missing, failed, late/early, early check-out. */
  flagged: boolean;
}

type Mark = {
  source?: string;
  shift?: string;
  checkIn?: string;
  checkOut?: string;
  breakMinutes?: number;
  checkInOffsetMinutes?: number;
  checkInReason?: string;
  earlyCheckOutWorkedMinutes?: number;
  earlyCheckOutReason?: string;
  driverProof?: unknown;
  driverProofAt?: Date | string;
  driverAlertMeter?: "pass" | "fail";
  alertMeter?: "pass" | "fail";
  breathResult?: "negative" | "positive";
  breathAt?: Date | string;
  breathBy?: string;
  breathalyzerValue?: number;
};

export function fmtMinutes(m: number): string {
  const a = Math.abs(Math.round(m));
  return a >= 60 ? `${Math.floor(a / 60)} h ${String(a % 60).padStart(2, "0")} min` : `${a} min`;
}

function clock(d: Date | string | undefined, tz: string): string {
  if (!d) return "";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(dt);
}

/**
 * Every check of a driver's portal day — check-in (Chronomaster), Alertmeter
 * photo, breathalyzer, check-out and hours — with what is missing. Times are
 * the project's local time (the driver's), never converted. Returns undefined
 * for marks not made in the portal.
 */
export function portalCheck(a: Mark, tz: string): PortalCheck | undefined {
  if (a.source !== "portal") return undefined;
  const items: PortalCheckItem[] = [];
  const missing: string[] = [];

  // Check-in, with how early or late against the shift start.
  if (a.checkIn) {
    const off = a.checkInOffsetMinutes;
    const offPunctual = off != null && Math.abs(off) > PUNCTUAL_GRACE;
    let text = `In ${a.checkIn}`;
    if (off != null && off !== 0) text += ` · ${fmtMinutes(off)} ${off > 0 ? "late" : "early"}${a.shift ? ` for ${a.shift}` : ""}`;
    if (a.checkInReason) text += ` — “${a.checkInReason}”`;
    else if (offPunctual) text += " — no reason given";
    items.push({ label: "Chronomaster", text, tone: offPunctual ? "warn" : "ok" });
  } else {
    missing.push("Check-in");
  }

  // Alertmeter photo from the driver (and the staff-checked result, if any).
  if (a.driverProof || a.driverProofAt) {
    const failed = a.driverAlertMeter === "fail" || a.alertMeter === "fail";
    let text = `Alertmeter photo${a.driverProofAt ? ` ${clock(a.driverProofAt, tz)}` : ""}`;
    if (a.alertMeter) text += ` · checked ${a.alertMeter === "pass" ? "pass" : "FAIL"}`;
    else if (a.driverAlertMeter === "fail") text += " · driver reported FAIL";
    items.push({ label: "Alertmeter", text, tone: failed ? "bad" : "ok" });
  } else if (a.alertMeter) {
    items.push({ label: "Alertmeter", text: `Alertmeter ${a.alertMeter === "pass" ? "pass" : "FAIL"} (entered by staff, no photo)`, tone: a.alertMeter === "fail" ? "bad" : "warn" });
  } else {
    missing.push("Alertmeter photo");
  }

  // Breathalyzer: done by the depot specialist, or a reading typed by staff.
  if (a.breathResult) {
    const at = clock(a.breathAt, tz);
    const pos = a.breathResult === "positive";
    items.push({
      label: "Breathalyzer",
      text: `Breathalyzer ${pos ? "POSITIVE" : "Negative"}${a.breathBy ? ` by ${a.breathBy} (depot)` : ""}${at ? ` ${at}` : ""}`,
      tone: pos ? "bad" : "ok",
    });
  } else if (a.breathalyzerValue != null) {
    items.push({
      label: "Breathalyzer",
      text: `Breathalyzer reading ${a.breathalyzerValue} (entered by staff)`,
      tone: a.breathalyzerValue > 0 ? "bad" : "ok",
    });
  } else {
    missing.push("Breathalyzer");
  }

  // Check-out, early check-out reason, and the hours worked.
  if (a.checkOut) {
    const h = workedHours(a.checkIn, a.checkOut, a.breakMinutes ?? 0);
    let text = `Out ${a.checkOut}`;
    if (h != null) text += ` · worked ${fmtMinutes(h * 60)}`;
    if (a.earlyCheckOutReason) text += ` · early check-out after ${fmtMinutes(a.earlyCheckOutWorkedMinutes ?? (h ?? 0) * 60)} — “${a.earlyCheckOutReason}”`;
    items.push({ label: "Check-out", text, tone: a.earlyCheckOutReason ? "warn" : "ok" });
  } else {
    missing.push("Check-out");
  }

  const flagged = missing.length > 0 || items.some((i) => i.tone !== "ok");
  return { items, missing, flagged };
}
