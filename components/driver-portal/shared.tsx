"use client";

import { apiSend, apiUpload } from "@/hooks/use-api";

/* Types and helpers shared by the driver portal tabs (/checkin). */

export type DayKind = "work" | "off" | "holiday" | "vacation" | "sick" | "leave";
export type PortalDay = {
  date: string; kind: DayKind; shift?: string; base?: string; ot: boolean; holiday?: string; confirmed?: boolean;
};
export type MonthDay = PortalDay & { status?: string; checkIn?: string; checkOut?: string; approval?: string };
export type Mark = {
  date: string; status: string; checkIn?: string; checkOut?: string; shift?: string; approvalStatus: string;
  source?: string; driverProof?: string; driverProofAt?: string; breathRequestedAt?: string;
  alertMeter?: string; breathalyzerValue?: number; driverAlertMeter?: string;
};
export type Item = {
  id: string; version: number; kind: string; date: string; endDate?: string; text: string; shift?: string;
  minutes?: number; stage: string; archived: boolean; mine: boolean; vote?: string; selected: boolean;
  history: { actor: string; action: string; note?: string; at: string }[];
  createdAt?: string; documents: { id: string; title: string }[];
};
export type Portal = {
  weeks: PortalDay[];
  changes: { date: string; before: Pick<PortalDay, "kind" | "shift" | "ot">; after: Pick<PortalDay, "kind" | "shift" | "ot"> }[];
  shiftTeam: { code?: string; crew: { name: string; role: string }[]; depot: { name: string; shift: string }[] };
  vacation: { year: number; days: number; ranges: { from: string; to: string; days: number }[] };
  leaveCategories: { id: string; name: string }[];
  leaveRequests: {
    id: string; category: string; from: string; to: string; days?: number; status: string;
    hrCleared: boolean; note?: string; reason?: string; createdAt?: string;
  }[];
  templates: string[];
  profile: { name: string; jobRole: string; shift?: string; ldap?: string };
};
export type DailyData = {
  date: string; marks: Mark[]; items: Item[]; native: boolean; fenced: boolean; portal: Portal;
};

export type Ctx = {
  slug: string;
  employeeId: string;
  data: DailyData;
  refresh: () => Promise<void>;
  go: (view: View) => void;
};
export type View = "today" | "schedule" | "requests" | "more";

const utc = (d: string) => new Date(d + "T12:00:00Z");
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => utc(d).toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
export const longDate = (d: string) => fmt(d, { weekday: "long", day: "numeric", month: "long" }); // Monday 21 December
export const shortDate = (d: string) => fmt(d, { weekday: "short", day: "numeric", month: "short" }); // Tue 22 Dec
export const dayMonth = (d: string) => fmt(d, { day: "numeric", month: "short" }); // 22 Dec
export const rangeDate = (d: string) => fmt(d, { day: "numeric", month: "short", year: "numeric" }); // 21 Dec 2026
export const weekday = (d: string) => fmt(d, { weekday: "short" });
export const span = (shift?: string) => (shift ? shift.replace("-", " – ") : "");

/** "S2" for the project's 2nd shift template, else the start time. */
export function shiftCode(shift: string | undefined, templates: string[]) {
  if (!shift) return "";
  const i = templates.indexOf(shift);
  return i >= 0 ? `S${i + 1}` : shift.slice(0, 5);
}
export const CODE_TINT = ["bg-sky-100 text-sky-900", "bg-slate-200 text-slate-900", "bg-rose-100 text-rose-900", "bg-indigo-100 text-indigo-900"];
export function dayTint(d: PortalDay, templates: string[]) {
  if (d.kind === "vacation" || d.kind === "leave" || d.kind === "sick") return "bg-green-700 text-white";
  if (d.kind === "holiday") return "bg-amber-200 text-amber-950";
  if (d.kind === "off") return "bg-transparent text-muted-foreground";
  const i = d.shift ? templates.indexOf(d.shift) : -1;
  return i >= 0 ? CODE_TINT[i % CODE_TINT.length] : "bg-slate-100 text-slate-900";
}
export function dayCode(d: PortalDay, templates: string[]) {
  if (d.kind === "work") return shiftCode(d.shift, templates);
  return { off: "off", holiday: "F", vacation: "VAC", sick: "SICK", leave: "LEAVE" }[d.kind];
}
/** "11:00 – 20:00 · Overtime", "Day off", "Vacation (instead of 23:00 – 08:00)". */
export function dayLabel(d: PortalDay) {
  if (d.kind === "work") return span(d.shift) + (d.ot ? " · Overtime" : "");
  if (d.kind === "off") return "Day off";
  if (d.kind === "holiday") return "Public holiday";
  const name = { vacation: "Vacation", sick: "Sick leave", leave: "Leave" }[d.kind];
  return d.base ? `${name} (instead of ${span(d.base)})` : name;
}

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

export const card = "rounded-2xl border bg-card p-4 shadow-sm sm:p-5";
export const eyebrow = "text-[11px] font-bold uppercase tracking-[0.12em] text-primary";

export async function send(ctx: Pick<Ctx, "slug" | "employeeId">, action: string, body: Record<string, unknown> = {}) {
  return apiSend(`/api/projects/${ctx.slug}/daily?employee=${ctx.employeeId}`, "POST", { action, ...body });
}
export async function uploadDoc(employeeId: string, file: File, title: string) {
  const form = new FormData();
  form.set("employeeId", employeeId);
  form.set("title", title);
  form.set("file", file);
  const r = await apiUpload("/api/me/documents", form);
  return String(r.id);
}
export const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/** Browser location for the depot check (null when the page can't get one). */
export function getPosition(): Promise<{ lat: number; lng: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't share your location."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1
        ? "Location is blocked. In Chrome tap the icon left of the address → Permissions → Location → Allow. Then try again, outdoors or near a window if you can."
        : "We couldn't get your location. Try again, outdoors or near a window if you can.")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

export function ProfileCard({ ctx }: { ctx: Ctx }) {
  const p = ctx.data.portal.profile;
  const code = shiftCode(p.shift, ctx.data.portal.templates);
  return (
    <div className={`${card} flex items-center gap-3`}>
      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-base font-bold text-primary-foreground">
        {initials(p.name)}
      </span>
      <div className="min-w-0">
        <div className="truncate text-lg font-bold leading-tight">{p.name}</div>
        <div className="truncate text-sm text-muted-foreground">
          {p.jobRole}{code ? ` · ${code.startsWith("S") ? "Shift " + code.slice(1) : code}` : ""}{p.shift ? ` · ${span(p.shift)}` : ""}
        </div>
      </div>
    </div>
  );
}
