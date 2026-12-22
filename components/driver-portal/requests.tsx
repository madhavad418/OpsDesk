"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, Paperclip, Plus, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiSend } from "@/hooks/use-api";
import {
  type Ctx, type Item, card, eyebrow, dayMonth, rangeDate, span, send, uploadDoc, errText, ProfileCard,
  UploadProgress, type UploadStage,
} from "./shared";

const LEAVE = "Vacation / leave";
const TOPICS = [LEAVE, "Shift change", "Day off", "Overtime", "Partial shift", "Payroll", "Pleo card",
  "Document request", "Attendance correction", "Other"] as const;
const ONE_DAY = new Set(["Shift change", "Day off", "Overtime"]);
const ACTIVE = new Set(["HR", "Operations", "Open", "Approved"]);

/** Worker-facing status of a request, by workflow stage. */
const STAGE: Record<string, { icon: string; text: string; tone: string }> = {
  HR: { icon: "📨", text: "Sent · with HR", tone: "text-sky-700 dark:text-sky-300" },
  Operations: { icon: "✅", text: "HR checked · with Operations", tone: "text-sky-700 dark:text-sky-300" },
  Open: { icon: "📨", text: "Sent to your Team Lead", tone: "text-sky-700 dark:text-sky-300" },
  Approved: { icon: "✅", text: "Approved", tone: "text-emerald-700 dark:text-emerald-400" },
  Applied: { icon: "📅", text: "Approved · added to your schedule", tone: "text-emerald-700 dark:text-emerald-400" },
  Denied: { icon: "❌", text: "Not approved", tone: "text-red-700 dark:text-red-400" },
  Closed: { icon: "✔️", text: "Closed", tone: "text-muted-foreground" },
};
const LEAVE_STATUS: Record<string, { icon: string; text: string; tone: string }> = {
  pending: { icon: "📨", text: "Sent · waiting for approval", tone: "text-sky-700 dark:text-sky-300" },
  approved: { icon: "✅", text: "Approved", tone: "text-emerald-700 dark:text-emerald-400" },
  rejected: { icon: "❌", text: "Not approved", tone: "text-red-700 dark:text-red-400" },
  cancelled: { icon: "✔️", text: "Cancelled", tone: "text-muted-foreground" },
};
const sent = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).replace(",", "") : "";

export function RequestsView({ ctx }: { ctx: Ctx }) {
  const own = ctx.data.items.filter((i) => i.kind !== "Poll" && i.kind !== "Announcement");
  const leaves = ctx.data.portal.leaveRequests;
  const [tab, setTab] = useState<"progress" | "finished" | "all">("progress");
  const inProgress = own.filter((i) => ACTIVE.has(i.stage)).length + leaves.filter((l) => l.status === "pending").length;
  const total = own.length + leaves.length;
  const shownItems = own.filter((i) => tab === "all" || (tab === "progress") === ACTIVE.has(i.stage));
  const shownLeaves = leaves.filter((l) => tab === "all" || (tab === "progress") === (l.status === "pending"));
  const vac = ctx.data.portal.vacation;

  return (
    <div className="space-y-4">
      <ProfileCard ctx={ctx} />

      <div className={`${eyebrow} px-1`}>Ask something new</div>
      <details className={card}>
        <summary className="cursor-pointer font-bold">Report an issue to your Team Lead</summary>
        <IssueForm ctx={ctx} />
      </details>
      <details className={card}>
        <summary className="cursor-pointer font-bold">➕ New request · vacation, payroll, Pleo card, documents…</summary>
        <NewRequestForm ctx={ctx} />
      </details>

      <section className={card}>
        <h2 className="text-xl font-bold">📋 My requests</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {([["progress", `In progress (${inProgress})`], ["finished", `Finished (${total - inProgress})`], ["all", `All (${total})`]] as const).map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)}
              className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${tab === k ? "border-foreground bg-foreground text-background" : "hover:bg-muted"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="mt-3 divide-y">
          {shownLeaves.map((l) => {
            const st = LEAVE_STATUS[l.status] ?? LEAVE_STATUS.pending;
            return (
              <div key={l.id} className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 text-sm">
                    <span className="mr-1.5 rounded bg-foreground px-1.5 py-0.5 font-mono text-[11px] font-bold text-background">#{l.id.slice(-6).toUpperCase()}</span>
                    <b>{l.category}</b> · {dayMonth(l.from)}{l.to !== l.from ? ` → ${dayMonth(l.to)}` : ""}{l.days ? ` (${l.days} day${l.days > 1 ? "s" : ""})` : ""}
                    {l.reason ? <span className="text-muted-foreground"> · {l.reason}</span> : null}
                  </div>
                  <div className={`text-xs font-medium ${st.tone}`}>
                    {st.icon} {l.status === "pending" && l.hrCleared ? "HR checked · with Operations" : st.text}
                  </div>
                </div>
                {l.note ? <p className="mt-1 text-xs text-muted-foreground">Note: {l.note}</p> : null}
                <div className="mt-0.5 text-[11px] text-muted-foreground">Sent {sent(l.createdAt)}</div>
              </div>
            );
          })}
          {shownItems.map((i) => <RequestRow key={i.id} ctx={ctx} item={i} />)}
          {!shownItems.length && !shownLeaves.length ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing here.</p>
          ) : null}
        </div>
      </section>

      <details className={card} open>
        <summary className="cursor-pointer text-lg font-bold">🏖️ My vacation days <span className="ml-1 rounded bg-muted px-1.5 text-sm">{vac.days}</span></summary>
        <p className="mt-2">Vacation days given in {vac.year}: <b>{vac.days}</b></p>
        {vac.ranges.length ? (
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
            {vac.ranges.map((r) => (
              <li key={r.from}>{rangeDate(r.from).replace(/ \d{4}$/, "")}{r.to !== r.from ? ` → ${rangeDate(r.to).replace(/ \d{4}$/, "")}` : ""} <span className="text-muted-foreground">({r.days} day{r.days > 1 ? "s" : ""})</span></li>
            ))}
          </ul>
        ) : null}
        <p className="mt-2 text-xs text-muted-foreground">
          Counted from your schedule and approved vacation. Days off and public holidays are not counted. If something is wrong, send a request.
        </p>
      </details>
    </div>
  );
}

function RequestRow({ ctx, item }: { ctx: Ctx; item: Item }) {
  const st = STAGE[item.stage] ?? STAGE.HR;
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<"change" | "reply" | null>(null);
  const [text, setText] = useState("");
  const [upload, setUpload] = useState<UploadStage | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const replies = item.history.filter((h) => (h.action === "reply" || h.action === "deny") && h.note);
  const active = ACTIVE.has(item.stage);

  async function act(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    try { await fn(); toast.success(ok); setMode(null); setText(""); await ctx.refresh(); }
    catch (e) { toast.error(errText(e)); }
    finally { setBusy(null); }
  }

  return (
    <div className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 text-sm">
          <span className="mr-1.5 rounded bg-foreground px-1.5 py-0.5 font-mono text-[11px] font-bold text-background">#{item.id.slice(-6).toUpperCase()}</span>
          <b>{item.kind}</b> · {dayMonth(item.date)}{item.endDate ? ` → ${dayMonth(item.endDate)}` : ""}
          {item.shift ? ` · ${span(item.shift)}` : ""}{item.minutes ? ` · ${item.minutes} min` : ""} · {item.text}
        </div>
        <div className={`text-xs font-medium ${st.tone}`}>{st.icon} {st.text}</div>
      </div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">Sent {sent(item.createdAt)}</div>
      {item.documents.length ? (
        <div className="mt-1 flex flex-wrap gap-x-3 text-xs">
          {item.documents.map((d) => <span key={d.id} className="flex items-center gap-1 text-muted-foreground"><Paperclip className="size-3" />{d.title}</span>)}
        </div>
      ) : null}
      {replies.map((r, i) => (
        <div key={i} className="mt-1.5 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
          <b>{r.actor}</b>{r.action === "deny" ? " (reason)" : ""}: {r.note}
        </div>
      ))}
      {active ? (
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium">
          <input ref={fileRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) act("doc", async () => {
                try {
                  const documentId = await uploadDoc(ctx.employeeId, f, `${item.kind} · ${f.name}`.slice(0, 120), setUpload);
                  setUpload({ phase: "saving" });
                  await send(ctx, "attach", { id: item.id, version: item.version, documentId });
                } finally {
                  setUpload(null);
                }
              }, "Document added");
            }} />
          <button className="text-primary underline disabled:opacity-50" disabled={!!busy} onClick={() => fileRef.current?.click()}>
            {busy === "doc" ? "Uploading…" : "+ Add document"}
          </button>
          {item.stage !== "Open" ? (
            <button className="text-primary underline" onClick={() => setMode(mode === "change" ? null : "change")}>🔁 Ask to change / cancel</button>
          ) : null}
          <button className="text-primary underline" onClick={() => setMode(mode === "reply" ? null : "reply")}>💬 Reply</button>
        </div>
      ) : null}
      {upload ? <div className="mt-2 max-w-sm"><UploadProgress stage={upload} label="document" /></div> : null}
      {mode ? (
        <div className="mt-2 space-y-2">
          <Textarea rows={2} maxLength={1500} value={text} onChange={(e) => setText(e.target.value)}
            placeholder={mode === "change" ? "What should change, or why cancel?" : "Write your message"} />
          <Button size="sm" disabled={!text.trim() || !!busy}
            onClick={() => act(mode, () => send(ctx, mode === "change" ? "changeRequest" : "reply", { id: item.id, version: item.version, text }),
              mode === "change" ? "Change requested" : "Message sent")}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Send
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function IssueForm({ ctx }: { ctx: Ctx }) {
  const [date, setDate] = useState(ctx.data.date);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form className="mt-3 space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      try {
        await send(ctx, "create", { kind: "Issue", date, text });
        toast.success("Sent to your Team Lead");
        setText("");
        await ctx.refresh();
      } catch (err) { toast.error(errText(err)); } finally { setBusy(false); }
    }}>
      <p className="text-sm text-muted-foreground">Can&apos;t come, running late, a problem with the car or anything else your Team Lead should know.</p>
      <Field label="Day"><Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="What happened?"><Textarea required rows={3} maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <Button disabled={busy || !text.trim()} className="rounded-full">{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Send to Team Lead</Button>
    </form>
  );
}

function NewRequestForm({ ctx }: { ctx: Ctx }) {
  const { templates, leaveCategories } = ctx.data.portal;
  const [topic, setTopic] = useState<(typeof TOPICS)[number]>(LEAVE);
  const [f, setF] = useState({ date: ctx.data.date, endDate: "", shift: templates[0] ?? "", minutes: "", text: "", category: leaveCategories[0]?.id ?? "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState<UploadStage | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const isLeave = topic === LEAVE;
  const needsShift = topic === "Shift change" || topic === "Overtime";
  const needsMinutes = topic === "Partial shift" || topic === "Overtime";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (isLeave) {
        if (!file) throw new Error("Attach a supporting document (for vacation, your signed request or any proof).");
        const documentId = await uploadDoc(ctx.employeeId, file, `Leave request · ${file.name}`.slice(0, 120), setUpload);
        setUpload({ phase: "saving" });
        await apiSend("/api/me/leave", "POST", {
          employeeId: ctx.employeeId, categoryId: f.category, startDate: f.date, endDate: f.endDate || f.date,
          reason: f.text || undefined, documentId,
        });
      } else {
        const r = await send(ctx, "create", {
          kind: topic, date: f.date, text: f.text,
          endDate: !ONE_DAY.has(topic) && f.endDate ? f.endDate : undefined,
          shift: needsShift ? f.shift : undefined,
          minutes: needsMinutes && f.minutes ? Number(f.minutes) : undefined,
        });
        if (file && r.id) {
          // The request is already saved: if only the document fails, don't
          // let a retry create the request twice.
          try {
            const documentId = await uploadDoc(ctx.employeeId, file, `${topic} · ${file.name}`.slice(0, 120), setUpload);
            setUpload({ phase: "saving" });
            await send(ctx, "attach", { id: r.id, version: 0, documentId });
          } catch (err) {
            toast.warning(`Request sent, but the document didn't upload (${errText(err)}). Add it from My requests → + Add document.`, { duration: 10000 });
            setF({ ...f, text: "", endDate: "", minutes: "" });
            setFile(null);
            await ctx.refresh();
            return;
          }
        }
      }
      toast.success("Request sent");
      setF({ ...f, text: "", endDate: "", minutes: "" });
      setFile(null);
      await ctx.refresh();
    } catch (err) { toast.error(errText(err)); } finally { setBusy(false); setUpload(null); }
  }

  return (
    <form className="mt-3 space-y-3" onSubmit={submit}>
      <Field label="Topic">
        <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={topic} onChange={(e) => setTopic(e.target.value as typeof topic)}>
          {TOPICS.map((t) => <option key={t}>{t}</option>)}
        </select>
      </Field>
      {isLeave ? (
        <Field label="Type of leave">
          <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" required value={f.category} onChange={set("category")}>
            {leaveCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <Field label={isLeave ? "From" : "Day"}><Input type="date" required value={f.date} onChange={set("date")} /></Field>
        {!ONE_DAY.has(topic) ? <Field label={isLeave ? "To" : "Until (optional)"}><Input type="date" min={f.date} required={false} value={f.endDate} onChange={set("endDate")} /></Field> : null}
        {needsShift ? (
          <Field label={topic === "Overtime" ? "Shift" : "New shift"}>
            <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={f.shift} onChange={set("shift")}>
              {templates.map((t, i) => <option key={t} value={t}>S{i + 1} · {span(t)}</option>)}
            </select>
          </Field>
        ) : null}
        {needsMinutes ? <Field label="Minutes"><Input type="number" min={1} max={1440} required value={f.minutes} onChange={set("minutes")} /></Field> : null}
      </div>
      <Field label={isLeave ? "Comment (optional)" : "Details"}>
        <Textarea rows={3} maxLength={isLeave ? 500 : 1500} required={!isLeave} value={f.text} onChange={set("text")} />
      </Field>
      <Field label={isLeave ? "Supporting document (required)" : "Document (optional)"}>
        <Input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" required={isLeave}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </Field>
      {upload ? <UploadProgress stage={upload} label={file?.type.startsWith("image/") ? "photo" : "document"} /> : null}
      <Button disabled={busy} className="rounded-full">{busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {busy ? "Sending…" : "Send request"}</Button>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block space-y-1 text-sm"><span className="font-medium">{label}</span>{children}</label>;
}
