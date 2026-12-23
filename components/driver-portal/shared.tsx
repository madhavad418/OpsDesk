"use client";

import { apiSend } from "@/hooks/use-api";
import { shrinkPhoto, shrinkToFit } from "@/lib/shrink";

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
  breathResult?: "negative" | "positive"; breathAt?: string; breathBy?: string;
  checkInOffsetMinutes?: number; checkInReason?: string; earlyCheckOutWorkedMinutes?: number; earlyCheckOutReason?: string;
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
/** The server wants a reason before it saves (late / early check-in,
 *  check-out before 8 hours). `detail` carries the minutes to show. */
export type ReasonDetail = {
  error: string; need: "checkInReason" | "earlyCheckOutReason";
  kind?: "late" | "early"; minutes?: number; shift?: string; time?: string;
  workedMinutes?: number; remainingMinutes?: number; checkIn?: string;
};
export class NeedReason extends Error {
  constructor(public detail: ReasonDetail) { super(detail.error); }
}
/** Like send(), but a 428 "reason needed" answer throws NeedReason. */
export async function sendPunch(ctx: Pick<Ctx, "slug" | "employeeId">, action: "in" | "out", body: Record<string, unknown>) {
  const res = await fetch(`/api/projects/${ctx.slug}/daily?employee=${ctx.employeeId}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 428 && json.need) throw new NeedReason(json as ReasonDetail);
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json as Record<string, unknown>;
}
export const fmtMin = (m: number) => {
  const a = Math.abs(Math.round(m)), h = Math.floor(a / 60), r = a % 60;
  return h ? `${h} h ${String(r).padStart(2, "0")} min` : `${r} min`;
};
/** Where an upload is: shrinking the photo, sending bytes, or the server saving it. */
export type UploadStage =
  | { phase: "preparing" }
  | { phase: "uploading"; loaded: number; total: number }
  | { phase: "saving" };

/** Multipart POST with upload progress (fetch can't report it, XHR can). */
function postWithProgress(url: string, form: FormData, onProgress?: (s: UploadStage) => void) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      onProgress?.(e.loaded >= e.total ? { phase: "saving" } : { phase: "uploading", loaded: e.loaded, total: e.total });
    };
    xhr.upload.onload = () => onProgress?.({ phase: "saving" });
    xhr.onload = () => {
      const json = (xhr.response ?? {}) as Record<string, unknown>;
      if (xhr.status >= 200 && xhr.status < 300) resolve(json);
      else reject(new Error((json.error as string) ?? `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("The upload was interrupted. Check your signal and try again."));
    xhr.ontimeout = () => reject(new Error("The upload took too long. Check your signal and try again."));
    xhr.timeout = 120_000;
    xhr.send(form);
  });
}

/** Every portal upload goes through here: photos are resized on the phone
 *  (see shrinkPhoto) and anything over the 10 MB limit is squeezed to fit,
 *  so drivers' photos don't fill the database. `onProgress` drives the bar. */
export async function uploadDoc(employeeId: string, file: File, title: string, onProgress?: (s: UploadStage) => void) {
  onProgress?.({ phase: "preparing" });
  const photo = await shrinkPhoto(file);
  const fitted = await shrinkToFit(photo, 10 * 1024 * 1024);
  if (!fitted) throw new Error("This file is too large (over 10 MB). Choose a smaller one.");
  const form = new FormData();
  form.set("employeeId", employeeId);
  form.set("title", title);
  form.set("file", fitted);
  onProgress?.({ phase: "uploading", loaded: 0, total: fitted.size });
  const r = await postWithProgress("/api/me/documents", form, onProgress);
  return String(r.id);
}

const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** Progress bar for an upload in progress (null hides it). */
export function UploadProgress({ stage, label = "file" }: { stage: UploadStage | null; label?: string }) {
  if (!stage) return null;
  const pct = stage.phase === "preparing" ? 3 : stage.phase === "saving" ? 100 : Math.round((stage.loaded / Math.max(1, stage.total)) * 100);
  const text = stage.phase === "preparing" ? `Preparing ${label}…`
    : stage.phase === "saving" ? "Saving…"
    : `Uploading ${pct}% · ${kb(stage.loaded)} of ${kb(stage.total)}`;
  return (
    <div className="space-y-1" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={text}>
      <div className="flex justify-between text-xs font-medium text-muted-foreground">
        <span>{text}</span>
        {stage.phase === "uploading" ? <span className="tabular-nums">{pct}%</span> : null}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full bg-primary transition-[width] duration-300 ${stage.phase !== "uploading" ? "animate-pulse" : ""}`}
          style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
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
