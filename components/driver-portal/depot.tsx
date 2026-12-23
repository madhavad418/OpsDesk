"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw, Copy, KeyRound, Search, Wrench } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { type Ctx, card, dayMonth, shortDate, span, errText } from "./shared";

/* Depot tasks for Depot Ops specialists in the driver portal: breathalyzer
 * for drivers who have done Chronomaster + Alertmeter, giving out and taking
 * back car keys, where every key is, and the register of handovers. */

type Tab = "breath" | "cars" | "keys" | "register";
type ShiftOpt = { value: string; label: string; date: string };
type Base = { today: string; time: string; template: string; date: string; label: string; shifts: ShiftOpt[]; me: string };
type BreathRow = {
  employeeId: string; name: string; ldap: string; cohort: string;
  state: "leave" | "chrono" | "alert" | "ready" | "done"; leave?: string;
  markId?: string; checkIn?: string; proofAt?: string; proofOffset?: number; driverAlertMeter?: string; hasPhoto: boolean;
  breathResult?: "negative" | "positive"; breathAt?: string; breathBy?: string; locked: boolean;
};
type Log = {
  id: string; date: string; cohort: string; shift: string; car: string; plate: string; employeeId: string; ldap: string; name: string;
  givenAt: string; givenBy: string; retAt: string; checkedBy: string; key: string; bfl: string; check: string;
  problems: string[]; note: string; fix: string; fixNote: string; fixedAt: string; fixedBy: string;
};
type Car = { code: string; plate: string; out: boolean; blocked?: string };

const PROBLEMS = ["Exterior damage", "Interior dirty", "Low charge", "Warning light", "Sensor / camera", "Tyre", "Missing item", "Other"];
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const tabBtn = (on: boolean) =>
  `flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-semibold transition sm:text-sm ${
    on ? "border-[#141b34] bg-[#141b34] text-white" : "bg-card text-foreground hover:bg-muted"}`;

export function DepotTasks({ ctx }: { ctx: Ctx }) {
  const [tab, setTab] = useState<Tab>("breath");
  const [shift, setShift] = useState("");
  const [day, setDay] = useState(""); // "" = automatic
  const q = (view: Tab, extra = "") =>
    `/api/projects/${ctx.slug}/depot?employee=${ctx.employeeId}&view=${view}` +
    (shift ? `&shift=${encodeURIComponent(shift)}` : "") + (day ? `&date=${day}` : "") + extra;

  return (
    <section className="space-y-3 pt-2">
      <h2 className="px-1 text-2xl font-bold">Depot tasks</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <button className={tabBtn(tab === "breath")} onClick={() => setTab("breath")}>🍺 Breathalyzer</button>
        <button className={tabBtn(tab === "cars")} onClick={() => setTab("cars")}>🚗 Cars &amp; keys</button>
        <button className={tabBtn(tab === "keys")} onClick={() => setTab("keys")}>🔑 Key finder</button>
        <button className={tabBtn(tab === "register")} onClick={() => setTab("register")}>📋 Car register</button>
      </div>
      {tab === "breath" ? <Breath url={q("breath")} ctx={ctx} shift={shift} setShift={setShift} day={day} setDay={setDay} />
        : tab === "cars" ? <Cars url={q("cars")} ctx={ctx} shift={shift} setShift={setShift} day={day} setDay={setDay} />
        : tab === "keys" ? <Keys url={q("keys")} />
        : <Register ctx={ctx} />}
    </section>
  );
}

type Pick = { shift: string; setShift: (s: string) => void; day: string; setDay: (d: string) => void };
const sel = "h-11 w-full rounded-xl border bg-card px-3 text-sm";

function ShiftPicker({ base, shift, setShift, day, setDay }: Pick & { base: Base }) {
  const days = [-1, 0, 1].map((n) => {
    const d = new Date(base.today + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n);
    const v = d.toISOString().slice(0, 10);
    return { v, label: `${shortDate(v)} (${n < 0 ? "yesterday" : n ? "tomorrow" : "today"})` };
  });
  return (
    <div>
      <div className="mb-1 px-1 text-sm font-medium">Shift you are working on</div>
      <div className="grid gap-2 sm:grid-cols-[1.6fr_1fr]">
        <select className={sel} value={shift || base.template} onChange={(e) => setShift(e.target.value)}>
          {base.shifts.map((s) => (
            <option key={s.value} value={s.value}>{s.label.toUpperCase()} · {span(s.value)} · {shortDate(day || s.date)}</option>
          ))}
        </select>
        <select className={sel} value={day} onChange={(e) => setDay(e.target.value)}>
          <option value="">Day: automatic</option>
          {days.map((d) => <option key={d.v} value={d.v}>{d.label}</option>)}
        </select>
      </div>
    </div>
  );
}

function Loading({ error, retry }: { error: string | null; retry: () => void }) {
  return (
    <div className={`${card} flex justify-center`}>
      {error ? <div className="text-center text-sm">{error}<br /><Button className="mt-2" size="sm" onClick={retry}>Try again</Button></div>
        : <Loader2 className="size-5 animate-spin text-muted-foreground" />}
    </div>
  );
}

/* ------------------------------ Breathalyzer ------------------------------ */

function Breath({ url, ctx, ...pick }: Pick & { url: string; ctx: Ctx }) {
  const { data, error, refresh, fetching } = useApi<Base & { rows: BreathRow[] }>(url);
  const [busy, setBusy] = useState<string | null>(null);
  const [photo, setPhoto] = useState<BreathRow | null>(null);
  const post = async (key: string, body: Record<string, unknown>, ok: string) => {
    setBusy(key);
    try {
      await apiSend(`/api/projects/${ctx.slug}/depot?employee=${ctx.employeeId}`, "POST", body);
      toast.success(ok);
      await refresh();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(null); }
  };
  const message = useMemo(() => (data ? breathMessage(data) : ""), [data]);
  // Depot operators have no OpsDesk bell: the list refreshes itself, and a
  // driver who becomes ready (photo sent) pops a toast and buzzes the phone.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 30_000);
    return () => clearInterval(t);
  }, [refresh]);
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const ready = data.rows.filter((r) => r.state === "ready");
    if (seen.current) {
      const fresh = ready.filter((r) => !seen.current!.has(r.employeeId));
      if (fresh.length) {
        toast.info(`🍺 Ready for breathalyzer: ${fresh.map((r) => r.name).join(", ")}`);
        navigator.vibrate?.(200);
      }
    }
    seen.current = new Set(ready.map((r) => r.employeeId));
  }, [data]);
  if (!data) return <Loading error={error} retry={refresh} />;
  const waiting = data.rows.filter((r) => r.state === "ready").length;
  const expected = data.rows.filter((r) => r.state !== "leave");
  const done = expected.filter((r) => r.state === "done").length;
  const pct = expected.length ? Math.round((done / expected.length) * 100) : 0;

  return (
    <div className="space-y-3">
      <ShiftPicker base={data} {...pick} />
      <div className={card}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-2xl font-bold">{data.label.toUpperCase()}</div>
            <div className="text-sm text-muted-foreground">{span(data.template)} · {shortDate(data.date)}</div>
          </div>
          <div className="text-2xl font-bold">{done}<span className="text-base text-muted-foreground"> / {expected.length}</span></div>
        </div>
        {waiting ? (
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
            <span className="size-2 animate-pulse rounded-full bg-amber-500" /> {waiting} waiting for breathalyzer
          </div>
        ) : null}
        <div className="mt-3 h-3 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "repeating-linear-gradient(-45deg,#141b34 0 8px,#e8b400 8px 16px)" }} />
        </div>
        <ul className="mt-3 divide-y">
          {data.rows.map((r) => (
            <li key={r.employeeId} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-3 ${r.state === "done" ? "-mx-2 rounded-lg bg-emerald-50/60 px-2 dark:bg-emerald-500/5" : ""}`}>
              <span className={`flex size-6 shrink-0 items-center justify-center rounded-md border text-sm ${r.state === "done" ? (r.breathResult === "positive" ? "border-red-600 bg-red-600 text-white" : "border-emerald-700 bg-emerald-700 text-white") : ""}`}>
                {r.state === "done" ? (r.breathResult === "positive" ? "!" : "✓") : ""}
              </span>
              <div className={`min-w-0 flex-1 ${r.state === "leave" || r.state === "chrono" ? "text-muted-foreground" : ""}`}>
                <div className="font-semibold">{r.name} <span className="text-xs font-normal text-muted-foreground">{r.ldap} {r.cohort}</span></div>
                <div className="text-xs text-muted-foreground">
                  {r.state === "leave" ? "On leave" : r.checkIn ? `Arrived ${r.checkIn}` : "Not arrived yet"}
                  {r.proofAt ? (
                    <span className="block">
                      Alertmeter photo {r.proofAt}
                      {r.proofOffset != null ? ` · ${r.proofOffset === 0 ? "at shift start" : `${Math.abs(r.proofOffset)} min ${r.proofOffset < 0 ? "before" : "after"} shift start`}` : ""}
                      {r.driverAlertMeter ? ` · ${r.driverAlertMeter === "pass" ? "Passed" : "Failed"}` : ""}
                    </span>
                  ) : null}
                  {r.proofAt && r.hasPhoto && r.markId ? (
                    <Button size="sm" variant="outline" className="mt-1.5 h-9 rounded-full" onClick={() => setPhoto(r)}>View photo</Button>
                  ) : null}
                </div>
              </div>
              <div className="ml-auto flex items-center gap-2 text-sm">
                {r.state === "leave" ? <span className="text-muted-foreground">{r.leave}</span>
                  : r.state === "chrono" ? <span className="text-muted-foreground">Waiting for Chronomaster</span>
                  : r.state === "alert" ? <span className="text-amber-700 dark:text-amber-400">Waiting for Alertmeter</span>
                  : r.state === "ready" ? (
                    <>
                      <Button size="sm" className="h-9 rounded-full bg-emerald-700 px-4 hover:bg-emerald-800" disabled={!!busy}
                        onClick={() => post(r.markId!, { action: "breath", id: r.markId, result: "negative" }, `${r.name}: negative`)}>
                        {busy === r.markId ? <Loader2 className="size-4 animate-spin" /> : null} Negative
                      </Button>
                      <Button size="sm" variant="destructive" className="h-9 rounded-full px-4" disabled={!!busy}
                        onClick={() => {
                          if (!window.confirm(`Record a POSITIVE breathalyzer for ${r.name}? The Team Lead is alerted immediately.`)) return;
                          void post(r.markId!, { action: "breath", id: r.markId, result: "positive" }, `${r.name}: positive, Team Lead alerted`);
                        }}>Positive</Button>
                    </>
                  ) : (
                    <>
                      <span className={`font-semibold ${r.breathResult === "positive" ? "text-red-600" : "text-emerald-700 dark:text-emerald-400"}`}>
                        {cap(r.breathResult ?? "")} {r.breathAt ?? ""}
                      </span>
                      {!r.locked ? (
                        <Button size="sm" variant="outline" className="h-9 rounded-full" disabled={!!busy}
                          onClick={() => post(r.markId!, { action: "undoBreath", id: r.markId }, "Result undone")}>Undo</Button>
                      ) : null}
                    </>
                  )}
              </div>
            </li>
          ))}
          {!data.rows.length ? <li className="py-6 text-center text-sm text-muted-foreground">No drivers on this shift.</li> : null}
        </ul>
      </div>
      <p className="px-1 text-sm text-muted-foreground">
        Drivers appear as ready once they have clocked in on Chronomaster and sent their Alertmeter photo. Check their Alertmeter photo and
        upload time, do the breathalyzer, then tap the result (Negative or Positive). A positive result alerts the Team Lead immediately.
        The list refreshes every 30 seconds.
      </p>
      <Button variant="outline" className="rounded-full" onClick={() => refresh()} disabled={fetching}>
        <RefreshCw className={`size-4 ${fetching ? "animate-spin" : ""}`} /> Refresh now
      </Button>
      <div className={card}>
        <h3 className="text-xl font-bold">Internal depot report message</h3>
        <p className="text-sm text-muted-foreground">Ready to copy and paste in the chat. It updates with the list above.</p>
        <Textarea readOnly value={message} rows={12} className="mt-3 font-mono text-sm" />
        <Button className="mt-3 h-11 w-full rounded-full" onClick={async () => {
          try { await navigator.clipboard.writeText(message); toast.success("Message copied"); }
          catch { toast.error("Could not copy. Select the text and copy it by hand."); }
        }}><Copy className="size-4" /> Copy message</Button>
      </div>
      <Dialog open={!!photo} onOpenChange={(o) => { if (!o) setPhoto(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Alertmeter · {photo?.name}{photo?.proofAt ? ` · ${photo.proofAt}` : ""}</DialogTitle></DialogHeader>
          {photo?.markId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img alt={`Alertmeter photo of ${photo.name}`} className="max-h-[70vh] w-full rounded-lg object-contain"
              src={`/api/projects/${ctx.slug}/depot?employee=${ctx.employeeId}&photo=${photo.markId}`} />
          ) : null}
          <p className="text-xs text-muted-foreground">Check that the name and the time are readable and match the driver.</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const pretty = (ldap: string, name: string) => (ldap ? cap(ldap) : name);
function breathMessage(d: Base & { rows: BreathRow[] }) {
  const lines = [`${d.label} : ${span(d.template).replace(" – ", " / ")}`, "Breathalyzer drivers ✅", ""];
  const done = d.rows.filter((r) => r.state === "done");
  for (const r of done) lines.push(`${pretty(r.ldap, r.name)} ${r.breathResult === "positive" ? "❌ POSITIVE" : "✅ 0.0"}`);
  const pending = d.rows.filter((r) => r.state === "ready" || r.state === "alert" || r.state === "chrono");
  if (pending.length) { lines.push(""); for (const r of pending) lines.push(`${pretty(r.ldap, r.name)}: pending`); }
  const off = d.rows.filter((r) => r.state === "leave");
  if (off.length) { lines.push(""); for (const r of off) lines.push(`${pretty(r.ldap, r.name)}: ${(r.leave ?? "leave").toLowerCase()}`); }
  return lines.join("\n");
}

/* ------------------------------- Cars & keys ------------------------------ */

type CarsData = Base & {
  people: { employeeId: string; name: string; ldap: string; cohort: string; checkIn?: string; log: Log | null }[];
  cars: Car[];
};

function Cars({ url, ctx, ...pick }: Pick & { url: string; ctx: Ctx }) {
  const { data, error, refresh } = useApi<CarsData>(url);
  const [busy, setBusy] = useState<string | null>(null);
  const [carFor, setCarFor] = useState<Record<string, string>>({});
  const [ret, setRet] = useState<Log | null>(null);
  if (!data) return <Loading error={error} retry={refresh} />;
  const free = data.cars.filter((c) => !c.out && !c.blocked);
  const given = data.people.filter((p) => p.log).length;
  const returned = data.people.filter((p) => p.log?.retAt).length;

  async function give(employeeId: string, name: string) {
    const car = (carFor[employeeId] ?? "").trim();
    if (!car) { toast.error("Type or pick the car number"); return; }
    setBusy(employeeId);
    try {
      await apiSend(`/api/projects/${ctx.slug}/depot?employee=${ctx.employeeId}`, "POST",
        { action: "give", employeeId, car, date: data!.date, shift: data!.template });
      toast.success(`Key ${car} given to ${name}`);
      setCarFor((m) => ({ ...m, [employeeId]: "" }));
      await refresh();
    } catch (e) { toast.error(errText(e)); } finally { setBusy(null); }
  }

  return (
    <div className="space-y-3">
      <ShiftPicker base={data} {...pick} />
      <div className={card}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-2xl font-bold">{data.label.toUpperCase()}</div>
            <div className="text-sm text-muted-foreground">{span(data.template)} · {shortDate(data.date)}</div>
          </div>
          <div className="flex items-center gap-1 text-2xl font-bold"><KeyRound className="size-6 text-amber-500" />{given}<span className="text-base text-muted-foreground"> / {data.people.length}</span></div>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          1) Give each driver a car with its key. 2) At the end of the shift, when they bring the key and the BFL, press <b>Return</b> and check the car.
          Returned: <b>{returned}</b> / {given}.
        </p>
        <datalist id="depot-cars">
          {free.map((c) => <option key={c.code} value={c.code}>{c.plate}</option>)}
        </datalist>
        <ul className="mt-2 divide-y">
          {data.people.map((p) => (
            <li key={p.employeeId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{p.name} <span className="text-xs font-normal text-muted-foreground">{p.ldap} {p.cohort}</span></div>
                {p.log ? (
                  <div className="text-xs text-muted-foreground">
                    🚗 <b className="text-foreground">{p.log.car}</b> {p.log.plate} · 🔑 {p.log.givenAt} by {p.log.givenBy}
                    {p.log.date !== data.date ? ` (${dayMonth(p.log.date)})` : ""}
                    {p.log.retAt ? <> · ↩ {p.log.retAt} by {p.log.checkedBy} · key {p.log.key === "Yes" ? "✓" : "✗"} · BFL {p.log.bfl === "Yes" ? "✓" : "✗"}</> : null}
                  </div>
                ) : null}
              </div>
              {!p.log ? (
                <div className="flex items-center gap-2">
                  <Input list="depot-cars" inputMode="numeric" placeholder="Car nº" className="h-10 w-28"
                    value={carFor[p.employeeId] ?? ""} onChange={(e) => setCarFor((m) => ({ ...m, [p.employeeId]: e.target.value }))} />
                  <Button className="h-10 rounded-full bg-[#141b34]" disabled={!!busy} onClick={() => give(p.employeeId, p.name)}>
                    {busy === p.employeeId ? <Loader2 className="size-4 animate-spin" /> : "🔑"} Give key
                  </Button>
                </div>
              ) : !p.log.retAt ? (
                <Button variant="outline" className="h-10 rounded-full" onClick={() => setRet(p.log)}>↩ Return</Button>
              ) : (
                <span className={`text-sm font-semibold ${p.log.check === "OK" ? "text-emerald-700" : "text-red-600"}`}>
                  {p.log.check === "OK" ? "✅ OK" : "❌ Not OK"}
                </span>
              )}
            </li>
          ))}
          {!data.people.length ? <li className="py-6 text-center text-sm text-muted-foreground">No drivers on this shift.</li> : null}
        </ul>
      </div>
      <ReturnDialog log={ret} ctx={ctx} onClose={() => setRet(null)} onDone={refresh} />
    </div>
  );
}

function ReturnDialog({ log, ctx, onClose, onDone }: { log: Log | null; ctx: Ctx; onClose: () => void; onDone: () => Promise<void> }) {
  const [key, setKey] = useState<"Yes" | "No" | "">("");
  const [bfl, setBfl] = useState<"Yes" | "No" | "">("");
  const [check, setCheck] = useState<"OK" | "Not OK" | "">("");
  const [problems, setProblems] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const reset = () => { setKey(""); setBfl(""); setCheck(""); setProblems([]); setNote(""); };
  const yesNo = (v: string, set: (x: "Yes" | "No") => void) => (
    <div className="grid grid-cols-2 gap-2">
      {(["Yes", "No"] as const).map((x) => (
        <button key={x} onClick={() => set(x)}
          className={`h-10 rounded-xl border text-sm font-semibold ${v === x ? (x === "Yes" ? "border-emerald-700 bg-emerald-700 text-white" : "border-red-600 bg-red-600 text-white") : "bg-card"}`}>{x}</button>
      ))}
    </div>
  );
  return (
    <Dialog open={!!log} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Return · car {log?.car} · {log?.name}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <div><div className="mb-1 font-medium">Key returned?</div>{yesNo(key, setKey)}</div>
          <div><div className="mb-1 font-medium">BFL returned?</div>{yesNo(bfl, setBfl)}</div>
          <div>
            <div className="mb-1 font-medium">Car check</div>
            <div className="grid grid-cols-2 gap-2">
              {(["OK", "Not OK"] as const).map((x) => (
                <button key={x} onClick={() => setCheck(x)}
                  className={`h-10 rounded-xl border text-sm font-semibold ${check === x ? (x === "OK" ? "border-emerald-700 bg-emerald-700 text-white" : "border-red-600 bg-red-600 text-white") : "bg-card"}`}>
                  {x === "OK" ? "✅ OK" : "❌ Not OK"}</button>
              ))}
            </div>
          </div>
          {check === "Not OK" ? (
            <div className="flex flex-wrap gap-1.5">
              {PROBLEMS.map((p) => (
                <button key={p} onClick={() => setProblems((l) => (l.includes(p) ? l.filter((x) => x !== p) : [...l, p]))}
                  className={`rounded-full border px-3 py-1 text-xs ${problems.includes(p) ? "border-red-600 bg-red-50 text-red-800" : ""}`}>{p}</button>
              ))}
            </div>
          ) : null}
          <Textarea placeholder={check === "Not OK" ? "What is wrong? (required if no problem is ticked)" : "Note (optional)"} value={note}
            onChange={(e) => setNote(e.target.value)} rows={2} />
          <Button className="h-11 w-full rounded-full" disabled={busy || !key || !bfl || !check}
            onClick={async () => {
              setBusy(true);
              try {
                await apiSend(`/api/projects/${ctx.slug}/depot?employee=${ctx.employeeId}`, "POST",
                  { action: "return", id: log!.id, key, bfl, check, problems, note });
                toast.success(`Car ${log!.car} returned`);
                reset(); onClose(); await onDone();
              } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
            }}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null} Save return
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------- Key finder ------------------------------- */

function Keys({ url }: { url: string }) {
  const { data, error, refresh, fetching } = useApi<Base & { keys: { code: string; plate: string; status: string; log: Log | null }[] }>(url);
  const [find, setFind] = useState("");
  const [all, setAll] = useState(false);
  if (!data) return <Loading error={error} retry={refresh} />;
  const out = data.keys.filter((k) => k.log && !k.log.retAt).length;
  const board = data.keys.filter((k) => k.log?.retAt).length;
  const term = find.trim().toUpperCase();
  const list = term ? data.keys.filter((k) => k.code.toUpperCase().includes(term) || (k.plate ?? "").includes(term)) : all ? data.keys : [];
  return (
    <div className={card}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xl font-bold">🔑 Key finder</h3>
        <Button variant="outline" size="sm" className="rounded-full" onClick={() => refresh()} disabled={fetching}>
          <RefreshCw className={`size-4 ${fetching ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>
      <div className="relative mt-3">
        <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
        <Input className="h-11 pl-9" placeholder="Key number or plate (e.g. 11117 or S3814BCN)" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>
      <button className="mt-2 py-2 text-left text-sm" aria-expanded={all && !term} onClick={() => { if (term) { setFind(""); setAll(true); } else setAll((v) => !v); }}>
        {all && !term ? "▼" : "▶"} All keys ({data.keys.length}) · 🚗 {out} with drivers · ✅ {board} on the board · {data.keys.length - out - board} no record
      </button>
      {list.length ? (
        <table className="mt-2 w-full text-sm">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1">Key</th><th>Plate</th><th>Where</th></tr></thead>
          <tbody>
            {list.map((k) => (
              <tr key={k.code} className={`border-t ${k.log && !k.log.retAt ? "bg-amber-50/70 dark:bg-amber-500/5" : k.log ? "bg-emerald-50/60 dark:bg-emerald-500/5" : ""}`}>
                <td className="py-2 font-bold">{k.code}</td>
                <td>{k.plate}</td>
                <td className="py-2">
                  {!k.log ? <span className="text-muted-foreground">No record</span>
                    : !k.log.retAt ? <>🚗 With <b>{k.log.name}</b> · given {dayMonth(k.log.date)} {k.log.givenAt} by {k.log.givenBy}</>
                    : <>✅ On the board <span className="text-xs text-muted-foreground">(returned {dayMonth(k.log.date)} at {k.log.retAt})</span></>}
                  {k.status !== "operational" ? <span className="ml-1 text-xs text-red-600">· {k.status.replace("_", " ")}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : term ? <p className="mt-3 text-sm text-muted-foreground">No key or plate matches “{find}”.</p>
        : <p className="mt-1 text-sm text-muted-foreground">Type the number of the key (e.g. 11117) or the plate.</p>}
    </div>
  );
}

/* ------------------------------ Car register ------------------------------ */

function Register({ ctx }: { ctx: Ctx }) {
  const monthStart = () => { const d = new Date(); d.setDate(1); return d.toLocaleDateString("en-CA"); };
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [who, setWho] = useState("");
  const [car, setCar] = useState("");
  const [result, setResult] = useState("");
  const [fixing, setFixing] = useState<Log | null>(null);
  const { data, error, refresh } = useApi<Base & { from: string; to: string; logs: Log[] }>(
    `/api/projects/${ctx.slug}/depot?employee=${ctx.employeeId}&view=register&from=${from}&to=${to}`,
  );
  if (!data) return <Loading error={error} retry={refresh} />;
  const people = [...new Set(data.logs.flatMap((l) => [l.givenBy, l.checkedBy]).filter(Boolean))].sort();
  const cars = [...new Set(data.logs.map((l) => l.car))].sort();
  const logs = data.logs.filter((l) =>
    (!who || l.givenBy === who || l.checkedBy === who) && (!car || l.car === car) &&
    (!result || (result === "ok" ? l.check === "OK" : result === "notok" ? l.check === "Not OK"
      : result === "notfixed" ? l.check === "Not OK" && l.fix !== "Yes" : !l.retAt || l.key === "No" || !l.check)));
  const summary = people.map((p) => ({
    p, given: data.logs.filter((l) => l.givenBy === p).length, checked: data.logs.filter((l) => l.checkedBy === p).length,
    notOk: data.logs.filter((l) => l.checkedBy === p && l.check === "Not OK").length,
  }));
  return (
    <div className={card}>
      <h3 className="text-xl font-bold">📋 Car register</h3>
      <p className="text-sm text-muted-foreground">Who gave each key, who received it and checked the car, and what was found. Use the filters to see what each Depot Specialist did.</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="text-sm">From <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-sm">To <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <div className="mt-2 space-y-2">
        <select className={sel} value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">All Depot Specialists</option>
          {people.map((p) => <option key={p}>{p}</option>)}
        </select>
        <select className={sel} value={car} onChange={(e) => setCar(e.target.value)}>
          <option value="">All cars</option>
          {cars.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select className={sel} value={result} onChange={(e) => setResult(e.target.value)}>
          <option value="">All results</option>
          <option value="ok">✅ OK</option>
          <option value="notok">❌ Not OK</option>
          <option value="notfixed">🔧 Not OK, not fixed</option>
          <option value="open">⏳ Key not returned / not checked</option>
        </select>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer">👥 Summary per Depot Specialist ({dayMonth(data.from)} → {dayMonth(data.to)})</summary>
        <table className="mt-2 w-full">
          <thead><tr className="text-left text-xs text-muted-foreground"><th>Name</th><th>Keys given</th><th>Cars checked</th><th>Not OK</th></tr></thead>
          <tbody>{summary.map((s) => <tr key={s.p} className="border-t"><td className="py-1">{s.p}</td><td>{s.given}</td><td>{s.checked}</td><td>{s.notOk}</td></tr>)}</tbody>
        </table>
      </details>
      <div className="mt-2 text-xs text-muted-foreground">{logs.length} of {data.logs.length}</div>
      <ul className="mt-1 space-y-2">
        {logs.map((l) => (
          <li key={l.id} className={`flex flex-wrap gap-x-4 gap-y-1 border-l-4 py-1.5 pl-3 text-sm ${l.check === "OK" ? "border-emerald-700" : l.check === "Not OK" ? "border-red-600" : "border-amber-500"}`}>
            <div className="min-w-44">
              🚗 <b>{l.car}</b> · {dayMonth(l.date)} · {l.cohort}
              <div className="text-xs text-muted-foreground">Driver <b className="text-foreground">{l.name}</b></div>
            </div>
            <div className="text-xs">
              🔑 {l.givenAt} by <b>{l.givenBy}</b>
              {l.retAt ? <div>↩ {l.retAt} by <b>{l.checkedBy}</b> · key {l.key === "Yes" ? "✓" : "✗"} · BFL {l.bfl === "Yes" ? "✓" : "✗"}</div> : <div className="text-amber-700">⏳ Not returned yet</div>}
              {l.problems.length || l.note ? <div className="text-muted-foreground">{[l.problems.join(", "), l.note].filter(Boolean).join(" · ")}</div> : null}
              {l.fix === "Yes" ? <div className="text-emerald-700">🔧 Fixed {l.fixedAt} by {l.fixedBy}{l.fixNote ? ` · ${l.fixNote}` : ""}</div> : null}
            </div>
            <div className="ml-auto text-sm font-semibold">
              {l.check === "OK" ? "✅ OK" : l.check === "Not OK" ? (
                <span className="text-red-600">❌ Not OK
                  {l.fix !== "Yes" ? <button className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-foreground underline" onClick={() => setFixing(l)}><Wrench className="size-3" />Mark fixed</button> : null}
                </span>
              ) : null}
            </div>
          </li>
        ))}
        {!logs.length ? <li className="py-6 text-center text-sm text-muted-foreground">Nothing in this range.</li> : null}
      </ul>
      <FixDialog log={fixing} ctx={ctx} onClose={() => setFixing(null)} onDone={refresh} />
    </div>
  );
}

function FixDialog({ log, ctx, onClose, onDone }: { log: Log | null; ctx: Ctx; onClose: () => void; onDone: () => Promise<void> }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={!!log} onOpenChange={(o) => { if (!o) { setNote(""); onClose(); } }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Car {log?.car} fixed</DialogTitle></DialogHeader>
        <Textarea placeholder="What was done (optional)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
        <Button className="h-11 w-full rounded-full" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            await apiSend(`/api/projects/${ctx.slug}/depot?employee=${ctx.employeeId}`, "POST", { action: "fix", id: log!.id, note });
            toast.success(`Car ${log!.car} marked fixed`);
            setNote(""); onClose(); await onDone();
          } catch (e) { toast.error(errText(e)); } finally { setBusy(false); }
        }}>{busy ? <Loader2 className="size-4 animate-spin" /> : null} Mark fixed</Button>
      </DialogContent>
    </Dialog>
  );
}
