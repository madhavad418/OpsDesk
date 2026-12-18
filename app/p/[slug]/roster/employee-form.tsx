"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiSend } from "@/hooks/use-api";
import { JOB_ROLES, COHORTS } from "@/lib/constants";
import { InfoHint } from "@/components/shared/info-hint";

/** A form label with its ⓘ beside it — never inside the <label>. */
function HintLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1">
      <Label>{label}</Label>
      <InfoHint title={label}>{children}</InfoHint>
    </div>
  );
}

export interface EmployeeRow {
  id: string;
  name: string;
  email: string;
  ldap: string;
  jobRole: string;
  cohort: string;
  shiftTiming: string;
  status: string;
  phone: string;
  notes: string;
  hasLogin?: boolean;
  googleOnboardingDate?: string;
  firstTravelDate?: string;
  trainingStartDate?: string;
  trainingCompletionDate?: string;
  trainingResult?: "completed" | "failed" | null;
  trainingComment?: string;
  leaveUmbrella: number | null;
  deploymentBlock?: { reason: string; since: string; until?: string } | null;
}

const STATUSES = [
  { value: "active", label: "Active" },
  { value: "pipeline", label: "Pipeline" },
  { value: "inactive", label: "Inactive" },
];

export function EmployeeFormDialog({
  slug, open, onOpenChange, employee, shiftTemplates, onSaved,
}: {
  slug: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  employee: EmployeeRow | null; // null = create
  shiftTemplates: string[];
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: "", email: "", ldap: "", jobRole: "Driver", cohort: "",
    shiftTiming: "", status: "active", phone: "", notes: "", leaveUmbrella: "",
    blocked: false, blockReason: "", blockUntil: "",
    googleOnboardingDate: "", firstTravelDate: "", trainingStartDate: "", trainingCompletionDate: "",
    trainingResult: "", trainingComment: "",
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      // Intentional: re-initialize the controlled form each time the dialog opens.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setForm({
        name: employee?.name ?? "",
        email: employee?.email ?? "",
        ldap: employee?.ldap ?? "",
        jobRole: employee?.jobRole ?? "Driver",
        cohort: employee?.cohort ?? "",
        shiftTiming: employee?.shiftTiming ?? "",
        status: employee?.status ?? "active",
        phone: employee?.phone ?? "",
        notes: employee?.notes ?? "",
        leaveUmbrella: employee?.leaveUmbrella != null ? String(employee.leaveUmbrella) : "",
        blocked: !!employee?.deploymentBlock, blockReason: employee?.deploymentBlock?.reason ?? "",
        blockUntil: employee?.deploymentBlock?.until ?? "",
        googleOnboardingDate: employee?.googleOnboardingDate ?? "",
        firstTravelDate: employee?.firstTravelDate ?? "",
        trainingStartDate: employee?.trainingStartDate ?? "",
        trainingCompletionDate: employee?.trainingCompletionDate ?? "",
        trainingResult: employee?.trainingResult ?? "",
        trainingComment: employee?.trainingComment ?? "",
      });
    }
  }, [open, employee]);

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        email: form.email || undefined,
        cohort: form.cohort || undefined,
        shiftTiming: form.shiftTiming || undefined,
        phone: form.phone || undefined,
        notes: form.notes || undefined,
        ldap: form.ldap || undefined,
        // null (edit only) clears a date; undefined would vanish from the JSON.
        googleOnboardingDate: form.googleOnboardingDate || (employee ? null : undefined),
        firstTravelDate: form.firstTravelDate || (employee ? null : undefined),
        trainingStartDate: form.trainingStartDate || (employee ? null : undefined),
        trainingCompletionDate: (form.trainingResult === "completed" && form.trainingCompletionDate) || (employee ? null : undefined),
        trainingResult: (form.trainingResult as "completed" | "failed") || (employee ? null : undefined),
        trainingComment: form.trainingComment.trim() || (employee ? null : undefined),
        // Explicit null (not undefined) so clearing the field actually
        // clears it — undefined would vanish from the JSON body entirely.
        leaveUmbrella: form.leaveUmbrella === "" ? null : Number(form.leaveUmbrella),
        // null lifts an existing block; the readiness engine treats an active
        // block as a hard stop on every planned shift in its window.
        deploymentBlock: form.blocked
          ? { reason: form.blockReason.trim() || "Blocked", since: employee?.deploymentBlock?.since ?? new Date().toISOString().slice(0, 10), until: form.blockUntil || undefined }
          : null,
      };
      if (employee) {
        await apiSend(`/api/projects/${slug}/employees/${employee.id}`, "PATCH", payload);
        toast.success(`${form.name} updated`);
      } else {
        await apiSend(`/api/projects/${slug}/employees`, "POST", payload);
        toast.success(`${form.name} added to roster`);
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{employee ? `Edit ${employee.name}` : "Add team member"}</DialogTitle>
          <DialogDescription>
            {employee
              ? "Update the employee's roster details."
              : "The login email links this person to their private driver portal."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Full name *</Label>
            <Input required value={form.name} onChange={(e) => set("name", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Login email">
              <p>A user account with this email can sign in to their driver portal. CSV import also matches by it, so nobody is duplicated.</p>
            </HintLabel>
            <Input type="email" value={form.email} onChange={(e) => set("email", e.target.value)}
              placeholder="driver@gmail.com" />
          </div>
          <div className="space-y-1.5">
            <HintLabel label="LDAP / username">
              <p>Their company username. A roster CSV import matches people by it when there is no email.</p>
            </HintLabel>
            <Input value={form.ldap} onChange={(e) => set("ldap", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Role">
              <p>Decides which compliance checks and training stages apply, and their role line in Hiring and headcounts.</p>
            </HintLabel>
            <Select value={form.jobRole} onValueChange={(v) => set("jobRole", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {/* Include the record's own role even if it predates the
                    canonical list, so editing never silently wipes it. */}
                {[...new Set<string>([...JOB_ROLES, ...(form.jobRole ? [form.jobRole] : [])])]
                  .map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Status">
              <p><b>Active</b> = working on the project; <b>Pipeline</b> = hired but not started (Hiring only); <b>Inactive</b> = left, kept for history.</p>
            </HintLabel>
            <Select value={form.status} onValueChange={(v) => set("status", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUSES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Cohort">
              <p>The intake group they joined with, used by Training and Hiring by cohort. None counts as Unassigned.</p>
            </HintLabel>
            <Select value={form.cohort || "none"} onValueChange={(v) => set("cohort", v === "none" ? "" : v)}>
              <SelectTrigger><SelectValue placeholder="Select cohort" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">— None —</SelectItem>
                {COHORTS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Shift timing">
              <p>Rostered hours{shiftTemplates.length ? "" : " — no templates set, so type one, e.g. 09:00-18:00"}. Over 15 minutes after the start is Late; under half the shift is a Half day.</p>
            </HintLabel>
            {shiftTemplates.length ? (
              <Select value={form.shiftTiming || "none"} onValueChange={(v) => set("shiftTiming", v === "none" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="Select shift" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— None —</SelectItem>
                  {shiftTemplates.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : (
              <Input value={form.shiftTiming} onChange={(e) => set("shiftTiming", e.target.value)}
                placeholder="5:00AM-2:00PM" />
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Phone</Label>
            <Input value={form.phone} onChange={(e) => set("phone", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Leave umbrella (days/year)">
              <p>Leave allowance in days; remaining = this minus pending and approved days that draw on it. No automatic yearly reset.</p>
            </HintLabel>
            <Input type="number" min={0} max={365} placeholder="Unlimited"
              value={form.leaveUmbrella} onChange={(e) => set("leaveUmbrella", e.target.value)} />
            <p className="text-[11px] text-muted-foreground">
              Total leave days allowed; blank = unlimited. Unpaid leave never draws from it.
            </p>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <HintLabel label="Deployment block">
              <p>Until the optional end date, every planned team-shift they are on is not ready, with your reason as the blocker. They also drop out of the dashboard&apos;s deployable count.</p>
            </HintLabel>
            <label className="flex cursor-pointer items-start gap-2 rounded-md border p-2">
              <input type="checkbox" checked={form.blocked} className="mt-0.5 size-4 accent-primary"
                onChange={(e) => setForm((f) => ({ ...f, blocked: e.target.checked }))} />
              <span className="text-xs">
                <b>Blocked from deployment</b>
                <span className="block text-muted-foreground">HR, compliance or safety restriction. Every planned shift they are on turns red until it is lifted.</span>
              </span>
            </label>
            {form.blocked ? (
              <div className="grid gap-2 sm:grid-cols-[1fr_150px]">
                <Input value={form.blockReason} placeholder="Reason (shown on the dashboard)" maxLength={300}
                  onChange={(e) => set("blockReason", e.target.value)} />
                <Input type="date" value={form.blockUntil} title="Until (optional)"
                  onChange={(e) => set("blockUntil", e.target.value)} />
              </div>
            ) : null}
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <HintLabel label="Onboarding & training milestones">
              <p>The dates are for the record; <b>Training completion</b> is Completed or Failed. Only Completed makes the person production-ready on the Training page.</p>
            </HintLabel>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Google onboarding</span>
                <Input type="date" value={form.googleOnboardingDate} onChange={(e) => set("googleOnboardingDate", e.target.value)} />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">First travel date</span>
                <Input type="date" value={form.firstTravelDate} onChange={(e) => set("firstTravelDate", e.target.value)} />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Training start</span>
                <Input type="date" value={form.trainingStartDate} onChange={(e) => set("trainingStartDate", e.target.value)} />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Training completion</span>
                <select value={form.trainingResult} aria-label="Training completion"
                  className="h-9 w-full rounded-md border bg-transparent px-2 text-sm"
                  onChange={(e) => setForm((f) => ({ ...f, trainingResult: e.target.value, trainingCompletionDate: e.target.value === "completed" ? f.trainingCompletionDate : "" }))}>
                  <option value="">— Not yet —</option>
                  <option value="completed">Completed</option>
                  <option value="failed">Failed</option>
                </select>
              </div>
              {form.trainingResult === "completed" ? (
                <div className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Completion date</span>
                  <Input type="date" value={form.trainingCompletionDate} onChange={(e) => set("trainingCompletionDate", e.target.value)} />
                </div>
              ) : null}
              <div className="col-span-3 space-y-1">
                <span className="text-[11px] text-muted-foreground">Training comment</span>
                <Input value={form.trainingComment} maxLength={500} placeholder="e.g. retest planned for 15 Oct"
                  autoComplete="off" onChange={(e) => set("trainingComment", e.target.value)} />
              </div>
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving} className="press-scale">
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {employee ? "Save changes" : "Add to roster"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
