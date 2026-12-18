"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  Mail, Plus, Loader2, Send, Pause, Play, Pencil, AlertTriangle, CheckCircle2, Clock3, X,
} from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { BlurFade } from "@/components/ui/blur-fade";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";

/** "How this page works" for the Reports page — for the page header's ⓘ
 *  (the header lives in ../page.tsx, shared by every analytics tab). */
export function ReportsPageInfo() {
  return (
    <p>Each schedule emails the Analytics summary for the last N days to a list of addresses — daily, weekly or monthly. Nothing is sent until an admin switches on email.</p>
  );
}

/** A dialog field label with its ⓘ beside it (never inside the <label>). */
function FieldLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1">
      <Label className="text-xs">{label}</Label>
      <InfoHint title={label}>{children}</InfoHint>
    </div>
  );
}

interface Schedule {
  id: string; name: string; cadence: "daily" | "weekly" | "monthly";
  weekday: number; dayOfMonth: number; sendAt: string; rangeDays: number;
  recipients: string[]; attachPdf: boolean;
  onlyIfIssues: boolean; issueThreshold: number; active: boolean;
  lastRunAt?: string; lastRunOk?: boolean; lastRunNote?: string;
  nextRun: string;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

interface FormState {
  name: string;
  cadence: "daily" | "weekly" | "monthly";
  weekday: number; dayOfMonth: number; sendAt: string; rangeDays: number;
  recipients: string; onlyIfIssues: boolean; issueThreshold: number;
}

const BLANK: FormState = {
  name: "", cadence: "weekly", weekday: 0, dayOfMonth: 1, sendAt: "07:00",
  rangeDays: 30, recipients: "", onlyIfIssues: false, issueThreshold: 1,
};

export function SchedulesTab({ slug, canManage }: { slug: string; canManage: boolean }) {
  const { data, error, loading, refresh } = useApi<{ mailReady: boolean; schedules: Schedule[] }>(
    `/api/projects/${slug}/report-schedules`
  );
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [form, setForm] = useState<FormState>(BLANK);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  function openNew() {
    setEditing(null);
    setForm(BLANK);
    setOpen(true);
  }
  function openEdit(s: Schedule) {
    setEditing(s);
    setForm({
      name: s.name, cadence: s.cadence, weekday: s.weekday, dayOfMonth: s.dayOfMonth,
      sendAt: s.sendAt, rangeDays: s.rangeDays, recipients: s.recipients.join(", "),
      onlyIfIssues: s.onlyIfIssues, issueThreshold: s.issueThreshold,
    });
    setOpen(true);
  }

  async function save() {
    const recipients = form.recipients.split(/[,\s;]+/).map((r) => r.trim()).filter(Boolean);
    if (!recipients.length) { toast.error("Add at least one recipient"); return; }
    const bad = recipients.filter((r) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r));
    if (bad.length) { toast.error(`Not a valid email: ${bad[0]}`); return; }
    setSaving(true);
    try {
      const body = { ...form, recipients, attachPdf: false };
      if (editing) await apiSend(`/api/projects/${slug}/report-schedules/${editing.id}`, "PATCH", body);
      else await apiSend(`/api/projects/${slug}/report-schedules`, "POST", body);
      toast.success(editing ? "Schedule updated" : "Schedule created");
      setOpen(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function toggle(s: Schedule) {
    setBusyId(s.id);
    try {
      await apiSend(`/api/projects/${slug}/report-schedules/${s.id}`, "PATCH", { active: !s.active });
      toast.success(s.active ? `${s.name} paused` : `${s.name} resumed`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally { setBusyId(null); }
  }

  async function sendNow(s: Schedule) {
    if (!confirm(`Send "${s.name}" now to ${s.recipients.length} recipient(s)?`)) return;
    setBusyId(s.id);
    try {
      const res = (await apiSend(`/api/projects/${slug}/report-schedules/${s.id}`, "POST")) as unknown as { recipients: number };
      toast.success(`Sent to ${res.recipients} recipient(s)`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send");
    } finally { setBusyId(null); }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  return (
    <div className="space-y-4">
      {!data.mailReady ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            <b>Email isn&apos;t switched on yet.</b> Schedules can be set up now, but nothing will be sent until an
            administrator configures SMTP in <b>Admin console → Email</b> and enables sending.
          </span>
          <InfoHint title="Email isn't switched on yet" className="ml-auto">
            <p>Email in the Admin console is not set up or switched off. Until it is on, every schedule is skipped and <b>Send now</b> fails.</p>
          </InfoHint>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          <span>
          Reports are emailed as a clean HTML summary — recipients need no login, so clients and auditors can be
          on the list.
          </span>
          <InfoHint title="What the email contains">
            <p>The Analytics dashboard&apos;s headline numbers and tables, worked out at sending for the last N days. Compliance counts senior-approved records only; no attachment.</p>
          </InfoHint>
        </p>
        {canManage ? (
          <Button className="press-scale" onClick={openNew}><Plus className="size-4" /> New schedule</Button>
        ) : null}
      </div>

      {!data.schedules.length ? (
        <EmptyState icon={Mail} title="No scheduled reports"
          description="Set one up and the analytics summary lands in the right inboxes on its own." />
      ) : (
        <div className="space-y-2">
          {data.schedules.map((s, i) => (
            <BlurFade key={s.id} delay={Math.min(i * 0.04, 0.2)}>
              <Card className={cn("flex flex-wrap items-center gap-3 px-4 py-3", !s.active && "opacity-60")}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{s.name}</span>
                    <span className="inline-flex items-center gap-1">
                      <Badge variant="outline" className="text-[10px]">{s.nextRun}</Badge>
                      <InfoHint title="When it sends">
                        <p>{s.active ? <>The timetable, in the project&apos;s timezone.</> : <>Paused until <b>Resume</b>.</>} The daily run at 05:00 UTC sends it on the first run at or after its time{s.cadence === "daily" ? <> — so use 06:00 or earlier</> : null}.</p>
                      </InfoHint>
                    </span>
                    {s.onlyIfIssues ? (
                      <span className="inline-flex items-center gap-1">
                      <Badge variant="outline" className="border-amber-500/40 text-[10px] text-amber-700 dark:text-amber-300">
                        only when {s.issueThreshold}+ issues
                      </Badge>
                        <InfoHint title={`only when ${s.issueThreshold}+ issues`}>
                          <p>Each run counts compliance issues (overdue or missing person-checks); below {s.issueThreshold} nothing is sent. <b>Send now</b> always sends.</p>
                        </InfoHint>
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1 pt-0.5 text-[11px] text-muted-foreground">
                    <span className="min-w-0 truncate">
                    Last {s.rangeDays} days · {s.recipients.length} recipient{s.recipients.length === 1 ? "" : "s"}
                    {" · "}{s.recipients.slice(0, 3).join(", ")}{s.recipients.length > 3 ? ` +${s.recipients.length - 3}` : ""}
                    </span>
                    <InfoHint title="Period and recipients">
                      <p>The report covers the last {s.rangeDays} days up to the send date, then the recipient count and the first three addresses.</p>
                    </InfoHint>
                  </div>
                  {s.lastRunAt ? (
                    <div className="flex items-center gap-1 pt-0.5 text-[11px]">
                      {s.lastRunOk
                        ? <CheckCircle2 className="size-3 text-[#0ca30c]" />
                        : <AlertTriangle className="size-3 text-destructive" />}
                      <span className={cn(s.lastRunOk ? "text-muted-foreground" : "text-destructive")}>
                        {fmtDate(s.lastRunAt)} — {s.lastRunNote ?? (s.lastRunOk ? "sent" : "failed")}
                      </span>
                      <InfoHint title="Last run">
                        <p>Date of the last run or <b>Send now</b> and its result: sent, &ldquo;Nothing to report&rdquo;, or the mail error in red.</p>
                      </InfoHint>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 pt-0.5 text-[11px] text-muted-foreground">
                      <Clock3 className="size-3" /> Not sent yet
                    </div>
                  )}
                </div>
                {canManage ? (
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <InfoHint title="Send now, Edit, Pause">
                      <p><b>Send now</b> emails it immediately, ignoring any &ldquo;only when&rdquo; rule. <b>Pause</b> stops automatic sending without deleting the schedule.</p>
                    </InfoHint>
                    <Button variant="outline" size="sm" className="h-8 text-xs" disabled={busyId === s.id}
                      onClick={() => sendNow(s)}>
                      {busyId === s.id ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                      Send now
                    </Button>
                    <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => openEdit(s)}>
                      <Pencil className="size-3.5" /> Edit
                    </Button>
                    <Button variant="ghost" size="sm" className="h-8 text-xs" disabled={busyId === s.id}
                      onClick={() => toggle(s)}>
                      {s.active ? <><Pause className="size-3.5" /> Pause</> : <><Play className="size-3.5" /> Resume</>}
                    </Button>
                  </div>
                ) : null}
              </Card>
            </BlurFade>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit schedule" : "New scheduled report"}</DialogTitle>
            <DialogDescription>
              The report covers a rolling window ending on the day it is sent.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <FieldLabel label="Name">
                <p>Shown on this page and at the top of the email (&ldquo;Name — covering the last N days&rdquo;).</p>
              </FieldLabel>
              <Input value={form.name} maxLength={80} placeholder="Weekly ops summary"
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <FieldLabel label="How often">
                  <p>Every day, once a week on a chosen weekday, or once a month on a chosen day.</p>
                </FieldLabel>
                <Select value={form.cadence}
                  onValueChange={(v) => setForm((f) => ({ ...f, cadence: v as FormState["cadence"] }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="daily">Every day</SelectItem>
                    <SelectItem value="weekly">Every week</SelectItem>
                    <SelectItem value="monthly">Every month</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {form.cadence === "weekly" ? (
                <div className="space-y-1.5">
                  <FieldLabel label="On">
                    <p>The weekday the report is due; if that day&apos;s run is before the chosen time, it goes the next day.</p>
                  </FieldLabel>
                  <Select value={String(form.weekday)}
                    onValueChange={(v) => setForm((f) => ({ ...f, weekday: Number(v) }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {WEEKDAYS.map((d, i) => <SelectItem key={d} value={String(i)}>{d}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              ) : form.cadence === "monthly" ? (
                <div className="space-y-1.5">
                  <FieldLabel label="Day of month">
                    <p>1 to 28, so it exists every month. If that day&apos;s run is before the chosen time, it goes the next day.</p>
                  </FieldLabel>
                  <Input type="number" min={1} max={28} value={form.dayOfMonth}
                    onChange={(e) => setForm((f) => ({ ...f, dayOfMonth: Math.min(28, Math.max(1, Number(e.target.value) || 1)) }))} />
                </div>
              ) : <div />}
              <div className="space-y-1.5">
                <FieldLabel label="At">
                  <p>The hour it becomes due, in the project&apos;s timezone. The run is daily at 05:00 UTC (06:00 Spain in winter), so daily reports need 06:00 or earlier.</p>
                </FieldLabel>
                <Input type="time" value={form.sendAt}
                  onChange={(e) => setForm((f) => ({ ...f, sendAt: e.target.value || "07:00" }))} />
              </div>
            </div>
            <p className="-mt-1 text-[11px] text-muted-foreground">
              Times are in the project&apos;s own timezone. The sweep runs once each morning, so a report set for
              later in the day goes out on the next sweep — never skipped, occasionally a few hours late.
            </p>

            <div className="space-y-1.5">
              <FieldLabel label="Recipients">
                <p>Addresses separated by commas, spaces or semicolons, each checked before saving. Everyone gets the same email.</p>
              </FieldLabel>
              <Input value={form.recipients} placeholder="ops@client.com, haresh@jsanconsulting.com"
                onChange={(e) => setForm((f) => ({ ...f, recipients: e.target.value }))} />
              <p className="text-[11px] text-muted-foreground">
                Comma-separated. Anyone can receive it — no OpsDesk account needed.
              </p>
            </div>

            <div className="space-y-1.5">
              <FieldLabel label="Report covers the last">
                <p>Days (1 to 366) the figures cover, ending on the send date — e.g. 7 for weekly, 30 for monthly.</p>
              </FieldLabel>
              <div className="flex items-center gap-2">
                <Input type="number" min={1} max={366} className="w-24" value={form.rangeDays}
                  onChange={(e) => setForm((f) => ({ ...f, rangeDays: Math.min(366, Math.max(1, Number(e.target.value) || 30)) }))} />
                <span className="text-xs text-muted-foreground">days</span>
              </div>
            </div>

            <div className="rounded-lg border p-3">
              <div className="flex items-start gap-1">
              <label className="flex flex-1 cursor-pointer items-start gap-2">
                <input type="checkbox" checked={form.onlyIfIssues} className="mt-0.5 size-4 accent-primary"
                  onChange={(e) => setForm((f) => ({ ...f, onlyIfIssues: e.target.checked }))} />
                <span className="text-xs">
                  <b>Only send when something needs attention</b>
                  <span className="block text-muted-foreground">
                    Turns the schedule into an alert — nothing arrives on a clean week.
                  </span>
                </span>
              </label>
                <InfoHint title="Only send when something needs attention">
                  <p>Each automatic run sends only if compliance issues reach the number below. <b>Send now</b> ignores this and always sends.</p>
                </InfoHint>
              </div>
              {form.onlyIfIssues ? (
                <div className="mt-2 flex items-center gap-2 pl-6">
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    Send when overdue + missing checks reach
                    <InfoHint title="Send when overdue + missing checks reach">
                      <p>Like the dashboard&apos;s &ldquo;Compliance issues&rdquo;: person-checks that are overdue (expired, past due, failed) or missing an approved record.</p>
                    </InfoHint>
                  </span>
                  <Input type="number" min={1} max={10000} className="h-8 w-20" value={form.issueThreshold}
                    onChange={(e) => setForm((f) => ({ ...f, issueThreshold: Math.max(1, Number(e.target.value) || 1) }))} />
                </div>
              ) : null}
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}><X className="size-4" /> Cancel</Button>
            <Button className="press-scale" onClick={save} disabled={saving || !form.name.trim()}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {editing ? "Save changes" : "Create schedule"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
