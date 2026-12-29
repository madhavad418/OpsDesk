"use client";

import { Fragment, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Minus, ShieldQuestion, Users2, UserPlus, Trash2, Loader2, Pencil, RotateCcw } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { UserAvatar } from "@/components/shared/user-avatar";
import { StatusBadge } from "@/components/shared/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  PROJECT_ROLES, ROLE_LABELS, ROLE_PERMISSIONS,
  type Permission, type ProjectRole,
} from "@/lib/constants";

interface Membership {
  id: string; userId: string; userName: string; userEmail: string; userStatus: string;
  projectId: string; projectName: string; projectSlug: string; projectStatus: string;
  role: string;
}

const CAPABILITIES: { label: string; permission: Parameters<typeof ROLE_PERMISSIONS.PROGRAM_HEAD.includes>[0]; group: string }[] = [
  { group: "Visibility", label: "View dashboard & Daily Control", permission: "view:dashboard" },
  { group: "Visibility", label: "View analytics", permission: "view:analytics" },
  { group: "Visibility", label: "View roster", permission: "view:roster" },
  { group: "Visibility", label: "View attendance", permission: "view:attendance" },
  { group: "Visibility", label: "View leave", permission: "view:leave" },
  { group: "Visibility", label: "View compliance", permission: "view:compliance" },
  { group: "Visibility", label: "View documents", permission: "view:documents" },
  { group: "Visibility", label: "View shared documents (client portal)", permission: "view:shared-documents" },
  { group: "Visibility", label: "View audit log", permission: "view:audit" },
  { group: "Operations", label: "Manage roster", permission: "manage:roster" },
  { group: "Operations", label: "Mark attendance", permission: "manage:attendance" },
  { group: "Operations", label: "Approve attendance (senior)", permission: "approve:attendance" },
  { group: "Operations", label: "Auto-approve own attendance", permission: "autoapprove:attendance" },
  { group: "Operations", label: "Manage leave", permission: "manage:leave" },
  { group: "Operations", label: "Approve drivers' leave without HR", permission: "approve:driver-leave" },
  { group: "Operations", label: "Daily Check · requests, messages, depot and polls", permission: "manage:daily" },
  { group: "Operations", label: "Daily Check · HR review and leave clearance", permission: "review:hr" },
  { group: "Operations", label: "Daily Check · Operations review", permission: "review:operations" },
  { group: "Operations", label: "Daily Check · archive and restore", permission: "archive:daily" },
  { group: "Compliance", label: "Record compliance checks", permission: "manage:compliance" },
  { group: "Compliance", label: "Approve compliance checks (senior)", permission: "approve:compliance" },
  { group: "Compliance", label: "Manage compliance controls", permission: "manage:controls" },
  { group: "Compliance", label: "Verify documents (senior)", permission: "manage:documents" },
  { group: "Operations", label: "Helpdesk — driver tickets & knowledge base", permission: "manage:helpdesk" },
  { group: "Admin", label: "Manage members & roles", permission: "manage:members" },
  { group: "Admin", label: "Manage project settings", permission: "manage:project" },
  { group: "Admin", label: "Export data (CSV)", permission: "export:data" },
];

/** Plain-English "what switching this on unlocks", traced from the API routes
 *  and sidebar that check each permission. Shown in the ⓘ beside each capability. */
const CAPABILITY_HELP: Partial<Record<Permission, string>> = {
  "view:dashboard": "Basic project access: the summary most pages load, the notification bell, operations overview and member list. Keep it on for every working role.",
  "view:analytics": "Shows Dashboard and Reports in the side menu: the analytics charts, the analytics assistant and the list of scheduled email reports.",
  "view:roster": "Shows Team & Roster, Hiring, Fleet and Safety, and lets the role read roster, vehicle, shift-plan, Daily Control and incident data.",
  "manage:roster": "Add, edit and import roster people, bulk-assign shifts and reset portal passwords. Also edits hiring numbers, vehicles, shift plans and safety incidents.",
  "view:attendance": "Shows the Attendance page and lets the role read attendance records.",
  "manage:attendance": "Mark and edit attendance. Marks saved by a role without approval rights land as Pending until a senior approves them.",
  "approve:attendance": "Senior sign-off: approve or reject attendance that others submitted (on the Approvals page). This role's own marks are approved straight away too.",
  "autoapprove:attendance": "This role's own attendance marks are saved as approved, skipping the senior review queue. It does not let them approve anyone else's.",
  "view:leave": "Shows the Leave page: leave requests, the leave calendar, team capacity and leave categories, read-only.",
  "manage:leave": "Create, approve and reject leave requests. Also adds the Approvals page to the menu and pending-leave alerts to the bell.",
  "approve:driver-leave": "With Manage leave: approve a driver's leave straight away, without HR clearing it first. Other staff, and requests this person filed themselves, still need HR.",
  "view:compliance": "Shows Compliance and Training: the compliance matrix, check records, surprise-test draws and the internal compliance audit, read-only.",
  "manage:compliance": "Record compliance checks, upload evidence and file items in Saved Docs, Emails, MOM. Records from a role without approval rights wait for senior sign-off.",
  "approve:compliance": "Senior sign-off: approve or reject compliance checks others recorded; only approved checks count on the matrix. Own records are approved straight away.",
  "manage:controls": "Create and edit the compliance controls — the list of checks, how often each is due and who it applies to — and the internal audit settings.",
  "view:documents": "Shows Documents and Saved Docs, Emails, MOM, and lets the role open uploaded files.",
  "manage:documents": "Senior-only: verify or reject uploaded documents and choose which ones are shared with the client. Adds the Approvals page and pending-document alerts.",
  "view:shared-documents": "The client portal: shows the Document Share page, containing only documents a senior manager has shared with the client.",
  "view:audit": "Shows this project's Audit log page.",
  "manage:members": "Add existing accounts to the project, change their project role or remove them from the project.",
  "manage:project": "Shows project Settings, sets the crew each planned shift is checked against, and creates or changes scheduled email reports.",
  "export:data": "Lets the role download the Hiring numbers as a spreadsheet. Other Export CSV buttons in the app are not tied to this switch.",
  "manage:helpdesk": "Shows the Helpdesk: reply to driver tickets, change their status and manage knowledge-base articles. Also notified of new driver tickets.",
};

const ROLE_DESCRIPTIONS: Record<ProjectRole, string> = {
  PROGRAM_HEAD: "Owns the project end to end — full access, including senior approvals.",
  PROJECT_LEAD: "Runs the team day to day — roster, attendance, leave approvals.",
  OPS_LEAD: "Owns daily operations — marks attendance, approves leave, submissions await senior review.",
  FLEET_MANAGER: "Views and edits Attendance, Leave and the Shift Roster Plan; approves drivers' leave; attendance marks await senior review.",
  HR_COMPLIANCE: "Records compliance checks and manages documents; final sign-off is senior-only.",
  FINANCE: "Read-only across operational data, with export for reporting.",
  MIS: "Read-only across operational data, with export for reporting.",
  VIEWER: "Read-only dashboards for stakeholders — no export.",
  DRIVER: "Self-service portal only — no management access.",
  CLIENT: "External client login — sees only documents a senior manager shared, optionally password-protected.",
};

export default function RbacPage() {
  const { data, error, loading, refresh } = useApi<{ memberships: Membership[]; admins: { id: string; name: string; email: string; status: string }[] }>(
    "/api/admin/memberships"
  );
  const { data: usersData } = useApi<{ users: { id: string; name: string; email: string; globalRole: string }[] }>("/api/admin/users");
  const { data: projectsData } = useApi<{ projects: { id: string; name: string; slug: string }[] }>("/api/admin/projects");
  const { data: permsData, refresh: refreshPerms } = useApi<{ matrix: Record<ProjectRole, Permission[]>; overridden: ProjectRole[] }>("/api/admin/permissions");
  const matrix = permsData?.matrix ?? ROLE_PERMISSIONS;
  const overridden = permsData?.overridden ?? [];
  const [savingRole, setSavingRole] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({ email: "", slug: "", role: "DRIVER" });
  const [adding, setAdding] = useState(false);
  const [editRole, setEditRole] = useState<ProjectRole | null>(null);
  const [editSelection, setEditSelection] = useState<Permission[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  function openEdit(role: ProjectRole) {
    setEditRole(role);
    setEditSelection(matrix[role]);
  }

  async function saveEdit() {
    if (!editRole) return;
    setSavingEdit(true);
    try {
      await apiSend("/api/admin/permissions", "PATCH", { role: editRole, permissions: editSelection });
      await refreshPerms();
      toast.success(`${ROLE_LABELS[editRole]} permissions saved`);
      setEditRole(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save permissions");
    } finally {
      setSavingEdit(false);
    }
  }

  const filtered = useMemo(() => {
    if (!data) return [];
    const needle = q.toLowerCase();
    return data.memberships.filter((m) => {
      if (roleFilter !== "all" && m.role !== roleFilter) return false;
      if (needle && ![m.userName, m.userEmail, m.projectName].some((v) => v.toLowerCase().includes(needle))) return false;
      return true;
    });
  }, [data, q, roleFilter]);

  async function togglePermission(role: ProjectRole, permission: Permission) {
    const current = matrix[role];
    const granting = !current.includes(permission);
    const next = granting
      ? [...current, permission]
      : current.filter((p) => p !== permission);
    setSavingRole(role);
    try {
      await apiSend("/api/admin/permissions", "PATCH", { role, permissions: next });
      await refreshPerms();
      const label = CAPABILITIES.find((c) => c.permission === permission)?.label ?? permission;
      toast.success(`${granting ? "Granted" : "Revoked"} "${label}" ${granting ? "to" : "from"} ${ROLE_LABELS[role]}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update permissions");
    } finally {
      setSavingRole(null);
    }
  }

  async function resetRole(role: ProjectRole) {
    if (!confirm(`Reset ${ROLE_LABELS[role]} back to its built-in default permissions? Its custom changes will be lost.`)) return;
    setSavingRole(role);
    try {
      await apiSend(`/api/admin/permissions?role=${role}`, "DELETE");
      await refreshPerms();
      toast.success(`${ROLE_LABELS[role]} reset to default permissions`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reset");
    } finally {
      setSavingRole(null);
    }
  }

  async function resetMatrix() {
    if (!confirm("Reset every role's permissions back to the built-in defaults?")) return;
    setSavingRole("all");
    try {
      await apiSend("/api/admin/permissions", "DELETE");
      await refreshPerms();
      toast.success("Permission matrix reset to defaults");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reset");
    } finally {
      setSavingRole(null);
    }
  }

  async function addAssignment(e: React.FormEvent) {
    e.preventDefault();
    setAdding(true);
    try {
      await apiSend(`/api/projects/${addForm.slug}/members`, "POST", {
        email: addForm.email, role: addForm.role,
      });
      toast.success("Assignment added");
      setAddOpen(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add assignment");
    } finally {
      setAdding(false);
    }
  }

  async function removeAssignment(m: Membership) {
    if (!confirm(`Remove ${m.userName} from ${m.projectName}?`)) return;
    setBusy(m.id);
    try {
      await apiSend(`/api/projects/${m.projectSlug}/members/${m.id}`, "DELETE");
      toast.success(`${m.userName} removed from ${m.projectName}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove");
    } finally {
      setBusy(null);
    }
  }

  async function changeRole(m: Membership, role: string) {
    setBusy(m.id);
    try {
      await apiSend(`/api/projects/${m.projectSlug}/members/${m.id}`, "PATCH", { role });
      toast.success(`${m.userName} is now ${ROLE_LABELS[role as ProjectRole]} on ${m.projectName}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to change role");
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  const groups = [...new Set(CAPABILITIES.map((c) => c.group))];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles & permissions"
        description="What each role can do, and who currently holds it across every project."
        info={<p>The Permission matrix decides what each role may do, on every project, straight away. Role assignments decide who holds which role; Global administrators bypass both.</p>}
      />

      <BlurFade>
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldQuestion className="size-4 text-primary" /> Permission matrix
                <InfoHint title="Permission matrix">
                  <p>One row per capability, one column per role; a tick means the role has it. Shown ticks are what is enforced — defaults, or your changes for &ldquo;custom&rdquo; roles.</p>
                </InfoHint>
              </CardTitle>
              <div className="flex items-center gap-1">
                <Button variant="outline" size="sm" onClick={resetMatrix}
                  disabled={savingRole !== null || overridden.length === 0}>
                  Reset defaults
                </Button>
                <InfoHint title="Reset defaults">
                  <p>Throws away every custom change and puts all roles back to the built-in default permissions, after you confirm.</p>
                </InfoHint>
              </div>
            </div>
            <CardDescription>
              Click <b>Edit</b> under a role to change its permissions with simple on/off
              switches, or click any checkmark cell directly for a one-off change. Roles marked
              &ldquo;custom&rdquo; differ from the built-in defaults.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-sm">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="sticky left-0 z-10 bg-muted/40 px-3 py-2 text-left font-semibold">
                      <span className="inline-flex items-center gap-1">
                        Capability
                        <InfoHint title="Capability">
                          <p>Something a role can be allowed to see or do inside a project. Toggling a tick or dash saves immediately.</p>
                        </InfoHint>
                      </span>
                    </th>
                    {PROJECT_ROLES.filter((r) => r !== "DRIVER").map((r) => (
                      <th key={r} className="px-2 py-2 text-center font-semibold">
                        <div className="inline-flex items-center gap-1">
                          {ROLE_LABELS[r]}
                          <InfoHint title={ROLE_LABELS[r]}>
                            <p>{ROLE_DESCRIPTIONS[r]}</p>
                          </InfoHint>
                        </div>
                        {overridden.includes(r) ? (
                          <div className="flex items-center justify-center gap-1">
                            <Badge variant="outline" className="mt-0.5 text-[9px]">custom</Badge>
                            <InfoHint title="custom">
                              <p>This role&apos;s permissions were changed here and no longer come from the built-in defaults. Reset (under the role) or Reset defaults clears the tag.</p>
                            </InfoHint>
                          </div>
                        ) : null}
                        <div className="mt-1 flex items-center justify-center gap-0.5">
                          <button type="button" onClick={() => openEdit(r)}
                            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10">
                            <Pencil className="size-2.5" /> Edit
                          </button>
                          {overridden.includes(r) ? (
                            <button type="button" onClick={() => resetRole(r)}
                              disabled={savingRole !== null}
                              title={`Reset ${ROLE_LABELS[r]} to its default permissions`}
                              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/10 disabled:opacity-50 dark:text-amber-400">
                              {savingRole === r ? <Loader2 className="size-2.5 animate-spin" /> : <RotateCcw className="size-2.5" />} Reset
                            </button>
                          ) : null}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <Fragment key={group}>
                      <tr className="bg-muted/20">
                        <td colSpan={PROJECT_ROLES.length} className="px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                          {group}
                        </td>
                      </tr>
                      {CAPABILITIES.filter((c) => c.group === group).map((c) => (
                        <tr key={c.label} className="border-b last:border-0 hover:bg-muted/10">
                          <td className="sticky left-0 z-10 bg-card px-3 py-1.5 text-[13px]">
                            <span className="inline-flex items-center gap-1">
                              {c.label}
                              {CAPABILITY_HELP[c.permission] ? (
                                <InfoHint title={c.label}><p>{CAPABILITY_HELP[c.permission]}</p></InfoHint>
                              ) : null}
                            </span>
                          </td>
                          {PROJECT_ROLES.filter((r) => r !== "DRIVER").map((r) => {
                            const has = matrix[r].includes(c.permission);
                            return (
                              <td key={r} className="px-2 py-1.5 text-center">
                                <button
                                  type="button"
                                  disabled={savingRole !== null}
                                  onClick={() => togglePermission(r, c.permission)}
                                  aria-label={`${has ? "Revoke" : "Grant"} ${c.label} for ${ROLE_LABELS[r]}`}
                                  className="mx-auto flex size-6 items-center justify-center rounded-md transition-colors hover:bg-accent disabled:opacity-50"
                                >
                                  {has ? (
                                    <Check className="size-4 text-emerald-600 dark:text-emerald-400" />
                                  ) : (
                                    <Minus className="size-3.5 text-muted-foreground/30" />
                                  )}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {PROJECT_ROLES.map((r) => (
                <div key={r} className="rounded-lg border bg-muted/20 p-2.5 text-xs">
                  <div className="mb-0.5 font-semibold">{ROLE_LABELS[r]}</div>
                  <div className="text-muted-foreground">{ROLE_DESCRIPTIONS[r]}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-muted-foreground">
              Admin (global) isn&apos;t a project role — it bypasses this matrix entirely and has every capability on every project.
            </p>
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade delay={0.1}>
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Users2 className="size-4 text-primary" /> Role assignments
                <InfoHint title="Role assignments">
                  <p>Every project membership — who holds which role on which project, one role per project, newest first. Role changes and removals save immediately.</p>
                </InfoHint>
              </CardTitle>
              <Button size="sm" className="press-scale" onClick={() => {
                setAddForm({ email: "", slug: projectsData?.projects[0]?.slug ?? "", role: "DRIVER" });
                setAddOpen(true);
              }}>
                <UserPlus className="size-3.5" /> Add assignment
              </Button>
            </div>
            <CardDescription>{filtered.length} of {data.memberships.length} project memberships. Change or remove a role directly here.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="mb-3 flex flex-wrap gap-2">
              <Input placeholder="Search name, email, project…" className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All roles</SelectItem>
                  {PROJECT_ROLES.map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}
                </SelectContent>
              </Select>
              <InfoHint title="Search and role filter" className="self-center">
                <p>Search matches name, email or project; the dropdown narrows to one role.</p>
              </InfoHint>
            </div>
            {filtered.length === 0 ? (
              <EmptyState title="No memberships match" />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40">
                      <TableHead>
                        <span className="inline-flex items-center gap-1">
                          User
                          <InfoHint title="User">
                            <p>The account&apos;s name and sign-in email. A status tag means it is disabled and cannot sign in.</p>
                          </InfoHint>
                        </span>
                      </TableHead>
                      <TableHead>
                        <span className="inline-flex items-center gap-1">
                          Project
                          <InfoHint title="Project">
                            <p>The project this role applies to. An &ldquo;archived&rdquo; tag appears if the project has been archived.</p>
                          </InfoHint>
                        </span>
                      </TableHead>
                      <TableHead>
                        <span className="inline-flex items-center gap-1">
                          Role
                          <InfoHint title="Role">
                            <p>What this person can do here, per the Permission matrix. Changes save immediately and go to the audit log.</p>
                          </InfoHint>
                        </span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((m) => (
                      <TableRow key={m.id}>
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <UserAvatar name={m.userName} className="size-7 text-[10px]" />
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium">{m.userName}</div>
                              <div className="truncate text-[11px] text-muted-foreground">{m.userEmail}</div>
                            </div>
                            {m.userStatus !== "active" ? <StatusBadge status={m.userStatus} /> : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="text-sm">{m.projectName}</span>
                          {m.projectStatus !== "active" ? <Badge variant="secondary" className="ml-1.5 text-[10px]">{m.projectStatus}</Badge> : null}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            <Select value={m.role} onValueChange={(v) => changeRole(m, v)} disabled={busy === m.id}>
                              <SelectTrigger className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {PROJECT_ROLES.map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            <Button variant="ghost" size="icon" className="size-8 text-destructive"
                              aria-label={`Remove ${m.userName} from ${m.projectName}`}
                              disabled={busy === m.id} onClick={() => removeAssignment(m)}>
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </BlurFade>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add role assignment</DialogTitle>
            <DialogDescription>Give an existing account a role on a project.</DialogDescription>
          </DialogHeader>
          <form onSubmit={addAssignment} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>User</Label>
                <InfoHint title="User">
                  <p>An existing login account from Users &amp; access. Administrators are left out — they already have full access.</p>
                </InfoHint>
              </div>
              <Select value={addForm.email || undefined}
                onValueChange={(v) => setAddForm((f) => ({ ...f, email: v }))}>
                <SelectTrigger><SelectValue placeholder="Pick a user" /></SelectTrigger>
                <SelectContent>
                  {(usersData?.users ?? []).filter((u) => u.globalRole !== "ADMIN").map((u) => (
                    <SelectItem key={u.id} value={u.email}>{u.name} — {u.email}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Admins aren&apos;t listed — they already have full access everywhere.
                Create new accounts in Users &amp; access.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label>Project</Label>
                  <InfoHint title="Project">
                    <p>The project to give them access to. If they already have a role there, change it in the table instead.</p>
                  </InfoHint>
                </div>
                <Select value={addForm.slug || undefined}
                  onValueChange={(v) => setAddForm((f) => ({ ...f, slug: v }))}>
                  <SelectTrigger><SelectValue placeholder="Project" /></SelectTrigger>
                  <SelectContent>
                    {(projectsData?.projects ?? []).map((p) => (
                      <SelectItem key={p.id} value={p.slug}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label>Role</Label>
                  <InfoHint title="Role">
                    <p>What they can do on that project, per the Permission matrix. Driver gets only the portal; Client sees only shared documents.</p>
                  </InfoHint>
                </div>
                <Select value={addForm.role} onValueChange={(v) => setAddForm((f) => ({ ...f, role: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PROJECT_ROLES.map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={adding || !addForm.email || !addForm.slug} className="press-scale">
                {adding ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />}
                Add
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editRole} onOpenChange={(o) => !o && setEditRole(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit {editRole ? ROLE_LABELS[editRole] : ""} permissions</DialogTitle>
            <DialogDescription>
              Toggle what this role can do. Changes save together when you click Save —
              nothing changes until then.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group} className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{group}</div>
                {CAPABILITIES.filter((c) => c.group === group).map((c) => (
                  <div key={c.permission} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                    <div className="flex items-center gap-1">
                      <Label htmlFor={`perm-${c.permission}`} className="text-sm font-normal">{c.label}</Label>
                      {CAPABILITY_HELP[c.permission] ? (
                        <InfoHint title={c.label}><p>{CAPABILITY_HELP[c.permission]}</p></InfoHint>
                      ) : null}
                    </div>
                    <Switch id={`perm-${c.permission}`}
                      checked={editSelection.includes(c.permission)}
                      onCheckedChange={(v) => setEditSelection((sel) =>
                        v ? [...sel, c.permission] : sel.filter((p) => p !== c.permission))} />
                  </div>
                ))}
              </div>
            ))}
          </div>
          <DialogFooter className="flex-row items-center justify-between sm:justify-between">
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm"
                className="gap-1.5 text-muted-foreground"
                disabled={savingEdit || !editRole}
                onClick={() => editRole && setEditSelection(ROLE_PERMISSIONS[editRole])}>
                <RotateCcw className="size-3.5" /> Restore defaults
              </Button>
              <InfoHint title="Restore defaults">
                <p>Sets the switches back to this role&apos;s built-in defaults; nothing is saved until you Save. The role still shows as &ldquo;custom&rdquo; afterwards.</p>
              </InfoHint>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setEditRole(null)}>Cancel</Button>
              <Button type="button" disabled={savingEdit} className="press-scale" onClick={saveEdit}>
                {savingEdit ? <Loader2 className="size-4 animate-spin" /> : null} Save
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BlurFade delay={0.15}>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1 text-base">
              Global administrators
              <InfoHint title="Global administrators">
                <p>Every Administrator account, disabled ones included. They can open every project and this console; the permission matrix does not limit them.</p>
              </InfoHint>
            </CardTitle>
            <CardDescription>Bypass the permission matrix entirely — full access to every project.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.admins.map((a) => (
              <div key={a.id} className="flex items-center gap-2.5">
                <UserAvatar name={a.name} className="size-7 text-[10px]" />
                <span className="text-sm font-medium">{a.name}</span>
                <span className="text-xs text-muted-foreground">{a.email}</span>
                <StatusBadge status={a.status} className="ml-auto" />
              </div>
            ))}
          </CardContent>
        </Card>
      </BlurFade>
    </div>
  );
}
