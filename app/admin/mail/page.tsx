"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Mail, Loader2, Send, ShieldCheck, AlertTriangle, CheckCircle2, KeyRound } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Settings {
  host: string; port: number; secure: boolean; username: string; hasPassword: boolean;
  fromName: string; fromEmail: string; replyTo: string; enabled: boolean;
  lastTestAt?: string; lastTestOk?: boolean; lastTestError?: string;
}

/** Common providers, so nobody has to remember whether 465 is the TLS one. */
const PRESETS = [
  { label: "Gmail / Workspace", host: "smtp.gmail.com", port: 587, secure: false },
  { label: "Microsoft 365", host: "smtp.office365.com", port: 587, secure: false },
  { label: "SendGrid", host: "smtp.sendgrid.net", port: 587, secure: false },
  { label: "Amazon SES (eu-west-1)", host: "email-smtp.eu-west-1.amazonaws.com", port: 587, secure: false },
  { label: "Generic SSL (465)", host: "", port: 465, secure: true },
];

const EMPTY: Settings = {
  host: "", port: 587, secure: false, username: "", hasPassword: false,
  fromName: "JSAN OpsDesk", fromEmail: "", replyTo: "", enabled: false,
};

export default function AdminMailPage() {
  const { data, error, loading, refresh } = useApi<{ configured: boolean; settings: Settings | null }>(
    "/api/admin/mail"
  );
  if (loading) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;
  // Mounted only once the saved settings are in hand, so the form seeds its
  // state from props instead of syncing through an effect.
  return <MailForm saved={data?.settings ?? null} configured={!!data?.configured} refresh={refresh} />;
}

function MailForm({
  saved, configured, refresh,
}: {
  saved: Settings | null;
  configured: boolean;
  refresh: () => void;
}) {
  const [form, setForm] = useState<Settings>(saved ?? EMPTY);
  const [password, setPassword] = useState("");
  const [testTo, setTestTo] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  async function save() {
    if (!form.host.trim() || !form.fromEmail.trim()) {
      toast.error("Host and From address are required");
      return;
    }
    setSaving(true);
    try {
      await apiSend("/api/admin/mail", "PATCH", {
        host: form.host.trim(), port: Number(form.port) || 587, secure: form.secure,
        username: form.username.trim() || undefined,
        // Left blank means "keep the stored password" — the API never sends it
        // back, so an edit to the port must not wipe the credentials.
        password: password || undefined,
        fromName: form.fromName.trim() || "JSAN OpsDesk",
        fromEmail: form.fromEmail.trim(),
        replyTo: form.replyTo.trim() || "",
        enabled: form.enabled,
      });
      setPassword("");
      toast.success("Email settings saved");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally { setSaving(false); }
  }

  async function test(send: boolean) {
    setTesting(true);
    try {
      await apiSend("/api/admin/mail", "POST", send ? { to: testTo.trim() } : {});
      toast.success(send ? `Test message sent to ${testTo}` : "Connection and credentials are good");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test failed");
      refresh();
    } finally { setTesting(false); }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Email"
        description="The SMTP account OpsDesk sends from. Used for scheduled analytics reports to staff, clients and auditors."
        info={<p>One outgoing email account shared by every project, used for scheduled analytics reports and emailed hiring reports. Every save goes to the audit log.</p>}
      />

      <div className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs",
        form.enabled ? "border-[#0ca30c]/40 bg-[#0ca30c]/10" : "border-amber-500/40 bg-amber-500/10"
      )}>
        {form.enabled
          ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#0ca30c]" />
          : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />}
        <span>
          {form.enabled
            ? <>Sending is <b>on</b>. Scheduled reports will go out on their own timetable.</>
            : <>Sending is <b>off</b>. Schedules can be configured but nothing will actually be emailed.</>}
        </span>
        <InfoHint title="Sending on / off" className="ml-auto mt-0.5">
          <p>Follows the Enable sending tick box below, even unsaved. Once saved as off, every outgoing email is refused; Test connection still works.</p>
        </InfoHint>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Mail className="size-4 text-primary" /> SMTP server
            <InfoHint title="SMTP server">
              <p>The mail server OpsDesk logs in to when it sends email. Your email provider or IT team can give you these details.</p>
            </InfoHint>
          </CardTitle>
          <CardDescription>Pick a preset to fill the host and port, or enter your own.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button key={p.label}
                onClick={() => setForm((f) => ({ ...f, host: p.host || f.host, port: p.port, secure: p.secure }))}
                className="press-scale rounded-full border bg-card px-3 py-1.5 text-xs transition-colors hover:bg-accent">
                {p.label}
              </button>
            ))}
            <InfoHint title="Presets" className="self-center">
              <p>Fills in a provider&apos;s usual Host, Port and Encryption; you still enter the Username and Password yourself.</p>
            </InfoHint>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <div className="flex items-center gap-1">
                <Label className="text-xs">Host</Label>
                <InfoHint title="Host">
                  <p>The mail server&apos;s address, e.g. smtp.gmail.com. Required before you can save.</p>
                </InfoHint>
              </div>
              <Input value={form.host} placeholder="smtp.example.com"
                onChange={(e) => setForm((f) => ({ ...f, host: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label className="text-xs">Port</Label>
                <InfoHint title="Port">
                  <p>587 is the usual choice (upgraded to encrypted after connecting); 465 is for servers encrypted from the start. Empty falls back to 587.</p>
                </InfoHint>
              </div>
              <Input type="number" min={1} max={65535} value={form.port}
                onChange={(e) => setForm((f) => ({ ...f, port: Number(e.target.value) || 587 }))} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label className="text-xs">Encryption</Label>
                <InfoHint title="Encryption">
                  <p>Tick Implicit TLS only for servers encrypted from the first byte (usually port 465), not for 587. Getting this wrong commonly fails the test.</p>
                </InfoHint>
              </div>
              <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md border bg-card px-3">
                <input type="checkbox" checked={form.secure} className="size-4 accent-primary"
                  onChange={(e) => setForm((f) => ({ ...f, secure: e.target.checked }))} />
                <span className="text-xs">Implicit TLS (usually port 465)</span>
              </label>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label className="text-xs">Username</Label>
                <InfoHint title="Username">
                  <p>The mail account login — usually the full email address (SendGrid uses &ldquo;apikey&rdquo;). Without both username and password it connects without logging in.</p>
                </InfoHint>
              </div>
              <Input value={form.username} autoComplete="off" placeholder="apikey / user@example.com"
                onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label className="flex items-center gap-1 text-xs">
                  <KeyRound className="size-3" /> Password
                </Label>
                <InfoHint title="Password">
                  <p>Password or API key (an app password for Gmail and Microsoft 365). Stored encrypted, never shown again; leave blank to keep it.</p>
                </InfoHint>
              </div>
              <Input type="password" value={password} autoComplete="new-password"
                placeholder={form.hasPassword ? "•••••••• (stored — leave blank to keep)" : "App password or API key"}
                onChange={(e) => setPassword(e.target.value)} />
            </div>
          </div>

          <div className="rounded-lg border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
            <ShieldCheck className="mr-1 inline size-3.5" />
            The password is encrypted before it is stored and is never sent back to this page — only whether one
            is set. Gmail and Microsoft 365 need an <b>app password</b>, not the account password.
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1 text-base">
            Sender
            <InfoHint title="Sender">
              <p>Who the emails appear to come from, and where replies go. These apply to every email OpsDesk sends.</p>
            </InfoHint>
          </CardTitle>
          <CardDescription>How the report appears in the recipient&apos;s inbox.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <Label className="text-xs">From name</Label>
              <InfoHint title="From name">
                <p>The sender name people see in their inbox. If left blank it is saved as &ldquo;JSAN OpsDesk&rdquo;.</p>
              </InfoHint>
            </div>
            <Input value={form.fromName} onChange={(e) => setForm((f) => ({ ...f, fromName: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <Label className="text-xs">From address</Label>
              <InfoHint title="From address">
                <p>The address messages are sent from (required). The server rejects mail if the account above may not send as it.</p>
              </InfoHint>
            </div>
            <Input type="email" value={form.fromEmail} placeholder="opsdesk@jsanconsulting.com"
              onChange={(e) => setForm((f) => ({ ...f, fromEmail: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <Label className="text-xs">Reply-to (optional)</Label>
              <InfoHint title="Reply-to (optional)">
                <p>Replies to a report go here instead of the From address. Leave blank to use the From address.</p>
              </InfoHint>
            </div>
            <Input type="email" value={form.replyTo} placeholder="ops@jsanconsulting.com"
              onChange={(e) => setForm((f) => ({ ...f, replyTo: e.target.value }))} />
          </div>
          <div className="flex items-center gap-1 sm:col-span-3">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={form.enabled} className="size-4 accent-primary"
                onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} />
              <span className="text-xs"><b>Enable sending.</b> Leave off while you are still testing.</span>
            </label>
            <InfoHint title="Enable sending">
              <p>Master switch for all outgoing email, applied once saved. While off, reports and Send test are refused; Test connection still works.</p>
            </InfoHint>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Button className="press-scale" onClick={save} disabled={saving}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : null} Save settings
        </Button>
        <Button variant="outline" onClick={() => test(false)} disabled={testing || !configured}>
          {testing ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
          Test connection
        </Button>
        <div className="flex items-center gap-1.5">
          <Input type="email" className="h-9 w-56" placeholder="you@example.com" value={testTo}
            onChange={(e) => setTestTo(e.target.value)} />
          <Button variant="outline" onClick={() => test(true)}
            disabled={testing || !configured || !testTo.trim()}>
            <Send className="size-4" /> Send test
          </Button>
          <InfoHint title="Testing">
            <p>Both use the last saved settings. Test connection only logs in; Send test also emails the address you type, while sending is enabled.</p>
          </InfoHint>
        </div>
      </div>

      {saved?.lastTestAt ? (
        <div className={cn(
          "flex items-start gap-1 rounded-lg border px-3 py-2 text-xs",
          saved.lastTestOk
            ? "border-[#0ca30c]/40 bg-[#0ca30c]/10"
            : "border-destructive/40 bg-destructive/10 text-destructive"
        )}>
          <span>
            <b>Last test {fmtDate(saved.lastTestAt)}:</b>{" "}
            {saved.lastTestOk ? "connection and credentials accepted." : saved.lastTestError}
          </span>
          <InfoHint title="Last test" className="ml-auto">
            <p>The most recent test result by any admin, kept until the next test. A failure says what to check — usually credentials or host, port and encryption.</p>
          </InfoHint>
        </div>
      ) : null}
    </div>
  );
}
