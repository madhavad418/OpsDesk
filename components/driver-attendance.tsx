"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarDays, CheckCircle2, Clock3, MapPin, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { DriverDay } from "@/lib/driver-day";

export type Mark = {
  employeeId: string;
  date: string;
  status: string;
  checkIn?: string;
  checkOut?: string;
  shift?: string;
  shiftHours?: number;
  source?: string;
  approvalStatus: string;
  driverProof?: string;
  driverProofAt?: string;
  breathRequestedAt?: string;
  alertMeter?: string;
  breathalyzerValue?: number;
};
export type Crew = { code: string; people: { name: string; role: string }[] } | null;
type Send = (action: string, body?: Record<string, unknown>) => Promise<void>;
const panel = "space-y-3 rounded-xl border bg-card p-4";
const formatDay = (date: string) =>
  new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
function Shift({ day, send, busy }: { day: DriverDay; send: Send; busy: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div className="text-xs uppercase tracking-wider text-muted-foreground">{formatDay(day.date)}</div>
        <p className="text-xl font-semibold tabular-nums">
          {day.shift}
          {day.ot ? " · Overtime" : ""}
        </p>
      </div>
      {day.working &&
        day.shift !== "Unassigned" &&
        (day.confirmed ? (
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="size-4" /> Shift confirmed
          </span>
        ) : (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => send("confirm", { date: day.date, expectedShift: day.shift, ot: day.ot })}
          >
            Confirm shift
          </Button>
        ))}
    </div>
  );
}

export function DriverAttendance({
  portal = false,
  schedule,
  marks,
  team,
  send,
  busy,
  fenced,
  native,
  tab,
  issue,
}: {
  portal?: boolean;
  schedule: DriverDay[];
  marks: Mark[];
  team: Crew;
  send: Send;
  busy: boolean;
  fenced: boolean;
  native: boolean;
  tab: string;
  issue: () => void;
}) {
  const [selected, setSelected] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const today = schedule[0];
  if (!today) return null;
  const open = marks.find(
    (m) => m.source === "portal" && m.checkIn && !m.checkOut && m.approvalStatus === "pending",
  );
  const mark = open ?? marks.find((m) => m.date === today.date);
  const day = schedule.find((d) => d.date === selected) ?? today;
  if (tab === "Schedule")
    return (
      <div className={panel}>
        <h3 className="flex items-center gap-2 font-semibold">
          <CalendarDays className="size-4" />
          My schedule · next 4 weeks
        </h3>
        <Shift day={day} send={send} busy={busy} />
        <div className="grid grid-cols-7 gap-1">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <span key={d} className="text-center text-xs text-muted-foreground">
              {d}
            </span>
          ))}
          {schedule.map((s, index) => (
            <button
              key={s.date}
              type="button"
              aria-label={formatDay(s.date) + " " + s.shift}
              aria-pressed={day.date === s.date}
              style={
                index === 0 ? { gridColumnStart: ((new Date(s.date).getUTCDay() + 6) % 7) + 1 } : undefined
              }
              onClick={() => setSelected(s.date)}
              className={
                "flex min-h-16 min-w-0 flex-col items-center justify-center rounded-lg border text-xs " +
                (s.date === day.date
                  ? "bg-primary text-primary-foreground"
                  : s.working
                    ? "bg-primary/5"
                    : "bg-muted text-muted-foreground")
              }
            >
              <b>{Number(s.date.slice(-2))}</b>
              <span className="max-w-full truncate text-[10px] sm:text-xs">
                {s.working
                  ? s.shift.split("-")[0]
                  : s.shift === "Public holiday"
                    ? "Holiday"
                    : s.shift === "Day off"
                      ? "Off"
                      : s.shift}
              </span>
              <span>
                {s.ot ? "OT " : ""}
                {s.confirmed ? "✓" : ""}
              </span>
            </button>
          ))}
        </div>
        <details>
          <summary className="cursor-pointer font-medium">All days as a list</summary>
          {schedule.map((d) => (
            <button
              type="button"
              className="flex w-full flex-wrap justify-between gap-1 border-b py-3"
              onClick={() => setSelected(d.date)}
              key={d.date}
            >
              <span>{formatDay(d.date)}</span>
              <span>
                {d.shift}
                {d.ot ? " · OT" : ""}
                {d.confirmed ? " ✓" : ""}
              </span>
            </button>
          ))}
        </details>
        <p className="text-xs text-muted-foreground">
          Planned shifts take priority. When no plan is published, your usual weekly pattern or shift is
          shown.
        </p>
      </div>
    );
  if (tab === "History")
    return (
      <div className={panel}>
        <h3 className="font-semibold">My attendance · last 60 days</h3>
        {!marks.length && <p>No marks in this period.</p>}
        {marks.map((m) => (
          <div key={m.date} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
            <div>
              <strong>{formatDay(m.date)}</strong>
              <p className="text-muted-foreground">
                {m.checkIn || "—"} – {m.checkOut || "—"}{" "}
                {m.shiftHours != null && " · " + m.shiftHours.toFixed(2) + " h"}
              </p>
            </div>
            <div className="capitalize">
              {m.status.replaceAll("_", " ")} · {m.approvalStatus}
            </div>
          </div>
        ))}
      </div>
    );
  if (tab === "More")
    return (
      <div className={panel}>
        <h3 className="font-semibold">My account</h3>
        <p>
          Only your own schedule and requests are shown here. Your project team can review your submissions.
        </p>
        {portal ? (
          <p className="text-muted-foreground">For leave balance, documents or support, ask your lead.</p>
        ) : (
          <div className="flex flex-wrap gap-4 text-primary underline">
            <Link href="/me">Leave balance, evidence and profile</Link>
            <Link href="/me/support">Support</Link>
            <Link href="/me/kb">Knowledge base</Link>
          </div>
        )}
      </div>
    );
  if (tab !== "Today") return null;
  const step = !mark?.checkIn ? 1 : !mark.driverProofAt ? 2 : 3;
  return (
    <>
      <div className={panel}>
        <Shift day={today} send={send} busy={busy} />
        <div className="flex items-center gap-2 border-t pt-3 font-medium">
          <Users className="size-4" />
          Your shift team {team?.code}
        </div>
        {team ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {team.people.map((c, i) => (
              <div key={i}>
                <span className="text-muted-foreground">{c.role} · </span>
                {c.name}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">No crew assigned for today.</p>
        )}
      </div>
      <div className={panel}>
        <h3 className="flex items-center gap-2 font-semibold">
          <Clock3 className="size-4" /> Daily check-in{" "}
          {open && open.date !== today.date && " · " + formatDay(open.date)}
        </h3>
        {mark && (
          <p className="capitalize">
            {[mark.status.replaceAll("_", " "), mark.checkIn, mark.checkOut, mark.approvalStatus]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {native && (!mark || open) && (
          <>
            <ol className="grid gap-2 sm:grid-cols-3">
              {["Chronomaster", "Alertmeter", "Breathalyzer"].map((label, i) => (
                <li
                  key={label}
                  className={
                    "rounded-md border px-3 py-2 font-medium " +
                    (step === i + 1
                      ? "border-primary bg-primary/10"
                      : step < i + 1
                        ? "text-muted-foreground"
                        : "")
                  }
                >
                  {i + 1} · {label}
                </li>
              ))}
            </ol>
            {!open &&
              (today.working ? (
                <div className="space-y-3">
                  <p>Clock in on Chronomaster first. Then confirm here to record your OpsDesk arrival.</p>
                  <a
                    className="block text-primary underline"
                    target="_blank"
                    rel="noreferrer"
                    href="https://chronomaster.uc.r.appspot.com/#/"
                  >
                    Open Chronomaster ↗
                  </a>
                  <Button
                    className="h-auto w-full whitespace-normal py-3 sm:w-auto"
                    disabled={busy}
                    onClick={() => send("in")}
                  >
                    I clocked in · Check in to OpsDesk
                  </Button>
                </div>
              ) : (
                <p>No check-in scheduled today.</p>
              ))}
            {open && !open.driverProofAt && (
              <div className="space-y-2">
                <label>
                  Alertmeter result image
                  <Input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                </label>
                <Button
                  disabled={busy || !file}
                  onClick={() => send("alertProof", { date: open.date, file })}
                >
                  Submit evidence for review
                </Button>
              </div>
            )}
            {open?.driverProofAt && (
              <>
                <p>Alertmeter evidence submitted · {open.alertMeter || "Awaiting review"}</p>
                {open.breathalyzerValue != null ? (
                  <p>Breathalyzer reading recorded by staff.</p>
                ) : open.breathRequestedAt ? (
                  <p>Breathalyzer requested. See your team lead for the test.</p>
                ) : (
                  <Button disabled={busy} onClick={() => send("breathRequest", { date: open.date })}>
                    Request breathalyzer check
                  </Button>
                )}
              </>
            )}
            {open && (
              <div className="border-t pt-3">
                <Button variant="outline" disabled={busy} onClick={() => send("out")}>
                  Check out
                </Button>
              </div>
            )}
            {fenced && (
              <p className="flex gap-2 text-muted-foreground">
                <MapPin className="size-4" />
                Location is checked when you clock in or out.
              </p>
            )}
          </>
        )}
        <Button variant="link" className="px-0" onClick={issue}>
          Report an issue to your team lead
        </Button>
      </div>
    </>
  );
}
