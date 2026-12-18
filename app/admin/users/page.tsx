"use client";

import { useState } from "react";
import { toast } from "sonner";
import { UserPlus, KeyRound, Ban, CircleCheck, Loader2, Copy, RefreshCw, Pencil, Trash2, Plus, X } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { StatusBadge } from "@/components/shared/status-badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { PROJECT_ROLES, ROLE_LABELS, type ProjectRole } from "@/lib/constants";
import { fmtDateTime } from "@/lib/format";

interface UserRow {
  id: string; name: string; email: string; globalRole: string; status: string;
  mustChangePassword: boolean; lastLoginAt?: string; createdAt: string;
  memberships: { projectId: string; projectName: string; slug: string; role: string }[];
}

interface ProjectOpt { id: string; name: string; slug: string; status: string }

function randomPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  const rand = crypto.getRandomValues(new Uint32Array(12));
  for (const r of rand) out += chars[r % chars.length];
  return out + "!";
}

export default function AdminUsersPage() {
  const { data, error, loading, refresh } = useApi<{ users: UserRow[] }>("/api/admin/users");
  const { data: projectsData } = useApi<{ projects: ProjectOpt[] }>("/api/admin/projects");

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: "", email: "", password: "", globalRole: "USER",
    projectId: "", role: "PROJECT_LEAD",
  });
  const [creating, setCreating] = useState(false);

  function openCreate() {
    setForm({
      name: "", email: "", password: randomPassword(), globalRole: "USER",
      projectId: "", role: "PROJECT_LEAD",
    });
    setOpen(true);
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      await apiSend("/api/admin/users", "POST", {
        name: form.name,
        email: form.email,
        password: form.password,
        globalRole: form.globalRole,
        mustChangePassword: true,
        memberships:
          form.globalRole === "USER" && form.projectId
            ? [{ projectId: form.projectId, role: form.role }]
            : [],
      });
      toast.success(
        <span>
          Account created for <b>{form.email}</b>. Share the temporary password securely.
        </span>
      );
      setOpen(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create user");
    } finally {
      setCreating(false);
    }
  }

  const [resetUser, setResetUser] = useState<UserRow | null>(null);
  const [resetForm, setResetForm] = useState({ password: "", mustChange: true });
  const [resetting, setResetting] = useState(false);

  function openReset(u: UserRow) {
    setResetUser(u);
    setResetForm({ password: randomPassword(), mustChange: true });
  }

  async function saveReset(e: React.FormEvent) {
    e.preventDefault();
    if (!resetUser) return;
    setResetting(true);
    try {
      await apiSend(`/api/admin/users/${resetUser.id}`, "PATCH", {
        newPassword: resetForm.password,
        mustChangePassword: resetForm.mustChange,
      });
      navigator.clipboard?.writeText(resetForm.password).catch(() => {});
      toast.success(`Password updated for ${resetUser.email}`);
      setResetUser(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setResetting(false);
    }
  }

  async function toggleStatus(u: UserRow) {
    const next = u.status === "active" ? "disabled" : "active";
    if (!confirm(`${next === "disabled" ? "Disable" : "Re-activate"} ${u.email}?`)) return;
    try {
      await apiSend(`/api/admin/users/${u.id}`, "PATCH", { status: next });
      toast.success(`${u.email} is now ${next}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  }

  /* ---- edit ---- */
  const [editUser, setEditUser] = useState<UserRow | null>(null);
  const [editForm, setEditForm] = useState<{ name: string; email: string; globalRole: string; roles: { projectId: string; role: string }[] }>({ name: "", email: "", globalRole: "USER", roles: [] });
  const [saving, setSaving] = useState(false);

  function openEdit(u: UserRow) {
    setEditUser(u);
    setEditForm({ name: u.name, email: u.email, globalRole: u.globalRole, roles: u.memberships.map((m) => ({ projectId: m.projectId, role: m.role })) });
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editUser) return;
    if (editForm.roles.some((r) => !r.projectId)) { toast.error("Pick a project for every role row, or remove the empty row"); return; }
    setSaving(true);
    try {
      await apiSend(`/api/admin/users/${editUser.id}`, "PATCH", {
        name: editForm.name.trim(),
        email: editForm.email.trim(),
        globalRole: editForm.globalRole,
        memberships: editForm.roles,
      });
      toast.success(`Saved ${editForm.email}`);
      setEditUser(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  /* ---- delete ---- */
  const [deleteUser, setDeleteUser] = useState<UserRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function confirmDelete() {
    if (!deleteUser) return;
    setDeleting(true);
    try {
      await apiSend(`/api/admin/users/${deleteUser.id}`, "DELETE");
      toast.success(`Deleted ${deleteUser.email}`);
      setDeleteUser(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete");
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  return (
    <div>
      <PageHeader
        title="Users & access"
        description="Create manager accounts and control who can sign in. Assign per-project roles here or in each project's settings."
        info={<p>Every login account, newest first, with its project roles. Disable cuts off sign-in straight away without deleting anything; every change goes to the audit log.</p>}
        actions={
          <Button className="press-scale" onClick={openCreate}>
            <UserPlus className="size-4" /> New user
          </Button>
        }
      />

      <div className="space-y-2">
        {data.users.map((u, i) => (
          <BlurFade key={u.id} delay={Math.min(i * 0.03, 0.25)}>
            <Card className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <UserAvatar name={u.name} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{u.name}</span>
                    {u.globalRole === "ADMIN" ? <Badge>Admin</Badge> : null}
                    <StatusBadge status={u.status} />
                    {u.mustChangePassword ? (
                      <span className="inline-flex items-center gap-1">
                        <Badge variant="outline" className="text-[10px]">temp password</Badge>
                        <InfoHint title="temp password">
                          <p>Still on an admin-set temporary password. At next sign-in they must pick their own before doing anything else.</p>
                        </InfoHint>
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {u.email} · last login {u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : "never"}
                  </div>
                  {u.memberships.length ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {u.memberships.map((m) => (
                        <Badge key={m.projectId + m.role} variant="secondary" className="text-[10px]">
                          {m.projectName}: {ROLE_LABELS[m.role as ProjectRole] ?? m.role}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button variant="outline" size="sm" onClick={() => openEdit(u)}>
                    <Pencil className="size-3.5" /> Edit
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => openReset(u)}>
                    <KeyRound className="size-3.5" /> Reset password
                  </Button>
                  <Button variant="outline" size="sm"
                    className={u.status === "active" ? "text-destructive" : "text-emerald-600"}
                    onClick={() => toggleStatus(u)}>
                    {u.status === "active" ? <Ban className="size-3.5" /> : <CircleCheck className="size-3.5" />}
                    {u.status === "active" ? "Disable" : "Enable"}
                  </Button>
                  <Button variant="outline" size="sm" className="text-destructive" aria-label={`Delete ${u.email}`}
                    onClick={() => setDeleteUser(u)}>
                    <Trash2 className="size-3.5" /> Delete
                  </Button>
                </div>
              </div>
            </Card>
          </BlurFade>
        ))}
      </div>

      <Dialog open={!!editUser} onOpenChange={(o) => !o && setEditUser(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit user</DialogTitle>
            <DialogDescription>Name, sign-in email, account type and project roles. Passwords are changed with Reset password.</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveEdit} className="space-y-3">
            <div className="space-y-1.5">
              <Label>Full name *</Label>
              <Input required minLength={2} maxLength={80} value={editForm.name}
                onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Email *</Label>
              <Input type="email" required value={editForm.email}
                onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))} />
              <p className="text-[11px] text-muted-foreground">They sign in with this email from now on.</p>
            </div>
            <div className="space-y-1.5">
              <Label>Account type</Label>
              <Select value={editForm.globalRole} onValueChange={(v) => setEditForm((f) => ({ ...f, globalRole: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="USER">Standard user (per-project roles)</SelectItem>
                  <SelectItem value="ADMIN">Administrator (all projects)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Project roles</Label>
                <Button type="button" variant="ghost" size="sm" className="h-7"
                  disabled={editForm.roles.length >= (projectsData?.projects.length ?? 0)}
                  onClick={() => setEditForm((f) => ({ ...f, roles: [...f.roles, { projectId: "", role: "PROJECT_LEAD" }] }))}>
                  <Plus className="size-3.5" /> Add project
                </Button>
              </div>
              {editForm.globalRole === "ADMIN" ? (
                <p className="text-[11px] text-muted-foreground">Administrators already see every project; roles below only matter if they stop being an admin.</p>
              ) : null}
              {editForm.roles.length === 0 ? <p className="text-xs text-muted-foreground">No projects — they can sign in but see nothing.</p> : null}
              {editForm.roles.map((r, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Select value={r.projectId || undefined}
                    onValueChange={(v) => setEditForm((f) => ({ ...f, roles: f.roles.map((x, j) => (j === i ? { ...x, projectId: v } : x)) }))}>
                    <SelectTrigger className="flex-1"><SelectValue placeholder="Project" /></SelectTrigger>
                    <SelectContent>
                      {(projectsData?.projects ?? []).filter((p) => p.id === r.projectId || !editForm.roles.some((x) => x.projectId === p.id)).map((p) => (
                        <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={r.role}
                    onValueChange={(v) => setEditForm((f) => ({ ...f, roles: f.roles.map((x, j) => (j === i ? { ...x, role: v } : x)) }))}>
                    <SelectTrigger className="flex-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {PROJECT_ROLES.map((x) => <SelectItem key={x} value={x}>{ROLE_LABELS[x]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button type="button" variant="ghost" size="icon" aria-label="Remove project role"
                    onClick={() => setEditForm((f) => ({ ...f, roles: f.roles.filter((_, j) => j !== i) }))}>
                    <X className="size-4" />
                  </Button>
                </div>
              ))}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditUser(null)}>Cancel</Button>
              <Button type="submit" disabled={saving} className="press-scale">
                {saving ? <Loader2 className="size-4 animate-spin" /> : null} Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!deleteUser} onOpenChange={(o) => !o && !deleting && setDeleteUser(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {deleteUser?.name}?</DialogTitle>
            <DialogDescription>
              <b>{deleteUser?.email}</b> will no longer be able to sign in, and their project roles are removed.
              This can&rsquo;t be undone — to only block sign-in for now, use Disable instead.
              What they did stays in the audit log.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleting} onClick={() => setDeleteUser(null)}>Cancel</Button>
            <Button variant="destructive" disabled={deleting} onClick={confirmDelete}>
              {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} Delete user
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!resetUser} onOpenChange={(o) => !o && setResetUser(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Set new password</DialogTitle>
            <DialogDescription>
              For <b>{resetUser?.email}</b>. Type a password or use the generated one,
              then share it with them securely.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveReset} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>New password *</Label>
                <InfoHint title="New password">
                  <p>8–100 characters, not on a public leaked-passwords list. It is not emailed, so share it yourself through a safe channel.</p>
                </InfoHint>
              </div>
              <div className="flex gap-2">
                <Input required minLength={8} maxLength={100} value={resetForm.password}
                  className="font-mono"
                  onChange={(e) => setResetForm((f) => ({ ...f, password: e.target.value }))} />
                <Button type="button" variant="outline" size="icon" aria-label="Generate password"
                  onClick={() => setResetForm((f) => ({ ...f, password: randomPassword() }))}>
                  <RefreshCw className="size-4" />
                </Button>
                <Button type="button" variant="outline" size="icon" aria-label="Copy password"
                  onClick={() => { navigator.clipboard.writeText(resetForm.password); toast.info("Password copied"); }}>
                  <Copy className="size-4" />
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">Minimum 8 characters.</p>
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-3 py-2">
              <div className="flex items-center gap-1">
                <Label htmlFor="must-change" className="text-sm">Require change at next login</Label>
                <InfoHint title="Require change at next login">
                  <p>On (recommended): they must choose their own password at next sign-in. Off: the password you set stays as theirs.</p>
                </InfoHint>
              </div>
              <Switch id="must-change" checked={resetForm.mustChange}
                onCheckedChange={(v) => setResetForm((f) => ({ ...f, mustChange: v }))} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setResetUser(null)}>Cancel</Button>
              <Button type="submit" disabled={resetting} className="press-scale">
                {resetting ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
                Set password
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create user account</DialogTitle>
            <DialogDescription>
              Managers, HR and viewers sign in with these credentials. Drivers are linked
              automatically when their roster email matches.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={create} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Full name *</Label>
                <InfoHint title="Full name">
                  <p>The name shown across the app and in the audit log for everything this person does. 2–80 characters.</p>
                </InfoHint>
              </div>
              <Input required value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Email *</Label>
                <InfoHint title="Email">
                  <p>Their unique sign-in email. For drivers it must match their roster record — that is how the driver portal finds them.</p>
                </InfoHint>
              </div>
              <Input type="email" required value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Temporary password *</Label>
                <InfoHint title="Temporary password">
                  <p>8–100 characters, not on a leaked-passwords list; share it yourself, it is not emailed. They replace it at first sign-in.</p>
                </InfoHint>
              </div>
              <div className="flex gap-2">
                <Input required minLength={8} value={form.password} className="font-mono"
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
                <Button type="button" variant="outline" size="icon" aria-label="Copy password"
                  onClick={() => { navigator.clipboard.writeText(form.password); toast.info("Password copied"); }}>
                  <Copy className="size-4" />
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                They will be forced to change it at first login.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Account type</Label>
                <InfoHint title="Account type">
                  <p>Standard user: only assigned projects, within their role. Administrator: full access to every project and this console — give it sparingly.</p>
                </InfoHint>
              </div>
              <Select value={form.globalRole} onValueChange={(v) => setForm((f) => ({ ...f, globalRole: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="USER">Standard user (per-project roles)</SelectItem>
                  <SelectItem value="ADMIN">Administrator (all projects)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {form.globalRole === "USER" ? (
              <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1">
                    <Label className="text-xs">Assign to project</Label>
                    <InfoHint title="Assign to project">
                      <p>Optional: the project this person sees when they sign in. &ldquo;— Later —&rdquo; creates the account with no project.</p>
                    </InfoHint>
                  </div>
                  <Select value={form.projectId || "none"}
                    onValueChange={(v) => setForm((f) => ({ ...f, projectId: v === "none" ? "" : v }))}>
                    <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">— Later —</SelectItem>
                      {(projectsData?.projects ?? []).map((p) => (
                        <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1">
                    <Label className="text-xs">Project role</Label>
                    <InfoHint title="Project role">
                      <p>What they can do on the chosen project, as set in Roles &amp; permissions. Driver gets only the portal; Client sees only shared documents.</p>
                    </InfoHint>
                  </div>
                  <Select value={form.role} onValueChange={(v) => setForm((f) => ({ ...f, role: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {PROJECT_ROLES.map((r) => (
                        <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={creating} className="press-scale">
                {creating ? <Loader2 className="size-4 animate-spin" /> : null} Create account
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
