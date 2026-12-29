"use client";

import { use, useState } from "react";
import { toast } from "sonner";
import { Check, X, Plus, Loader2, Download, Pencil, CalendarDays, CalendarRange, Tags, Paperclip, ChartColumn } from "lucide-react";
import { useApi, apiSend, apiUpload } from "@/hooks/use-api";
import { shrinkToFit } from "@/lib/shrink";
import { downloadCsv } from "@/lib/csv";
import { LeaveCalendar } from "@/components/shared/leave-calendar";
import { LeaveApproveDialog, type LeaveApproveTarget } from "@/components/shared/leave-approve-dialog";
import { LeaveSummaryView } from "./summary-view";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fmtDate, titleCase } from "@/lib/format";
import { diffDays } from "@/lib/compliance";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";

const MAX_UPLOAD = 10 * 1024 * 1024; // mirrors MAX_UPLOAD_BYTES server-side

/** A form label with its ⓘ beside it — never inside the <label>, where the
 *  button would become the label's control. */
function HintLabel({ label, htmlFor, className, children }: {
  label: string; htmlFor?: string; className?: string; children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-1">
      <Label htmlFor={htmlFor} className={className}>{label}</Label>
      <InfoHint title={label.replace(/\s*\*$/, "")}>{children}</InfoHint>
    </div>
  );
}

interface LeaveRow {
  id: string; employeeId: string; employeeName: string; employeeRole: string;
  type?: string; categoryName?: string; startDate: string; endDate: string; days: number;
  hrPending?: boolean; noHrReview?: boolean; reason?: string; status: string; decisionNote?: string; documentId?: string;
  plannedType?: string; createdAt: string;
}

interface CategoryRow {
  id: string; key: string; name: string; classification: string;
  paidNote: string; durationNote: string; hasAnnualQuota: boolean;
  annualQuotaDays: number | null; operationalNote: string; active: boolean; order: number;
}

function RequestsTab({ slug }: { slug: string }) {
  const [statusTab, setStatusTab] = useState("pending");
  const { data, error, loading, refresh } = useApi<{ leaves: LeaveRow[] }>(
    `/api/projects/${slug}/leave?status=${statusTab}`
  );
  const { data: roster } = useApi<{ employees: {
    id: string; name: string; status: string;
    leaveBalance: { umbrella: number | null; used: number; remaining: number | null };
  }[] }>(`/api/projects/${slug}/employees`);
  const { data: categoriesData } = useApi<{ categories: CategoryRow[] }>(
    `/api/projects/${slug}/leave-categories`
  );
  const activeCategories = (categoriesData?.categories ?? []).filter((c) => c.active);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [approvingLeave, setApprovingLeave] = useState<LeaveApproveTarget | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ employeeId: "", categoryId: "", startDate: "", endDate: "", reason: "" });
  const [file, setFile] = useState<File | null>(null);
  const [creating, setCreating] = useState(false);

  async function decide(row: LeaveRow, action: "approve" | "reject") {
    const note = action === "reject"
      ? prompt(`Reason for rejecting ${row.employeeName}'s request? (optional)`) ?? undefined
      : undefined;
    setDeciding(row.id);
    try {
      await apiSend(`/api/projects/${slug}/leave/${row.id}`, "PATCH", { action, note });
      toast.success(`${action === "approve" ? "Approved" : "Rejected"} ${row.employeeName}'s leave`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setDeciding(null);
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return; // attachment is mandatory
    setCreating(true);
    try {
      // Evidence is mandatory: upload it first (compressing anything over the
      // 10 MB cap, same as the AI-uploads dropzone), then reference it.
      const small = await shrinkToFit(file, MAX_UPLOAD);
      if (!small) throw new Error("File is over 10 MB even after compression");
      const upForm = new FormData();
      upForm.set("file", small);
      upForm.set("employeeId", form.employeeId);
      upForm.set("purpose", "leave");
      upForm.set("title", `Leave attachment — ${new Date().toISOString().slice(0, 10)}`);
      const up = await apiUpload(`/api/projects/${slug}/documents`, upForm);

      await apiSend(`/api/projects/${slug}/leave`, "POST", {
        ...form,
        reason: form.reason || undefined,
        documentId: up.id as string,
      });
      toast.success("Leave request created");
      setCreateOpen(false);
      setForm({ employeeId: "", categoryId: "", startDate: "", endDate: "", reason: "" });
      setFile(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setCreating(false);
    }
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        <InfoHint title="Export CSV">
          <p>Downloads the requests in the current status tab — exactly the list below, one row per request.</p>
        </InfoHint>
        <Button variant="outline" onClick={() => downloadCsv(`${slug}-leave-${statusTab}.csv`, (data?.leaves ?? []).map((l) => ({
          Employee: l.employeeName, Role: l.employeeRole, Type: l.categoryName ?? l.type ?? "",
          From: l.startDate, To: l.endDate, Days: l.days, Status: l.status,
          Reason: l.reason ?? "", Note: l.decisionNote ?? "",
        })))} disabled={!data?.leaves.length}>
          <Download className="size-4" /> <span className="hidden sm:inline">Export CSV</span>
        </Button>
        <Button className="press-scale" onClick={() => setCreateOpen(true)}>
          <Plus className="size-4" /> New request
        </Button>
      </div>

      <div className="mb-4 flex items-center gap-2">
        <Tabs value={statusTab} onValueChange={setStatusTab}>
          <TabsList>
            <TabsTrigger value="pending">Pending</TabsTrigger>
            <TabsTrigger value="approved">Approved</TabsTrigger>
            <TabsTrigger value="rejected">Rejected</TabsTrigger>
            <TabsTrigger value="all">All</TabsTrigger>
          </TabsList>
        </Tabs>
        <InfoHint title="Request status">
          <p>Requests by status, newest first (latest 300). Days are calendar days, both ends counted, weekends included.</p>
        </InfoHint>
      </div>

      {(data?.leaves ?? []).length === 0 ? (
        <EmptyState title={`No ${statusTab === "all" ? "" : statusTab + " "}requests`}
          description="Leave requests from drivers and managers appear here." />
      ) : (
        <div className="space-y-2">
          {data!.leaves.map((l, i) => (
            <BlurFade key={l.id} delay={Math.min(i * 0.04, 0.3)}>
              <Card className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <UserAvatar name={l.employeeName} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{l.employeeName}</span>
                      <span className="text-xs text-muted-foreground">{l.employeeRole}</span>
                      <StatusBadge status={l.status} />
                      {l.plannedType ? (
                        <Badge variant="outline" className="font-normal capitalize">{l.plannedType}</Badge>
                      ) : null}
                      {l.status === "pending" && l.noHrReview ? (
                        <Badge variant="outline" className="font-normal">Not reviewed by HR</Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{l.categoryName ?? titleCase(l.type ?? "leave")}</span>
                      {" · "}{fmtDate(l.startDate)} → {fmtDate(l.endDate)} · {l.days} day{l.days > 1 ? "s" : ""}
                      {l.reason ? <> · “{l.reason}”</> : null}
                      {l.decisionNote ? <> · Note: {l.decisionNote}</> : null}
                      {l.documentId ? (
                        <>
                          {" · "}
                          <a href={`/api/projects/${slug}/documents/${l.documentId}`} target="_blank" rel="noreferrer"
                            className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline">
                            <Paperclip className="size-3" /> Attachment
                          </a>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {l.status === "pending" && l.hrPending ? <a className="text-sm text-primary underline" href={`/p/${slug}/daily-check`}>Awaiting HR review</a> : l.status === "pending" ? (
                    <div className="flex gap-2">
                      <Button size="sm" disabled={deciding === l.id}
                        className="press-scale bg-emerald-600 text-white hover:bg-emerald-700"
                        onClick={() => setApprovingLeave({
                          id: l.id, employeeId: l.employeeId, employeeName: l.employeeName,
                          documentId: l.documentId, startDate: l.startDate, endDate: l.endDate,
                        })}>
                        {deciding === l.id ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                        Approve
                      </Button>
                      <Button size="sm" variant="outline" disabled={deciding === l.id}
                        className="press-scale text-destructive hover:bg-destructive/10"
                        onClick={() => decide(l, "reject")}>
                        <X className="size-3.5" /> Reject
                      </Button>
                    </div>
                  ) : null}
                </div>
              </Card>
            </BlurFade>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New leave request</DialogTitle>
            <DialogDescription>File a request on behalf of a team member.</DialogDescription>
          </DialogHeader>
          <form onSubmit={create} className="space-y-3">
            <div className="space-y-1.5">
              <HintLabel label="Team member *">
                <p>Active roster members. &ldquo;N days left&rdquo; = their <b>Leave umbrella</b> minus pending and approved days in quota categories.</p>
              </HintLabel>
              <Select value={form.employeeId} onValueChange={(v) => setForm((f) => ({ ...f, employeeId: v }))}>
                <SelectTrigger><SelectValue placeholder="Select member" /></SelectTrigger>
                <SelectContent>
                  {(roster?.employees ?? []).filter((e) => e.status === "active").map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                      {e.leaveBalance.umbrella !== null
                        ? ` — ${Math.max(e.leaveBalance.remaining ?? 0, 0)} days left`
                        : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <HintLabel label="Category *">
                <p>Active leave types from the Categories tab. Only categories with <b>Annual quota days</b> come off the person&rsquo;s balance.</p>
              </HintLabel>
              <Select value={form.categoryId} onValueChange={(v) => setForm((f) => ({ ...f, categoryId: v }))}>
                <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
                <SelectContent>
                  {activeCategories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <HintLabel label="From *">
                  <p>The first day off. Length counts calendar days From → To, both included.</p>
                </HintLabel>
                <Input type="date" required value={form.startDate}
                  onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <HintLabel label="To *">
                  <p>The last day off. Use the same date as From for a single day.</p>
                </HintLabel>
                <Input type="date" required min={form.startDate} value={form.endDate}
                  onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} />
              </div>
            </div>
            <div className="space-y-1.5">
              <HintLabel label="Reason">
                <p>Optional. Shown on the request card, the calendar and the CSV export.</p>
              </HintLabel>
              <Textarea rows={2} value={form.reason}
                onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <HintLabel label="Attachment *">
                <p>Required. Saved to Documents under this team member and linked to the request.</p>
              </HintLabel>
              <Input type="file" required accept=".pdf,.jpg,.jpeg,.png,.webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="text-[11px] text-muted-foreground">
                Medical note, travel proof, or other supporting evidence — required to submit. Files over 10 MB
                are compressed automatically.
              </p>
            </div>
            {(() => {
              const emp = roster?.employees.find((e) => e.id === form.employeeId);
              const category = activeCategories.find((c) => c.id === form.categoryId);
              if (!emp || !category || category.annualQuotaDays == null || emp.leaveBalance.umbrella === null) return null;
              const requested = form.startDate && form.endDate && form.endDate >= form.startDate
                ? diffDays(form.endDate, form.startDate) + 1 : null;
              const remaining = Math.max(emp.leaveBalance.remaining ?? 0, 0);
              const overBalance = requested !== null && requested > remaining;
              return (
                <p className={cn("rounded-md px-3 py-2 text-xs font-medium",
                  overBalance ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground")}>
                  {requested !== null
                    ? `${requested} day${requested > 1 ? "s" : ""} requested · ${remaining} remaining`
                    : `${remaining} leave day(s) remaining`}
                  {overBalance ? " — not enough balance for these dates." : ""}
                  <InfoHint title="Leave balance" className="ml-1 align-middle">
                    <p><b>Remaining</b> = Leave umbrella minus pending and approved days in quota categories. Requesting more than remaining is refused.</p>
                  </InfoHint>
                </p>
              );
            })()}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={creating || !form.employeeId || !form.categoryId || !file} className="press-scale">
                {creating ? <Loader2 className="size-4 animate-spin" /> : null} {creating ? "Uploading…" : "Submit"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <LeaveApproveDialog slug={slug} target={approvingLeave}
        onOpenChange={(o) => !o && setApprovingLeave(null)} onApproved={refresh} />
    </div>
  );
}

const EMPTY_CATEGORY = {
  name: "", classification: "", paidNote: "", durationNote: "",
  hasAnnualQuota: false, annualQuotaDays: "", operationalNote: "", order: 0,
};

function CategoriesTab({ slug, canManage }: { slug: string; canManage: boolean }) {
  const { data, error, loading, refresh } = useApi<{ categories: CategoryRow[] }>(
    `/api/projects/${slug}/leave-categories`
  );
  const [editing, setEditing] = useState<CategoryRow | "new" | null>(null);
  const [form, setForm] = useState(EMPTY_CATEGORY);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  function openEditor(c: CategoryRow | "new") {
    setEditing(c);
    setForm(c === "new" ? EMPTY_CATEGORY : {
      name: c.name, classification: c.classification, paidNote: c.paidNote,
      durationNote: c.durationNote, hasAnnualQuota: c.hasAnnualQuota,
      annualQuotaDays: c.annualQuotaDays != null ? String(c.annualQuotaDays) : "",
      operationalNote: c.operationalNote, order: c.order,
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: form.name,
        classification: form.classification,
        paidNote: form.paidNote,
        durationNote: form.durationNote,
        hasAnnualQuota: form.hasAnnualQuota,
        annualQuotaDays: form.annualQuotaDays.trim() === "" ? null : Number(form.annualQuotaDays),
        operationalNote: form.operationalNote || undefined,
        order: Number(form.order),
      };
      if (editing === "new") await apiSend(`/api/projects/${slug}/leave-categories`, "POST", payload);
      else if (editing) await apiSend(`/api/projects/${slug}/leave-categories/${editing.id}`, "PATCH", payload);
      toast.success(editing === "new" ? "Category created" : "Category updated");
      setEditing(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(c: CategoryRow, active: boolean) {
    setTogglingId(c.id);
    try {
      await apiSend(`/api/projects/${slug}/leave-categories/${c.id}`, "PATCH", { active });
      toast.success(`${c.name} marked ${active ? "active" : "inactive"}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setTogglingId(null);
    }
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div>
      <div className="mb-3 flex items-center justify-end gap-2">
        <InfoHint title="Leave categories">
          <p>The leave types people can pick when filing a request. The switch turns one on or off for new requests only.</p>
        </InfoHint>
        {canManage ? (
          <Button className="press-scale" onClick={() => openEditor("new")}>
            <Plus className="size-4" /> New category
          </Button>
        ) : null}
      </div>
      {(data?.categories ?? []).length === 0 ? (
        <EmptyState icon={Tags} title="No leave categories yet"
          description="Categories define what drivers can request leave against." />
      ) : (
        <div className="space-y-2">
          {data!.categories.map((c, i) => (
            <BlurFade key={c.id} delay={Math.min(i * 0.04, 0.3)}>
              <Card className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Tags className="size-4 shrink-0 text-primary" />
                  <span className="text-sm font-semibold">{c.name}</span>
                  <Badge variant="secondary" className="text-[10px]">{c.classification}</Badge>
                  {!c.active ? <Badge variant="outline" className="text-[10px]">Inactive</Badge> : null}
                  {canManage ? (
                    <div className="ml-auto flex items-center gap-2">
                      <Switch checked={c.active} disabled={togglingId === c.id}
                        onCheckedChange={(v) => toggleActive(c, v)} />
                      <Button variant="outline" size="sm" onClick={() => openEditor(c)}>
                        <Pencil className="size-3.5" /> Edit
                      </Button>
                    </div>
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {c.paidNote} · {c.durationNote}
                  {c.hasAnnualQuota && c.annualQuotaDays != null ? ` · ${c.annualQuotaDays} days/year` : ""}
                  {c.operationalNote ? ` · ${c.operationalNote}` : ""}
                </p>
              </Card>
            </BlurFade>
          ))}
        </div>
      )}

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "New leave category" : "Edit leave category"}</DialogTitle>
            <DialogDescription>Categories appear in the leave request form for drivers and managers.</DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <HintLabel label="Name *">
                <p>What people pick in the request form, and the label used across Leave. Names too close to an existing one are refused.</p>
              </HintLabel>
              <Input required minLength={2} maxLength={80} value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <HintLabel label="Classification *">
                <p>A short grouping badge, e.g. Statutory / Protected. Display only — not the approver&rsquo;s Planned/Unplanned tag.</p>
              </HintLabel>
              <Input required minLength={2} maxLength={60} value={form.classification}
                onChange={(e) => setForm((f) => ({ ...f, classification: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <HintLabel label="Order">
                <p>Position in the list and in the request form — lower numbers come first.</p>
              </HintLabel>
              <Input type="number" min={0} max={999} value={form.order}
                onChange={(e) => setForm((f) => ({ ...f, order: Number(e.target.value) }))} />
            </div>
            <div className="space-y-1.5">
              <HintLabel label="Paid note *">
                <p>Whether this leave is paid, in plain words (e.g. &ldquo;Yes&rdquo;). Display only — shown on the card.</p>
              </HintLabel>
              <Input required maxLength={80} value={form.paidNote}
                onChange={(e) => setForm((f) => ({ ...f, paidNote: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <HintLabel label="Duration note *">
                <p>How much can be taken, in plain words. Display only — the enforced limit is Annual quota days plus each person&rsquo;s Leave umbrella.</p>
              </HintLabel>
              <Input required maxLength={120} value={form.durationNote}
                onChange={(e) => setForm((f) => ({ ...f, durationNote: e.target.value }))} />
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
              <HintLabel label="Has annual quota" htmlFor="cat-quota" className="text-xs">
                <p>Marks a yearly entitlement. It deducts nothing on its own — only a value in <b>Annual quota days</b> does.</p>
              </HintLabel>
              <Switch id="cat-quota" checked={form.hasAnnualQuota}
                onCheckedChange={(v) => setForm((f) => ({ ...f, hasAnnualQuota: v }))} />
            </div>
            <div className="space-y-1.5">
              <HintLabel label="Annual quota days">
                <p>Set only for leave that uses up a balance (e.g. vacation). Requests in it are subtracted from each person&rsquo;s <b>Leave umbrella</b>; overdrawing is refused.</p>
              </HintLabel>
              <Input type="number" min={0} max={365} value={form.annualQuotaDays}
                onChange={(e) => setForm((f) => ({ ...f, annualQuotaDays: e.target.value }))} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <HintLabel label="Operational note">
                <p>Optional guidance for approvers and planners, shown at the end of the card.</p>
              </HintLabel>
              <Textarea rows={2} maxLength={300} value={form.operationalNote}
                onChange={(e) => setForm((f) => ({ ...f, operationalNote: e.target.value }))} />
            </div>
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" disabled={saving} className="press-scale">
                {saving ? <Loader2 className="size-4 animate-spin" /> : null} Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function LeavePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const [tab, setTab] = useState("calendar");
  const { data: summary } = useApi<{ role: string; permissions?: string[] }>(`/api/projects/${slug}/summary`);
  const can = (p: string) => summary?.role === "ADMIN" || !!summary?.permissions?.includes(p);
  const canManageCategories = can("manage:leave-categories");

  return (
    <div>
      <PageHeader
        title="Leave management"
        description="Review requests; approvals write straight into the attendance calendar."
        info={<p>Approving marks every requested day as <b>Leave</b> in Attendance. Balance = <b>Leave umbrella</b> minus pending and approved days in quota categories.</p>}
      />
      <Tabs value={tab} onValueChange={setTab} className="mb-4">
        <TabsList>
          <TabsTrigger value="calendar"><CalendarRange className="size-3.5" /> Calendar</TabsTrigger>
          <TabsTrigger value="requests"><CalendarDays className="size-3.5" /> Requests</TabsTrigger>
          <TabsTrigger value="categories"><Tags className="size-3.5" /> Categories</TabsTrigger>
          <TabsTrigger value="summary"><ChartColumn className="size-3.5" /> Summary</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "calendar"
        ? <LeaveCalendar slug={slug} canApprove={can("manage:leave")} />
        : tab === "requests"
          ? <RequestsTab slug={slug} />
          : tab === "summary"
            ? <LeaveSummaryView slug={slug} />
            : <CategoriesTab slug={slug} canManage={canManageCategories} />}
    </div>
  );
}
