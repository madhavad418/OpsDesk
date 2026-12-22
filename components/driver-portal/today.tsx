"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ExternalLink, Loader2, MapPin, Camera, Wind, LogOut, CalendarDays, ChevronRight, Megaphone, Lock, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  type Ctx, type Item, type Mark, type PortalDay, card, eyebrow, longDate, shortDate, span, dayLabel,
  send, uploadDoc, errText, getPosition, ProfileCard,
} from "./shared";

const CHRONOMASTER = "https://chronomaster.uc.r.appspot.com/#/";
const ALERTMETER = "https://play.google.com/store/apps/details?id=com.alertmeter";

/** Next working day from today on (today counts until the driver has clocked in). */
export function nextShift(weeks: PortalDay[], today: string, todayMark?: Mark) {
  return weeks.find((d) => d.kind === "work" && (d.date > today || (d.date === today && !todayMark?.checkIn)));
}
export function openPolls(items: Item[]) {
  return items.filter((i) => i.kind === "Poll" && i.stage === "Open" && !i.archived);
}
export function pendingCount(ctx: Ctx) {
  const { weeks } = ctx.data.portal;
  const mark = ctx.data.marks.find((m) => m.date === ctx.data.date);
  const next = nextShift(weeks, ctx.data.date, mark);
  return (ctx.data.portal.changes.length ? 1 : 0) + (next && !next.confirmed ? 1 : 0) + openPolls(ctx.data.items).filter((p) => !p.vote).length;
}

function useBusy() {
  const [busy, setBusy] = useState<string | null>(null);
  async function run(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key);
    try { await fn(); if (ok) toast.success(ok); return true; }
    catch (e) { toast.error(errText(e)); return false; }
    finally { setBusy(null); }
  }
  return { busy, run };
}

export function TodayView({ ctx }: { ctx: Ctx }) {
  const { data } = ctx;
  const today = data.date;
  const weeks = data.portal.weeks;
  const todayDay = weeks.find((d) => d.date === today);
  // An overnight shift's open check-in belongs to yesterday's date after midnight.
  const mark = data.marks.find((m) => m.source === "portal" && m.checkIn && !m.checkOut) ?? data.marks.find((m) => m.date === today);
  const next = nextShift(weeks, today, mark);
  const polls = openPolls(data.items);
  const news = data.items.filter((i) => i.kind === "Announcement" && !i.archived && i.stage === "Open").slice(0, 3);
  const unconfirmed = next && !next.confirmed ? 1 : 0;
  const unanswered = polls.filter((p) => !p.vote).length;
  const { busy, run } = useBusy();

  return (
    <div className="space-y-4">
      <ProfileCard ctx={ctx} />

      <ScheduleChanged ctx={ctx} />

      {unconfirmed + unanswered > 0 ? (
        <div className="px-1">
          <div className={eyebrow}>📌 Pending for you · {unconfirmed + unanswered}</div>
          <ul className="mt-1.5 space-y-0.5 text-sm">
            {unconfirmed ? <li>• <b>1</b> confirm you are coming to your shift</li> : null}
            {unanswered ? <li>• <b>{unanswered}</b> holiday poll{unanswered > 1 ? "s" : ""} to answer</li> : null}
          </ul>
        </div>
      ) : null}

      {next ? (
        <section className={card}>
          <h2 className="text-lg font-bold">Your next shift</h2>
          <div className="mt-1 text-3xl font-bold tracking-tight">{span(next.shift)}</div>
          {next.ot ? <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">Overtime</span> : null}
          <p className="mt-2 text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{longDate(next.date)}.</span>{" "}
            {next.confirmed
              ? "You confirmed you are coming. Thank you!"
              : "Please confirm you are coming as soon as possible, and at the latest 2 hours before your shift, so your Team Lead can plan the shift."}
          </p>
          {next.confirmed ? (
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
              <CheckCircle2 className="size-5" /> Confirmed
            </div>
          ) : (
            <Button className="mt-3 h-12 w-full rounded-full text-base" disabled={busy === "confirm"}
              onClick={() => run("confirm", async () => {
                await send(ctx, "confirm", { date: next.date, expectedShift: next.shift, ot: next.ot });
                await ctx.refresh();
              }, "Shift confirmed")}>
              {busy === "confirm" ? <Loader2 className="size-5 animate-spin" /> : "✅"} I confirm I&apos;m coming
            </Button>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            If you cannot come, use{" "}
            <button className="font-medium text-primary underline" onClick={() => ctx.go("requests")}>Report an issue to your Team Lead</button>.
          </p>
        </section>
      ) : null}

      {polls.map((p) => <PollCard key={p.id} ctx={ctx} poll={p} />)}

      {news.map((n) => (
        <section key={n.id} className={card}>
          <div className="flex items-center gap-2 font-bold"><Megaphone className="size-4 text-primary" /> Announcement · {shortDate(n.date)}</div>
          <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{n.text}</p>
        </section>
      ))}

      <section className={card}>
        <div className={eyebrow}>Today · {longDate(today)}</div>
        <div className="mt-1 text-2xl font-bold">{todayDay ? dayLabel(todayDay) : "—"}</div>
        {todayDay?.holiday ? <div className="text-sm text-amber-700 dark:text-amber-400">🎉 {todayDay.holiday}</div> : null}
        {todayDay?.kind !== "work" && next ? (
          <div className="text-sm text-muted-foreground">Next shift: {shortDate(next.date)} · {span(next.shift)}</div>
        ) : null}
        <ShiftTeam ctx={ctx} />
      </section>

      <CheckIn ctx={ctx} today={today} todayDay={todayDay} mark={mark} />

      {next ? (
        <button onClick={() => ctx.go("schedule")}
          className={`${card} flex w-full items-center gap-2 text-left text-sm hover:bg-muted/40`}>
          <CalendarDays className="size-4 text-primary" />
          <span className="text-muted-foreground">Next:</span>
          <span className="font-semibold">{shortDate(next.date)} · {span(next.shift)}</span>
          <span className="ml-auto flex items-center font-semibold text-primary">Schedule <ChevronRight className="size-4" /></span>
        </button>
      ) : null}
    </div>
  );
}

function ShiftTeam({ ctx }: { ctx: Ctx }) {
  const t = ctx.data.portal.shiftTeam;
  if (!t.crew.length && !t.depot.length) return null;
  return (
    <div className="mt-4 border-t pt-3">
      <div className={eyebrow}>Your shift team{t.code ? ` · ${t.code}` : ""}</div>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {t.depot.length ? (
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Depot specialist</div>
            <div className="text-sm font-medium">{t.depot.map((d) => `${d.name}${d.shift ? ` (${d.shift})` : ""}`).join(" / ")}</div>
          </div>
        ) : null}
        {t.crew.length ? (
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Your crew</div>
            <div className="text-sm font-medium">{t.crew.map((c) => `${c.name} (${c.role})`).join(" / ")}</div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function PollCard({ ctx, poll }: { ctx: Ctx; poll: Item }) {
  const { busy, run } = useBusy();
  const vote = (text: "Yes" | "No", ok: string) =>
    run(text, async () => { await send(ctx, "vote", { id: poll.id, version: poll.version, text }); await ctx.refresh(); }, ok);
  return (
    <section className={card}>
      <h3 className="text-lg font-bold">🙋 Volunteers wanted · {longDate(poll.date)}</h3>
      <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{poll.text}</p>
      {poll.selected ? (
        <>
          <p className="mt-3 font-semibold text-emerald-700 dark:text-emerald-400">✅ You were selected to work this day. Check your schedule.</p>
          <Button variant="outline" className="mt-2 rounded-full" disabled={!!busy}
            onClick={() => vote("No", "Your Team Lead has been told you can't work this day")}>
            ↩️ I can&apos;t work this day anymore
          </Button>
        </>
      ) : poll.vote ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold">{poll.vote === "Yes" ? "✋ You volunteered. Your Team Lead will confirm." : "🏖️ You answered: day off."}</span>
          <Button variant="ghost" size="sm" disabled={!!busy}
            onClick={() => vote(poll.vote === "Yes" ? "No" : "Yes", "Answer changed")}>
            Change answer
          </Button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" className="h-11 rounded-full px-5" disabled={!!busy} onClick={() => vote("Yes", "Thanks for volunteering")}>
            ✋ Yes, I volunteer
          </Button>
          <Button variant="outline" className="h-11 rounded-full px-5" disabled={!!busy} onClick={() => vote("No", "Answer saved")}>
            🏖️ No, day off
          </Button>
        </div>
      )}
    </section>
  );
}

function CheckIn({ ctx, today, todayDay, mark }: { ctx: Ctx; today: string; todayDay?: PortalDay; mark?: Mark }) {
  const { data } = ctx;
  const { busy, run } = useBusy();
  const [locNote, setLocNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [away, setAway] = useState<Where | null>(null);
  const [result, setResult] = useState<"pass" | "fail" | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const portalMark = mark && mark.source === "portal" ? mark : undefined;
  const clocked = !!mark?.checkIn;
  const proof = !!portalMark?.driverProofAt;
  const breath = !!portalMark?.breathRequestedAt;
  const finished = !!mark?.checkOut;
  const step = !clocked ? 1 : !proof ? 2 : 3;
  const [tab, setTab] = useState<number | null>(null);
  // Steps unlock in order: Alertmeter only after the Chronomaster check-in,
  // Breathalyzer only after the Alertmeter photo. A locked step never shows.
  const shown = Math.min(tab ?? step, step);
  const onLeave = todayDay && ["vacation", "sick", "leave"].includes(todayDay.kind);
  const disabled = !data.native;

  /** Where the driver is, checked against the depot before a check-in or
   *  check-out. Outside the radius → popup with distance and direction, and
   *  nothing is sent (the server refuses it anyway). */
  async function position() {
    if (!data.fenced) return { ok: true as const, position: undefined };
    const p = await getPosition();
    const r = (await send(ctx, "locate", { position: p })) as unknown as Where;
    if (r.fenced && !r.inside) { setAway(r); return { ok: false as const }; }
    return { ok: true as const, position: p };
  }

  return (
    <section className="space-y-3">
      <AwayDialog where={away} onClose={() => setAway(null)} />
      <h2 className="px-1 text-xl font-bold">Daily check-in · {shortDate(today)}</h2>
      <div className="grid grid-cols-3 gap-2">
        {["Chronomaster", "Alertmeter", "Breathalyzer"].map((label, i) => {
          const n = i + 1, done = n < step || (n === 3 && breath), locked = n > step;
          return (
            <button key={label} onClick={() => setTab(n)} disabled={locked}
              title={locked ? `Complete step ${n - 1} first` : undefined}
              className={`flex items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-xs font-semibold transition sm:text-sm ${
                shown === n ? "border-primary bg-primary text-primary-foreground"
                : done ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300"
                : locked ? "cursor-not-allowed border-dashed bg-muted/50 text-muted-foreground/60" : "bg-card text-muted-foreground"}`}>
              {locked ? <Lock className="size-3" /> : null}{done ? "✓ " : `${n} · `}{label}
            </button>
          );
        })}
      </div>

      {disabled ? (
        <Note tone="info">Check-in here isn&apos;t switched on for your project yet. Keep using your usual Daily check until your Team Lead tells you.</Note>
      ) : onLeave ? (
        <Note tone="warn">You are on leave today. Only check in if your Team Lead asked you to work.</Note>
      ) : todayDay && todayDay.kind !== "work" && !clocked ? (
        <Note tone="warn">You are scheduled off today. Only check in if you are working.</Note>
      ) : null}
      {locNote ? <Note tone={locNote.ok ? "ok" : "error"}>{locNote.text}</Note> : null}

      {shown === 1 ? (
        <div className={card}>
          <StepTitle n={1} title="Chronomaster" />
          {clocked ? (
            <Done>Checked in at {mark!.checkIn}{mark!.shift ? ` · shift ${span(mark!.shift)}` : ""}</Done>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Clock in on Chronomaster first. Then come back and confirm.</p>
              <div className="mt-3 space-y-2">
                <Button asChild variant="outline" className="rounded-full">
                  <a href={CHRONOMASTER} target="_blank" rel="noreferrer">Open Chronomaster <ExternalLink className="size-3.5" /></a>
                </Button>
                <Button className="h-12 w-full rounded-full text-base" disabled={disabled || !!busy}
                  onClick={() => run("in", async () => {
                    setLocNote(null);
                    const where = await position();
                    if (!where.ok) return false;
                    await send(ctx, "in", { position: where.position });
                    setTab(null);
                    await ctx.refresh();
                    toast.success("Checked in");
                  })}>
                  {busy === "in" ? <Loader2 className="size-5 animate-spin" /> : null} I have clocked in on Chronomaster
                </Button>
                <Button variant="outline" size="sm" className="rounded-full" disabled={!!busy}
                  onClick={() => run("loc", async () => {
                    setLocNote(null);
                    try {
                      const p = await getPosition();
                      const r = (await send(ctx, "locate", { position: p })) as unknown as Where;
                      if (r.fenced && !r.inside) setAway(r);
                      setLocNote(!r.fenced
                        ? { ok: true, text: "📍 Location works. Your depot has no location check, so you can check in from anywhere." }
                        : r.inside
                          ? { ok: true, text: `📍 You are at the depot (${r.distance} m away, accuracy ${r.accuracy} m). You can check in.` }
                          : { ok: false, text: r.imprecise
                            ? `📍 Your location is only accurate to ${r.accuracy} m (needs ${r.radius} m or better).`
                            : `📍 You are ${r.distance} m from the depot. Move about ${r.move} m ${r.direction}.` });
                    } catch (e) { setLocNote({ ok: false, text: errText(e) }); }
                  })}>
                  <MapPin className="size-4" /> Test my location
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {shown === 2 ? (
        <div className={card}>
          <StepTitle n={2} title="Alertmeter" />
          {proof ? (
            <Done>
              Photo sent{portalMark?.driverAlertMeter ? ` · you reported ${portalMark.driverAlertMeter === "pass" ? "Passed" : "Failed"}` : ""}
              {portalMark?.alertMeter ? ` · staff checked: ${portalMark.alertMeter === "pass" ? "Passed" : "Failed"}` : ""}
            </Done>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Do the Alertmeter test and take a photo of the result, showing your name and the time.</p>
              <Button asChild variant="outline" className="mt-3 rounded-full">
                <a href={ALERTMETER} target="_blank" rel="noreferrer">Open or download Alertmeter <ExternalLink className="size-3.5" /></a>
              </Button>
              <div className="mt-4 text-sm font-semibold">Alertmeter result</div>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                {(["pass", "fail"] as const).map((r) => (
                  <button key={r} onClick={() => setResult(r)}
                    className={`h-12 rounded-xl border text-base font-semibold transition ${
                      result === r ? (r === "pass" ? "border-emerald-600 bg-emerald-600 text-white" : "border-red-600 bg-red-600 text-white") : "bg-card hover:bg-muted"}`}>
                    {r === "pass" ? "Passed" : "Failed"}
                  </button>
                ))}
              </div>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" capture="environment" className="hidden"
                onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
              <button onClick={() => fileRef.current?.click()}
                className="mt-3 flex w-full flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-center hover:bg-muted/40">
                <Camera className="size-6 text-muted-foreground" />
                <span className="font-semibold">{photo ? photo.name : "Take or choose the photo"}</span>
                <span className="text-xs text-muted-foreground">Your Alertmeter result with your name and the time</span>
              </button>
              <Button className="mt-3 h-12 w-full rounded-full text-base" disabled={disabled || !clocked || !result || !photo || !!busy}
                onClick={() => run("proof", async () => {
                  const documentId = await uploadDoc(ctx.employeeId, photo!, `Alertmeter ${today}`);
                  await send(ctx, "alertProof", { date: mark!.date, documentId, alertMeter: result });
                  setPhoto(null); setTab(null);
                  await ctx.refresh();
                }, "Alertmeter photo sent")}>
                {busy === "proof" ? <Loader2 className="size-5 animate-spin" /> : null} Upload photo
              </Button>
              {!clocked ? <p className="mt-2 text-xs text-muted-foreground">Do step 1 first.</p> : null}
            </>
          )}
        </div>
      ) : null}

      {shown === 3 ? (
        <div className={card}>
          <StepTitle n={3} title="Breathalyzer" />
          {portalMark?.breathalyzerValue != null ? (
            <Done>Result recorded by staff: {portalMark.breathalyzerValue.toFixed(2)}</Done>
          ) : breath ? (
            <p className="text-sm">🕒 Requested. A staff member will do your breathalyzer test and record the result.</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Ask for your breathalyzer test. A staff member does the test and records the result.</p>
              <Button className="mt-3 h-12 w-full rounded-full text-base" disabled={disabled || !proof || !!busy}
                onClick={() => run("breath", async () => {
                  await send(ctx, "breathRequest", { date: mark!.date });
                  await ctx.refresh();
                }, "Breathalyzer test requested")}>
                <Wind className="size-5" /> Request breathalyzer test
              </Button>
              {!proof ? <p className="mt-2 text-xs text-muted-foreground">Send the Alertmeter photo first.</p> : null}
            </>
          )}
        </div>
      ) : null}

      {clocked && portalMark ? (
        <div className={card}>
          {finished ? (
            <Done>Shift finished · checked out at {mark!.checkOut}</Done>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">When your shift ends, check out here.</p>
              <Button variant="outline" className="mt-2 h-11 w-full rounded-full" disabled={disabled || !!busy}
                onClick={() => run("out", async () => {
                  const where = await position();
                  if (!where.ok) return false;
                  await send(ctx, "out", { position: where.position });
                  await ctx.refresh();
                  toast.success("Checked out");
                })}>
                <LogOut className="size-4" /> Check out
              </Button>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}

function StepTitle({ n, title }: { n: number; title: string }) {
  return (
    <div className="mb-1.5 flex items-center gap-2">
      <span className="flex size-7 items-center justify-center rounded-full bg-foreground text-sm font-bold text-background">{n}</span>
      <h3 className="text-lg font-bold">{title}</h3>
    </div>
  );
}
function Done({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
      <CheckCircle2 className="size-5 shrink-0" /> <span>{children}</span>
    </div>
  );
}
function Note({ tone, children }: { tone: "warn" | "info" | "ok" | "error"; children: React.ReactNode }) {
  const t = {
    warn: "border-amber-400 bg-amber-50 text-amber-950 dark:bg-amber-500/10 dark:text-amber-200",
    info: "border-sky-400 bg-sky-50 text-sky-950 dark:bg-sky-500/10 dark:text-sky-200",
    ok: "border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200",
    error: "border-red-500 bg-red-50 text-red-900 dark:bg-red-500/10 dark:text-red-200",
  }[tone];
  return <div className={`rounded-lg border-l-4 px-3 py-2.5 text-sm ${t}`}>{children}</div>;
}

type Where = {
  fenced: boolean; inside: boolean; imprecise?: boolean; distance: number; accuracy: number;
  radius: number; move: number; direction: string; depot: { lat: number; lng: number };
};

/** Popup when the driver is too far from the depot (or GPS too imprecise). */
function AwayDialog({ where, onClose }: { where: Where | null; onClose: () => void }) {
  const maps = where ? `https://www.google.com/maps/dir/?api=1&destination=${where.depot.lat},${where.depot.lng}&travelmode=walking` : "#";
  return (
    <Dialog open={!!where} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><MapPin className="size-5 text-red-600" /> You are not at the depot</DialogTitle>
          <DialogDescription>Check-in and check-out only work within {where?.radius} m of the depot.</DialogDescription>
        </DialogHeader>
        {where ? (
          where.imprecise ? (
            <div className="space-y-2 text-sm">
              <p>Your phone&apos;s location is only accurate to <b>{where.accuracy} m</b>. It must be {where.radius} m or better.</p>
              <p className="text-muted-foreground">Turn on <b>precise location</b> for your browser, step outside or near a window, wait a few seconds and try again.</p>
              <p className="text-muted-foreground">Rough distance right now: about {where.distance} m.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-xl bg-muted p-3">
                  <div className="text-xs text-muted-foreground">You are</div>
                  <div className="text-2xl font-bold">{where.distance} m</div>
                  <div className="text-xs text-muted-foreground">from the depot</div>
                </div>
                <div className="rounded-xl bg-red-50 p-3 text-red-900 dark:bg-red-500/10 dark:text-red-200">
                  <div className="text-xs">Move about</div>
                  <div className="text-2xl font-bold">{where.move} m</div>
                  <div className="text-xs font-semibold">towards the {where.direction}</div>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">Location accuracy: {where.accuracy} m. When you are within {where.radius} m, press the button again.</p>
            </div>
          )
        ) : null}
        <DialogFooter className="gap-2 sm:justify-between">
          <Button asChild variant="outline"><a href={maps} target="_blank" rel="noreferrer"><Navigation className="size-4" /> Directions</a></Button>
          <Button onClick={onClose}>OK</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Your schedule changed" — days that differ from what the driver last saw,
 *  until they press Got it. */
function ScheduleChanged({ ctx }: { ctx: Ctx }) {
  const { changes } = ctx.data.portal;
  const { busy, run } = useBusy();
  if (!changes.length) return null;
  const label = (d: Pick<PortalDay, "kind" | "shift" | "ot">) =>
    d.kind === "work" ? `${span(d.shift ?? "")}${d.ot ? " · Overtime" : ""}` : dayLabel({ ...d, date: "" } as PortalDay);
  return (
    <section className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 shadow-sm dark:bg-amber-500/10">
      <h2 className="flex items-center gap-2 text-lg font-bold text-amber-950 dark:text-amber-100">
        <CalendarDays className="size-5" /> Your schedule changed
      </h2>
      <p className="text-sm text-amber-900/80 dark:text-amber-200/80">
        {changes.length === 1 ? "1 day was" : `${changes.length} days were`} changed since you last looked.
      </p>
      <ul className="mt-2 divide-y divide-amber-200 rounded-xl bg-background/70 text-sm dark:divide-amber-500/20">
        {changes.map((c) => (
          <li key={c.date} className="flex flex-wrap items-center gap-x-2 px-3 py-2">
            <span className="w-24 font-semibold">{shortDate(c.date)}</span>
            <span className="text-muted-foreground line-through">{label(c.before)}</span>
            <span aria-hidden>→</span>
            <span className="font-semibold">{label(c.after)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button className="rounded-full" disabled={!!busy}
          onClick={() => run("ack", async () => { await send(ctx, "ackSchedule"); await ctx.refresh(); })}>
          {busy === "ack" ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />} Got it
        </Button>
        <Button variant="outline" className="rounded-full" onClick={() => ctx.go("schedule")}>See my schedule</Button>
      </div>
      <p className="mt-2 text-xs text-amber-900/70 dark:text-amber-200/70">
        If a change is wrong or you can&apos;t work it, use Requests → Report an issue to your Team Lead.
      </p>
    </section>
  );
}
