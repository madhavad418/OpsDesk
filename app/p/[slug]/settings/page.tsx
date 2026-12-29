"use client";

import { use, useState } from "react";
import { toast } from "sonner";
import { UserPlus, Trash2, Users, Smartphone } from "lucide-react";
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
        <AttendanceSourceCard slug={slug} />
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

/** Attendance has one source: what drivers do in the driver portal, plus marks staff make by hand. */
function AttendanceSourceCard({ slug }: { slug: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Smartphone className="size-4 text-primary" /> Attendance from the driver login
        </CardTitle>
        <CardDescription>
          Check-in, Alertmeter photo and check-out come from each driver&apos;s own login, and the depot specialist records the breathalyzer there. Nothing is pulled from an outside link.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-4 text-sm">
        <a className="underline" href="/checkin" target="_blank" rel="noreferrer">Driver login page</a>
        <a className="underline" href={`/p/${slug}/daily-check`}>Daily Check</a>
        <a className="underline" href={`/p/${slug}/attendance`}>Attendance</a>
      </CardContent>
    </Card>
  );
}
