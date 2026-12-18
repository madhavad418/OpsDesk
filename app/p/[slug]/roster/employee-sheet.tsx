"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useApi, apiSend } from "@/hooks/use-api";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { InfoHint } from "@/components/shared/info-hint";
import { UserAvatar } from "@/components/shared/user-avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { fmtDate, fmtBytes, titleCase } from "@/lib/format";
import { FileText, Download, Clock3, KeyRound, Copy, RefreshCw, Loader2 } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

function randomPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  const rand = crypto.getRandomValues(new Uint32Array(12));
  for (const r of rand) out += chars[r % chars.length];
  return out + "!";
}

interface Detail {
  employee: {
    id: string; name: string; email: string; ldap: string; jobRole: string;
    driverPin?: "none" | "starting" | "own"; driverLocked?: boolean;
    cohort: string; shiftTiming: string; status: string; phone: string; notes: string;
    hasLogin: boolean;
    leaveBalance: { umbrella: number | null; used: number; remaining: number | null };
  };
  compliance: {
    controls: { id: string; name: string; frequencyDays: number }[];
    cells: Record<string, { status: string; lastCompletedAt?: string; nextDueAt?: string; hasPendingReview?: boolean }>;
  };
  attendance: { date: string; status: string; shift?: string }[];
  leaves: { id: string; type: string; startDate: string; endDate: string; days: number; status: string }[];
  documents: { id: string; title: string; filename: string; status: string; createdAt: string; size: number }[];
}

export function EmployeeSheet({
  slug, employeeId, onOpenChange, canManage,
}: {
  slug: string;
  employeeId: string | null;
  onOpenChange: (open: boolean) => void;
  canManage?: boolean;
}) {
  const { data, loading, refresh } = useApi<Detail>(
    employeeId ? `/api/projects/${slug}/employees/${employeeId}` : null
  );
  const [resetOpen, setResetOpen] = useState(false);
  const [form, setForm] = useState({ password: "", mustChange: true });
  const [saving, setSaving] = useState(false);

  async function resetPin() {
    if (!employeeId || !data) return;
    if (!confirm(`Reset ${data.employee.name}'s attendance PIN to the starting PIN? They'll be signed out and must choose a new PIN at their next sign-in.`)) return;
    try {
      await apiSend(`/api/projects/${slug}/employees/${employeeId}/driver-pin`, "DELETE");
      toast.success(`${data.employee.name} is back on the starting PIN`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reset PIN");
    }
  }

  function openReset() {
    setForm({ password: randomPassword(), mustChange: true });
    setResetOpen(true);
  }

  async function saveReset(e: React.FormEvent) {
    e.preventDefault();
    if (!employeeId) return;
    setSaving(true);
    try {
      await apiSend(`/api/projects/${slug}/employees/${employeeId}/reset-password`, "PATCH", {
        newPassword: form.password, mustChangePassword: form.mustChange,
      });
      navigator.clipboard?.writeText(form.password).catch(() => {});
      toast.success(`Password updated for ${data?.employee.name} — copied to clipboard`);
      setResetOpen(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reset password");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={!!employeeId} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        {loading || !data ? (
          <div className="space-y-3 p-6">
            <Skeleton className="h-10 w-56" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : (
          <>
            <SheetHeader className="pb-1">
              <div className="flex items-center gap-3">
                <UserAvatar name={data.employee.name} className="size-11 text-sm" />
                <div className="min-w-0 flex-1">
                  <SheetTitle className="truncate">{data.employee.name}</SheetTitle>
                  <SheetDescription className="flex flex-wrap items-center gap-2">
                    {data.employee.jobRole}
                    <StatusBadge status={data.employee.status} />
                    <InfoHint title="Role and status">
                      <p>Role decides which compliance checks and training stages apply. Active = working; Pipeline = hired, not started; Inactive = left, kept for history.</p>
                    </InfoHint>
                  </SheetDescription>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  {canManage && data.employee.hasLogin ? (
                    <Button variant="outline" size="sm" onClick={openReset}>
                      <KeyRound className="size-3.5" /> Reset password
                    </Button>
                  ) : null}
                  {canManage && data.employee.driverPin && data.employee.driverPin !== "none" ? (
                    <Button variant="outline" size="sm" onClick={resetPin}
                      title={data.employee.driverPin === "own" ? "Driver has set their own attendance PIN" : "Driver is still on the starting PIN"}>
                      <RefreshCw className="size-3.5" /> Reset attendance PIN
                      <span className={`ml-1 rounded px-1 text-[10px] ${data.employee.driverLocked ? "bg-red-500/15 text-red-700 dark:text-red-400" : data.employee.driverPin === "own" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-amber-500/15 text-amber-700 dark:text-amber-400"}`}>
                        {data.employee.driverLocked ? "locked" : data.employee.driverPin === "own" ? "set" : "starting"}
                      </span>
                    </Button>
                  ) : null}
                </div>
              </div>
            </SheetHeader>

            <div className="px-4 pb-6">
              <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl border bg-muted/30 p-3 text-xs">
                <div className="flex min-w-0 items-center gap-1">
                  <span className="min-w-0 break-words"><span className="text-muted-foreground">Email:</span> {data.employee.email || "—"}</span>
                  <InfoHint title="Email">
                    <p>Their login email; a user account with the same email can sign in to their driver portal.</p>
                  </InfoHint>
                </div>
                <div className="flex min-w-0 items-center gap-1">
                  <span className="min-w-0 break-words"><span className="text-muted-foreground">LDAP:</span> {data.employee.ldap || "—"}</span>
                  <InfoHint title="LDAP">
                    <p>Their company username. A roster CSV import matches people by it when there is no email.</p>
                  </InfoHint>
                </div>
                {/* Cohort (which intake group) and Shift (which hours) are
                    unrelated — each gets its own labelled row. */}
                <div className="flex min-w-0 items-center gap-1">
                  <span className="min-w-0 break-words"><span className="text-muted-foreground">Cohort:</span> {data.employee.cohort || "—"}</span>
                  <InfoHint title="Cohort">
                    <p>The intake group they joined with, used by Training and Hiring by cohort. Blank counts as Unassigned.</p>
                  </InfoHint>
                </div>
                <div className="flex min-w-0 items-center gap-1">
                  <span className="min-w-0 break-words"><span className="text-muted-foreground">Shift:</span> {data.employee.shiftTiming || "—"}</span>
                  <InfoHint title="Shift">
                    <p>Rostered hours. Over 15 minutes after the start is Late; under half the shift is a Half day (no shift: under 4 hours, never Late).</p>
                  </InfoHint>
                </div>
                <div><span className="text-muted-foreground">Phone:</span> {data.employee.phone || "—"}</div>
                <div className="col-span-2 flex items-center gap-1">
                  <span><span className="text-muted-foreground">Login:</span>{" "}
                  {data.employee.hasLogin ? "Has portal access" : "No linked login account"}</span>
                  <InfoHint title="Login">
                    <p>&ldquo;Has portal access&rdquo; = a user account has this record&apos;s email, so they can sign in to their driver portal. Otherwise there is no email or no account uses it.</p>
                  </InfoHint>
                </div>
                {data.employee.notes ? (
                  <div className="col-span-2"><span className="text-muted-foreground">Notes:</span> {data.employee.notes}</div>
                ) : null}
              </div>

              <Tabs defaultValue="compliance">
                <TabsList className="w-full">
                  <TabsTrigger value="compliance" className="flex-1">Compliance</TabsTrigger>
                  <TabsTrigger value="attendance" className="flex-1">Attendance</TabsTrigger>
                  <TabsTrigger value="leave" className="flex-1">Leave</TabsTrigger>
                  <TabsTrigger value="documents" className="flex-1">Documents</TabsTrigger>
                </TabsList>

                <TabsContent value="compliance" className="mt-3 space-y-2">
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    Status from senior-approved records
                    <InfoHint title="Compliance">
                      <p>One line per active check and training stage, from this person&apos;s latest senior-approved record. The amber clock means a newer record awaits review and doesn&apos;t count yet.</p>
                    </InfoHint>
                  </div>
                  {data.compliance.controls.length === 0 ? (
                    <EmptyState title="No active controls" />
                  ) : (
                    data.compliance.controls.map((ctrl) => {
                      const cell = data.compliance.cells[`${ctrl.id}_${data.employee.id}`];
                      return (
                        <div key={ctrl.id}
                          className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                          <div>
                            <div className="font-medium">{ctrl.name}</div>
                            <div className="text-[11px] text-muted-foreground">
                              {cell?.lastCompletedAt
                                ? `Last: ${fmtDate(cell.lastCompletedAt)} · Next due: ${fmtDate(cell.nextDueAt)}`
                                : "Never recorded"}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {cell?.hasPendingReview ? (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Clock3 className="size-3.5 text-amber-500" />
                                </TooltipTrigger>
                                <TooltipContent>A newer check is awaiting senior review</TooltipContent>
                              </Tooltip>
                            ) : null}
                            <StatusBadge status={cell?.status ?? "missing"} />
                          </div>
                        </div>
                      );
                    })
                  )}
                </TabsContent>

                <TabsContent value="attendance" className="mt-3">
                  <div className="mb-2 flex items-center gap-1 text-[11px] text-muted-foreground">
                    Last 31 marked days
                    <InfoHint title="Attendance">
                      <p>Up to 31 most recent marked days, newest first, including marks awaiting review. Present, Late and Half day come from check-in/out times against their shift.</p>
                    </InfoHint>
                  </div>
                  {data.attendance.length === 0 ? (
                    <EmptyState title="No attendance records yet" />
                  ) : (
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {data.attendance.map((a) => (
                        <div key={a.date} className="flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs">
                          <span>{fmtDate(a.date)}</span>
                          <StatusBadge status={a.status} className="scale-90" />
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="leave" className="mt-3 space-y-2">
                  <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-3 py-2 text-xs">
                    <span className="flex items-center gap-1 text-muted-foreground">
                      Leave umbrella
                      <InfoHint title="Leave umbrella">
                        <p>Total leave days allowed (blank = Unlimited). Remaining = allowance minus pending and approved days that draw on it; Unpaid never does, and there is no yearly reset.</p>
                      </InfoHint>
                    </span>
                    <span className="font-semibold">
                      {data.employee.leaveBalance.umbrella === null
                        ? "Unlimited"
                        : `${Math.max(data.employee.leaveBalance.remaining ?? 0, 0)} of ${data.employee.leaveBalance.umbrella} day${data.employee.leaveBalance.umbrella === 1 ? "" : "s"} remaining`}
                    </span>
                  </div>
                  {data.leaves.length === 0 ? (
                    <EmptyState title="No leave history" />
                  ) : (
                    data.leaves.map((l) => (
                      <div key={l.id} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                        <div>
                          <div className="font-medium">{titleCase(l.type)}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {fmtDate(l.startDate)} → {fmtDate(l.endDate)} · {l.days} day{l.days > 1 ? "s" : ""}
                          </div>
                        </div>
                        <StatusBadge status={l.status} />
                      </div>
                    ))
                  )}
                </TabsContent>

                <TabsContent value="documents" className="mt-3 space-y-2">
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    Files filed against this person
                    <InfoHint title="Documents">
                      <p>Every file uploaded for this person, newest first; Pending awaits senior verification. Empty without permission to view documents.</p>
                    </InfoHint>
                  </div>
                  {data.documents.length === 0 ? (
                    <EmptyState title="No documents" />
                  ) : (
                    data.documents.map((d) => (
                      <div key={d.id} className="flex items-center gap-3 rounded-lg border px-3 py-2 text-sm">
                        <FileText className="size-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{d.title}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {fmtDate(d.createdAt)} · {fmtBytes(d.size)}
                          </div>
                        </div>
                        <StatusBadge status={d.status} />
                        <a href={`/api/projects/${slug}/documents/${d.id}`} target="_blank" rel="noreferrer"
                          className="text-primary hover:text-primary/80" aria-label={`Download ${d.title}`}>
                          <Download className="size-4" />
                        </a>
                      </div>
                    ))
                  )}
                </TabsContent>
              </Tabs>
            </div>
          </>
        )}
      </SheetContent>

      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Set new password</DialogTitle>
            <DialogDescription>
              For <b>{data?.employee.name}</b> ({data?.employee.email}). Type a password or use
              the generated one, then share it with them securely.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveReset} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>New password *</Label>
                <InfoHint title="New password">
                  <p>Replaces the password on this person&apos;s login account, at least 8 characters. Saving copies it to your clipboard — share it privately.</p>
                </InfoHint>
              </div>
              <div className="flex gap-2">
                <Input required minLength={8} maxLength={100} value={form.password} className="font-mono"
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
                <Button type="button" variant="outline" size="icon" aria-label="Generate password"
                  onClick={() => setForm((f) => ({ ...f, password: randomPassword() }))}>
                  <RefreshCw className="size-4" />
                </Button>
                <Button type="button" variant="outline" size="icon" aria-label="Copy password"
                  onClick={() => { navigator.clipboard.writeText(form.password); toast.info("Password copied"); }}>
                  <Copy className="size-4" />
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">Minimum 8 characters.</p>
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-3 py-2">
              <span className="flex items-center gap-1">
                <Label htmlFor="emp-must-change" className="text-sm">Require change at next login</Label>
                <InfoHint title="Require change at next login">
                  <p>When on, they must choose their own password at first sign-in, so only they know it.</p>
                </InfoHint>
              </span>
              <Switch id="emp-must-change" checked={form.mustChange}
                onCheckedChange={(v) => setForm((f) => ({ ...f, mustChange: v }))} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setResetOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving} className="press-scale">
                {saving ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
                Set password
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Sheet>
  );
}
