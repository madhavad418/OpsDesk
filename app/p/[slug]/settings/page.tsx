"use client";

import { use, useState } from "react";
import { toast } from "sonner";
import { UserPlus, Trash2, Users, Zap, RefreshCw } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { UserAvatar } from "@/components/shared/user-avatar";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { InfoHint } from "@/components/shared/info-hint";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { JOB_ROLES } from "@/lib/constants";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { PROJECT_ROLES, ROLE_LABELS, type ProjectRole } from "@/lib/constants";
import { fmtDateTime } from "@/lib/format";

interface Member {
  membershipId: string; userId: string; name: string; email: string;
  role: string; userStatus: string; lastLoginAt?: string;
}

export default function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data, error, loading, refresh } = useApi<{ members: Member[] }>(
    `/api/projects/${slug}/members`
  );
  const { data: summary } = useApi<{
    role: string;
    permissions?: string[];
    project: { name: string; client: string; city?: string; country: string; carCount?: number; shiftTemplates: string[]; teamRoles?: { role: string; count: number }[] };
  }>(`/api/projects/${slug}/summary`);

  const canManageMembers = summary ? ["ADMIN", "PROGRAM_HEAD"].includes(summary.role) : false;

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<string>("VIEWER");
  const [adding, setAdding] = useState(false);

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    setAdding(true);
    try {
      await apiSend(`/api/projects/${slug}/members`, "POST", {
        email: inviteEmail, role: inviteRole,
      });
      toast.success(`${inviteEmail} added as ${ROLE_LABELS[inviteRole as ProjectRole]}`);
      setInviteEmail("");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add member");
    } finally {
      setAdding(false);
    }
  }

  async function changeRole(m: Member, role: string) {
    try {
      await apiSend(`/api/projects/${slug}/members/${m.membershipId}`, "PATCH", { role });
      toast.success(`${m.name} is now ${ROLE_LABELS[role as ProjectRole]}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  }

  async function removeMember(m: Member) {
    if (!confirm(`Remove ${m.name} from this project?`)) return;
    try {
      await apiSend(`/api/projects/${slug}/members/${m.membershipId}`, "DELETE");
      toast.success(`${m.name} removed`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  }

  if (loading || !summary) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  const p = summary.project;

  return (
    <div className="space-y-5">
      <PageHeader title="Project settings" description="Membership, roles and project facts."
        info={<p>This project&apos;s basic facts, the crew one vehicle needs (team template), and which managers can open the project with which role.</p>}
      />

      <BlurFade>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-base">Project profile
              <InfoHint title="Project profile">
                <p>The project&apos;s basic facts, read-only here — an Admin changes them in Admin → Projects.</p>
              </InfoHint>
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><div className="flex items-center gap-1 text-xs text-muted-foreground">Name
                <InfoHint title="Name"><p>The project&apos;s display name, shown in the project list, page headers and reports.</p></InfoHint>
              </div><div className="font-medium">{p.name}</div></div>
            <div><div className="flex items-center gap-1 text-xs text-muted-foreground">Client
                <InfoHint title="Client"><p>The customer this project is run for. &quot;—&quot; if none was entered.</p></InfoHint>
              </div><div className="font-medium">{p.client || "—"}</div></div>
            <div><div className="flex items-center gap-1 text-xs text-muted-foreground">Location
                <InfoHint title="Location"><p>The project&apos;s city and country, joined together. &quot;—&quot; if neither was entered.</p></InfoHint>
              </div>
              <div className="font-medium">{[p.city, p.country].filter(Boolean).join(", ") || "—"}</div></div>
            <div><div className="flex items-center gap-1 text-xs text-muted-foreground">Fleet
                <InfoHint title="Fleet">
                  <p>Fleet size (cars), which Daily Control uses to work out seats per shift, then the number of standard shift templates.</p>
                </InfoHint>
              </div>
              <div className="font-medium">{p.carCount ? `${p.carCount} cars` : "—"} · {p.shiftTemplates.length} shifts</div></div>
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade delay={0.04}>
        <TeamTemplateCard slug={slug} initial={p.teamRoles ?? []} />
      </BlurFade>

      <BlurFade delay={0.06}>
        <AutoAttendanceCard slug={slug}
          canEdit={summary.role === "ADMIN" || !!summary.permissions?.includes("manage:project")}
          canRun={summary.role === "ADMIN" || !!summary.permissions?.includes("manage:attendance")} />
      </BlurFade>

      <BlurFade delay={0.08}>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="size-4 text-primary" /> Members & roles
              <InfoHint title="Members & roles">
                <p>Everyone with a management login on this project and their role here, which decides the pages and actions they get. Admins see every project without being listed.</p>
              </InfoHint>
            </CardTitle>
            <CardDescription>
              Management access to this project. Driver portal access is granted from the roster
              (login email) — drivers do not need membership here.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {canManageMembers ? (
              <form onSubmit={addMember} className="flex flex-wrap items-end gap-2 rounded-xl border bg-muted/30 p-3">
                <div className="min-w-56 flex-1 space-y-1.5">
                  <span className="flex items-center gap-1">
                    <Label>User email</Label>
                    <InfoHint title="User email">
                      <p>The sign-in email of an existing account — this grants access, it does not create a login. New accounts are made in Admin → Users &amp; access.</p>
                    </InfoHint>
                  </span>
                  <Input type="email" required placeholder="user@jsanconsulting.com"
                    value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1">
                    <Label>Role</Label>
                    <InfoHint title="Role">
                      <p>What this person can do here — e.g. Program Head = everything incl. final approvals, Viewer = read-only, Client = Document Share only. Drivers aren&apos;t added here.</p>
                    </InfoHint>
                  </span>
                  <Select value={inviteRole} onValueChange={setInviteRole}>
                    <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {PROJECT_ROLES.filter((r) => r !== "DRIVER").map((r) => (
                        <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button type="submit" disabled={adding} className="press-scale">
                  <UserPlus className="size-4" /> Add
                </Button>
              </form>
            ) : null}

            {data.members.length === 0 ? (
              <EmptyState title="No members yet" />
            ) : (
              <div className="space-y-2">
                {data.members.map((m) => (
                  <div key={m.membershipId}
                    className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
                    <UserAvatar name={m.name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        {m.name}
                        {m.userStatus !== "active" ? <StatusBadge status={m.userStatus} /> : null}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {m.email} · last login {m.lastLoginAt ? fmtDateTime(m.lastLoginAt) : "never"}
                      </div>
                    </div>
                    {canManageMembers ? (
                      <div className="flex items-center gap-1">
                        <InfoHint title="Role on this project">
                          <p>A new role applies at once, no Save needed. The bin removes them from this project only; their account stays.</p>
                        </InfoHint>
                        <Select value={m.role} onValueChange={(v) => changeRole(m, v)}>
                          <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {PROJECT_ROLES.map((r) => (
                              <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button variant="ghost" size="icon" className="size-8 text-destructive"
                          aria-label={`Remove ${m.name}`} onClick={() => removeMember(m)}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    ) : (
                      <StatusBadge status={m.role.toLowerCase()} className="bg-secondary text-secondary-foreground" />
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </BlurFade>
    </div>
  );
}


/** What one deployable team is made of. The readiness engine checks every
 *  planned team-shift against this, so it belongs to the project, not to a
 *  widget. Empty = one Driver per team. */
function TeamTemplateCard({ slug, initial }: { slug: string; initial: { role: string; count: number }[] }) {
  const [rows, setRows] = useState<{ role: string; count: number }[]>(initial.length ? initial : [{ role: "Driver", count: 1 }]);
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      await apiSend(`/api/projects/${slug}/team-roles`, "PATCH", { roles: rows.filter((r) => r.role && r.count > 0) });
      toast.success("Team template saved — the plan is re-checked against it");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally { setSaving(false); }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5 text-base">Team template
          <InfoHint title="Team template">
            <p>The crew one vehicle needs per shift, e.g. 1 Driver + 1 AVOS. A planned team-shift short of any role is flagged red on the dashboard.</p>
          </InfoHint>
        </CardTitle>
        <CardDescription>The crew one vehicle needs to go out. Readiness on the dashboard is judged team-shift by team-shift against this.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <select value={r.role} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, role: e.target.value } : y)))}
              className="h-9 flex-1 rounded-md border bg-card px-2 text-sm">
              {JOB_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
            </select>
            <input type="number" min={1} max={10} value={r.count} aria-label="Count"
              onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, count: Math.max(1, Number(e.target.value) || 1) } : y)))}
              className="h-9 w-20 rounded-md border bg-card px-2 text-right text-sm tabular-nums" />
            <Button variant="ghost" size="sm" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} disabled={rows.length === 1}>Remove</Button>
          </div>
        ))}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setRows((x) => [...x, { role: JOB_ROLES[0] ?? "Driver", count: 1 }])}>Add role</Button>
          <Button size="sm" className="press-scale" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save template"}</Button>
          <InfoHint title="Add role / Save template">
            <p>Add or remove rows (at least one stays). Nothing changes until you save — readiness is then re-checked against the new crew.</p>
          </InfoHint>
        </div>
      </CardContent>
    </Card>
  );
}

interface SyncStatus {
  native?: boolean;
  enabled: boolean; url: string; ldap: string; hasPin: boolean;
  lastRunAt: string | null; lastError: string | null;
  lastResult: { from: string; to: string; written: number; keptManual: number; ldapsFilled: number; unmatched: string[] } | null;
}

/** Auto attendance: team leads mark attendance in Daily check; this pulls it in. */
function AutoAttendanceCard({ slug, canEdit, canRun }: { slug: string; canEdit: boolean; canRun: boolean }) {
  const { data, refresh } = useApi<SyncStatus>(`/api/projects/${slug}/attendance-sync`);
  const [form, setForm] = useState<{ url: string; ldap: string; pin: string } | null>(null);
  const [busy, setBusy] = useState<"" | "save" | "toggle" | "run">("");
  if (!data) return null;
  if (data.native) return <Card><CardHeader><CardTitle>Native attendance</CardTitle></CardHeader>
    <CardContent>Check-ins and team marks are stored in OpsDesk. External pulls are paused. <a className="underline" href={`/p/${slug}/daily-check`}>Open Daily Check</a></CardContent></Card>;
  const f = form ?? { url: data.url, ldap: data.ldap, pin: "" };

  async function patch(body: Record<string, unknown>, kind: "save" | "toggle") {
    setBusy(kind);
    try {
      await apiSend(`/api/projects/${slug}/attendance-sync`, "PATCH", body);
      toast.success(kind === "toggle" ? (body.enabled ? "Auto attendance is on" : "Auto attendance is off") : "Login checked and saved");
      setForm(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally { setBusy(""); }
  }
  async function runNow() {
    setBusy("run");
    try {
      const r = await apiSend(`/api/projects/${slug}/attendance-sync`, "POST", {}) as { written?: number; unmatched?: string[] };
      toast.success(`Pulled the last 7 days: ${r.written ?? 0} mark(s) updated`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sync failed");
      refresh();
    } finally { setBusy(""); }
  }

  const r = data.lastResult;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Zap className="size-4 text-primary" /> Auto attendance from Daily check
          <InfoHint title="Auto attendance">
            <p>When on, attendance the team leads mark in Daily check is copied here: present (with arrival time), absent, alertmeter and breathalyzer results, and days off. It pulls when someone opens Attendance or Roster (at most every 10 minutes) and once every night.</p>
            <p>People are matched by LDAP, then by name, so small spelling or accent differences are fine. Anything you type here yourself is never overwritten, and editing an auto entry makes it yours. Auto entries show an <b>Auto</b> tag.</p>
          </InfoHint>
          <Switch className="ml-auto" checked={data.enabled} disabled={!canEdit || !!busy}
            aria-label="Auto attendance from Daily check"
            onCheckedChange={(v) => patch({ enabled: v }, "toggle")} />
        </CardTitle>
        <CardDescription>
          {data.enabled ? "On: attendance fills in by itself when it's available in Daily check." : "Off: attendance is only what you mark here."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {canEdit ? (
          <form className="grid gap-2 sm:grid-cols-[1fr_10rem_8rem_auto] sm:items-end"
            onSubmit={(e) => { e.preventDefault(); patch({ url: f.url, ldap: f.ldap, ...(f.pin ? { pin: f.pin } : {}) }, "save"); }}>
            <div className="space-y-1.5"><Label>Daily check link</Label>
              <Input placeholder="https://script.google.com/macros/s/…/exec" value={f.url}
                onChange={(e) => setForm({ ...f, url: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>LDAP</Label>
              <Input value={f.ldap} autoComplete="off" onChange={(e) => setForm({ ...f, ldap: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>PIN</Label>
              <Input type="password" inputMode="numeric" autoComplete="new-password" value={f.pin}
                placeholder={data.hasPin ? "saved" : ""} onChange={(e) => setForm({ ...f, pin: e.target.value })} /></div>
            <Button type="submit" variant="outline" disabled={!form || !!busy}>{busy === "save" ? "Checking…" : "Save login"}</Button>
          </form>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>Last pull: {data.lastRunAt ? fmtDateTime(data.lastRunAt) : "never"}</span>
          {r && !data.lastError ? (
            <span>{r.written} updated · {r.keptManual} manual kept{r.ldapsFilled ? ` · ${r.ldapsFilled} LDAPs filled on the roster` : ""}</span>
          ) : null}
          {canRun && data.hasPin ? (
            <Button size="sm" variant="ghost" className="h-7" onClick={runNow} disabled={!!busy}>
              <RefreshCw className={`size-3.5 ${busy === "run" ? "animate-spin" : ""}`} /> Sync now
            </Button>
          ) : null}
        </div>
        {data.lastError ? <p className="text-xs text-destructive">Last pull failed: {data.lastError}</p> : null}
        {r?.unmatched?.length ? <UnmatchedPeople slug={slug} items={r.unmatched} canLink={canRun} onLinked={refresh} /> : null}
      </CardContent>
    </Card>
  );
}

/** People the sync couldn't match. A manager links each one to the right
 *  roster person, which saves their Daily check LDAP on that person, so every
 *  pull after this matches them exactly. Picking someone who already has an
 *  LDAP replaces it: that's also how a wrong automatic match gets corrected. */
function UnmatchedPeople({ slug, items, canLink, onLinked }: { slug: string; items: string[]; canLink: boolean; onLinked: () => void }) {
  const { data } = useApi<{ employees: { id: string; name: string; ldap?: string; status: string }[] }>(
    canLink ? `/api/projects/${slug}/employees` : null
  );
  const [pick, setPick] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  // People still without an LDAP are the likely matches, so they come first.
  const people = (data?.employees ?? []).filter((e) => e.status === "active")
    .sort((a, b) => Number(!!a.ldap) - Number(!!b.ldap) || a.name.localeCompare(b.name));

  async function link(ldap: string) {
    setBusy(ldap);
    try {
      await apiSend(`/api/projects/${slug}/employees/${pick[ldap]}`, "PATCH", { ldap });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save the LDAP");
      setBusy("");
      return;
    }
    try {
      await apiSend(`/api/projects/${slug}/attendance-sync`, "POST", {});
      toast.success("Linked, and their attendance is pulled in");
    } catch {
      toast.success("Linked. Their attendance comes in with the next pull");
    }
    setBusy("");
    onLinked();
  }

  return (
    <div className="space-y-2 rounded-lg border border-amber-300/60 bg-amber-50/60 p-3 text-xs dark:border-amber-800/60 dark:bg-amber-950/20">
      <p className="text-amber-800 dark:text-amber-300">
        In Daily check but not matched to anyone on the roster, so their attendance was skipped.
        {canLink ? " Link each one to the right person, or add them to the roster with this LDAP. You can also mark them by hand on Attendance." : ""}
      </p>
      {items.map((item) => {
        const m = item.match(/^(.*) \(([^)]+)\)$/);
        const name = m?.[1] ?? item, ldap = m?.[2] ?? "";
        return (
          <div key={item} className="flex flex-wrap items-center gap-2">
            <span className="min-w-48 flex-1 font-medium">{name} <span className="font-mono font-normal text-muted-foreground">{ldap}</span></span>
            {canLink && ldap ? (
              <>
                <select aria-label={`Roster person for ${name}`} value={pick[ldap] ?? ""}
                  onChange={(e) => setPick((p) => ({ ...p, [ldap]: e.target.value }))}
                  className="h-7 max-w-64 rounded-md border bg-card px-1.5 text-xs">
                  <option value="">Link to roster person…</option>
                  {people.map((e) => <option key={e.id} value={e.id}>{e.name}{e.ldap ? ` (LDAP ${e.ldap})` : ""}</option>)}
                </select>
                <Button size="sm" variant="outline" className="h-7" disabled={!pick[ldap] || !!busy} onClick={() => link(ldap)}>
                  {busy === ldap ? "Linking…" : "Link"}
                </Button>
              </>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
