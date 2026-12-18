"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Car, Clock, ShieldCheck, UploadCloud, Plane, FileText, Loader2,
  CalendarDays, Download, AlertTriangle, Clock3,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useApi, apiSend, apiUpload } from "@/hooks/use-api";
import { shrinkToFit } from "@/lib/shrink";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { StatusBadge } from "@/components/shared/status-badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import { BorderBeam } from "@/components/ui/border-beam";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fmtDate, titleCase, fmtBytes } from "@/lib/format";
import { diffDays } from "@/lib/compliance";
import { cn } from "@/lib/utils";

const MAX_UPLOAD = 10 * 1024 * 1024; // mirrors MAX_UPLOAD_BYTES server-side

interface MeCard {
  employeeId: string;
  project: { name: string; slug: string; client: string };
  profile: {
    name: string; jobRole: string; car?: string; shiftTiming?: string;
    status: string; ldap?: string; weeklyPattern?: string[];
  };
  compliance: {
    controlId: string; name: string; description?: string; frequencyDays: number;
    requiresEvidence: boolean; status: string; lastCompletedAt?: string;
    nextDueAt?: string; daysLeft?: number; hasPendingReview?: boolean; pendingCompletedAt?: string;
  }[];
  attendance: { date: string; status: string; shift?: string; approvalStatus?: string }[];
  leaves: {
    id: string; type: string; categoryName?: string; startDate: string; endDate: string; days: number;
    status: string; reason?: string; decisionNote?: string; documentId?: string; plannedType?: string;
  }[];
  leaveBalance?: { umbrella: number | null; used: number; remaining: number | null };
  documents: {
    id: string; title: string; filename: string; status: string; note?: string;
    createdAt: string; size: number;
  }[];
}

export default function MePage() {
  const { data, error, loading, refresh } = useApi<{ user: { name: string }; cards: MeCard[]; today: string }>(
    "/api/me/summary"
  );
  const [leaveOpen, setLeaveOpen] = useState<MeCard | null>(null);
  const { data: categoriesData } = useApi<{
    categories: {
      id: string; name: string; classification: string; paidNote: string; durationNote: string;
      hasAnnualQuota: boolean; annualQuotaDays: number | null; operationalNote: string;
    }[];
  }>(leaveOpen ? `/api/me/leave-categories?employeeId=${leaveOpen.employeeId}` : null);
  const categories = categoriesData?.categories ?? [];
  const [leaveForm, setLeaveForm] = useState({ categoryId: "", startDate: "", endDate: "", reason: "" });
  const [leaveFile, setLeaveFile] = useState<File | null>(null);
  const [uploadOpen, setUploadOpen] = useState<MeCard | null>(null);
  const [upTitle, setUpTitle] = useState("");
  const [upControl, setUpControl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const selectedCategory = categories.find((c) => c.id === leaveForm.categoryId);

  async function submitLeave(e: React.FormEvent) {
    e.preventDefault();
    if (!leaveOpen || !leaveFile) return; // attachment is mandatory
    setBusy(true);
    try {
      // Evidence is mandatory: upload it first (compressing anything over the
      // 10 MB cap), then reference it on the request.
      const small = await shrinkToFit(leaveFile, MAX_UPLOAD);
      if (!small) throw new Error("File is over 10 MB even after compression");
      const upForm = new FormData();
      upForm.set("file", small);
      upForm.set("employeeId", leaveOpen.employeeId);
      upForm.set("title", `Leave attachment — ${new Date().toISOString().slice(0, 10)}`);
      const up = await apiUpload("/api/me/documents", upForm);

      await apiSend("/api/me/leave", "POST", {
        employeeId: leaveOpen.employeeId,
        ...leaveForm,
        reason: leaveForm.reason || undefined,
        documentId: up.id as string,
      });
      toast.success("Leave request submitted for approval");
      setLeaveOpen(null);
      setLeaveForm({ categoryId: "", startDate: "", endDate: "", reason: "" });
      setLeaveFile(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit");
    } finally {
      setBusy(false);
    }
  }

  async function submitUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadOpen || !file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("employeeId", uploadOpen.employeeId);
      form.set("title", upTitle);
      if (upControl) form.set("controlId", upControl);
      await apiUpload("/api/me/documents", form);
      toast.success("Uploaded — HR will verify it shortly");
      setUploadOpen(null);
      setUpTitle("");
      setUpControl("");
      setFile(null);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  if (!data.cards.length) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title="No employee record linked"
        description="Your login email is not linked to any project roster yet. Contact your project lead."
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hello, ${data.user.name.split(" ")[0]}`}
        description="Your private portal — only you and authorized JSAN staff can see this."
        info={<p>Everything here comes from your roster record, matched by your login email. Check your compliance, attendance, leave and documents, or upload files and request leave.</p>}
      />

      {data.cards.map((card, ci) => {
        const issues = card.compliance.filter((c) => ["overdue", "missing", "due_soon"].includes(c.status));
        return (
          <div key={card.employeeId} className="space-y-4">
            {/* Profile hero */}
            {card.profile.status === "active" && <Link href="/me/attendance" className="block rounded-xl border bg-primary/5 p-4 font-semibold text-primary">My attendance · Check in, view schedule and requests →</Link>}
            <BlurFade delay={ci * 0.1}>
              <Card className="relative overflow-hidden">
                {issues.length === 0 ? <BorderBeam size={120} duration={10} colorFrom="#16a34a" colorTo="#7fc0ec" /> : null}
                <CardContent className="flex flex-wrap items-center gap-4">
                  <UserAvatar name={card.profile.name} className="size-14 text-lg" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold">{card.profile.name}</h2>
                      <StatusBadge status={card.profile.status} />
                      <InfoHint title="Your profile">
                        <p>From the roster record your managers keep — you can&rsquo;t edit it here. Active = working roster, Pipeline = still hiring, Inactive = no longer active.</p>
                      </InfoHint>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {card.project.name} · {card.profile.jobRole}
                      </span>
                      {card.profile.car ? (
                        <span className="inline-flex items-center gap-1"><Car className="size-3.5" />{card.profile.car}</span>
                      ) : null}
                      {card.profile.shiftTiming ? (
                        <span className="inline-flex items-center gap-1"><Clock className="size-3.5" />{card.profile.shiftTiming}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" className="press-scale" onClick={() => setUploadOpen(card)}>
                      <UploadCloud className="size-4" /> Upload document
                    </Button>
                    <InfoHint title="Upload document">
                      <p>Send a file (e.g. a test result or licence) to your managers. It stays Pending under My documents until verified or rejected.</p>
                    </InfoHint>
                    <Button className="press-scale" onClick={() => setLeaveOpen(card)}>
                      <Plane className="size-4" /> Request leave
                    </Button>
                    <InfoHint title="Request leave">
                      <p>Ask for time off, with a supporting file. It stays Pending under My leave requests until a manager decides.</p>
                    </InfoHint>
                  </div>
                </CardContent>
              </Card>
            </BlurFade>

            <div className="grid gap-4 lg:grid-cols-2">
              {/* Compliance */}
              <BlurFade delay={0.1}>
                <Card className="h-full">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <ShieldCheck className="size-4 text-primary" /> My compliance
                      <InfoHint title="My compliance">
                        <p>Checks your job role requires (drug tests, licence, training…), each status from your latest approved check. &ldquo;Need attention&rdquo; counts Overdue, Missing and Due soon.</p>
                      </InfoHint>
                      {issues.length ? <Badge variant="destructive">{issues.length} need attention</Badge> : null}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {card.compliance.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No compliance controls apply to you.</p>
                    ) : (
                      card.compliance.map((c) => (
                        <div key={c.controlId}
                          className={cn(
                            "rounded-lg border px-3 py-2.5",
                            c.status === "overdue" || c.status === "missing"
                              ? "border-red-200 bg-red-50/60 dark:border-red-500/30 dark:bg-red-500/5"
                              : c.status === "due_soon"
                              ? "border-amber-200 bg-amber-50/60 dark:border-amber-500/30 dark:bg-amber-500/5"
                              : ""
                          )}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold">{c.name}</span>
                            <span className="flex items-center gap-1.5">
                              {c.hasPendingReview ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Clock3 className="size-3.5 text-amber-500" />
                                  </TooltipTrigger>
                                  <TooltipContent>Your {fmtDate(c.pendingCompletedAt)} check is awaiting senior review</TooltipContent>
                                </Tooltip>
                              ) : null}
                              <StatusBadge status={c.status} />
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {c.lastCompletedAt
                              ? <>Last completed {fmtDate(c.lastCompletedAt)} · next due {fmtDate(c.nextDueAt)}</>
                              : <>Not completed yet — contact HR to schedule</>}
                            {c.requiresEvidence ? " · evidence required" : ""}
                          </div>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </BlurFade>

              {/* Attendance strip */}
              <BlurFade delay={0.15}>
                <Card className="h-full">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <CalendarDays className="size-4 text-primary" /> Recent attendance
                      <InfoHint title="Recent attendance">
                        <p>Up to 15 recent days your managers marked, newest first. Late = checked in 15+ minutes after shift start; the clock icon means awaiting senior review.</p>
                      </InfoHint>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {card.attendance.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No attendance recorded yet.</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                        {card.attendance.slice(0, 15).map((a) => (
                          <div key={a.date}
                            className="flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs">
                            <span className="font-medium">{fmtDate(a.date)}</span>
                            <span className="flex items-center gap-1">
                              {a.approvalStatus === "pending" ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Clock3 className="size-3 text-amber-500" />
                                  </TooltipTrigger>
                                  <TooltipContent>Awaiting senior review</TooltipContent>
                                </Tooltip>
                              ) : null}
                              <StatusBadge status={a.status} className="scale-90" />
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </BlurFade>

              {/* Leave */}
              <BlurFade delay={0.2}>
                <Card className="h-full">
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="flex items-center gap-2 text-base">
                        <Plane className="size-4 text-violet-500" /> My leave requests
                        <InfoHint title="My leave requests">
                          <p>Your 10 most recent leave requests, newest first. Approved days show as Leave in your attendance; any manager note appears after the dates.</p>
                        </InfoHint>
                      </CardTitle>
                      <div className="flex items-center gap-1">
                        <Badge variant={card.leaveBalance?.remaining !== null && (card.leaveBalance?.remaining ?? 1) <= 0 ? "destructive" : "secondary"}>
                          {!card.leaveBalance || card.leaveBalance.umbrella === null
                            ? "Unlimited balance"
                            : `${Math.max(card.leaveBalance.remaining ?? 0, 0)} of ${card.leaveBalance.umbrella} day${card.leaveBalance.umbrella === 1 ? "" : "s"} left`}
                        </Badge>
                        <InfoHint title="Leave balance">
                          <p>Days left = your allowance (second number) minus pending and approved days in yearly-quota leave types. &ldquo;Unlimited balance&rdquo; means no allowance is set.</p>
                        </InfoHint>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {card.leaves.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No leave requests yet.</p>
                    ) : (
                      card.leaves.map((l) => (
                        <div key={l.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                          <div>
                            <div className="text-sm font-medium">
                              {l.categoryName ?? titleCase(l.type ?? "leave")} · {l.days} day{l.days > 1 ? "s" : ""}
                              {l.plannedType ? <span className="ml-1.5 text-xs font-normal capitalize text-muted-foreground">({l.plannedType})</span> : null}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {fmtDate(l.startDate)} → {fmtDate(l.endDate)}
                              {l.decisionNote ? <> · {l.decisionNote}</> : null}
                              {l.documentId ? (
                                <>
                                  {" · "}
                                  <a href={`/api/me/documents/${l.documentId}`} target="_blank" rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline">
                                    <FileText className="size-3" /> Attachment
                                  </a>
                                </>
                              ) : null}
                            </div>
                          </div>
                          <StatusBadge status={l.status} />
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </BlurFade>

              {/* Documents */}
              <BlurFade delay={0.25}>
                <Card className="h-full">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <FileText className="size-4 text-primary" /> My documents
                      <InfoHint title="My documents">
                        <p>Every document on file for you here, uploaded by you or staff, newest first. Rejected ones show the reason next to the date.</p>
                      </InfoHint>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {card.documents.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        Nothing uploaded yet. Use “Upload document” to submit compliance evidence.
                      </p>
                    ) : (
                      card.documents.map((d) => (
                        <div key={d.id} className="flex items-center gap-2 rounded-lg border px-3 py-2">
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{d.title}</div>
                            <div className="text-xs text-muted-foreground">
                              {fmtDate(d.createdAt)} · {fmtBytes(d.size)}
                              {d.note ? <> · {d.note}</> : null}
                            </div>
                          </div>
                          <StatusBadge status={d.status} />
                          <a href={`/api/me/documents/${d.id}`} target="_blank" rel="noreferrer"
                            className="text-primary hover:text-primary/80" aria-label={`View ${d.title}`}>
                            <Download className="size-4" />
                          </a>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </BlurFade>
            </div>
          </div>
        );
      })}

      {/* Leave dialog */}
      <Dialog open={!!leaveOpen} onOpenChange={(o) => !o && setLeaveOpen(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Request leave</DialogTitle>
            <DialogDescription>Your project lead will review this request.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitLeave} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Type *</Label>
                <InfoHint title="Type">
                  <p>The leave types your project offers. Yearly-quota types (such as annual vacation) can&rsquo;t exceed your remaining balance.</p>
                </InfoHint>
              </div>
              <Select required value={leaveForm.categoryId} onValueChange={(v) => setLeaveForm((f) => ({ ...f, categoryId: v }))}>
                <SelectTrigger><SelectValue placeholder="Select a leave type" /></SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label>From *</Label>
                  <InfoHint title="From">
                    <p>Your first day off.</p>
                  </InfoHint>
                </div>
                <Input type="date" required value={leaveForm.startDate}
                  onChange={(e) => setLeaveForm((f) => ({ ...f, startDate: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label>To *</Label>
                  <InfoHint title="To">
                    <p>Your last day off (included). Calendar days are counted, weekends too, up to 60 per request.</p>
                  </InfoHint>
                </div>
                <Input type="date" required min={leaveForm.startDate} value={leaveForm.endDate}
                  onChange={(e) => setLeaveForm((f) => ({ ...f, endDate: e.target.value }))} />
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Reason</Label>
                <InfoHint title="Reason">
                  <p>Optional. A short explanation for the manager who reviews your request.</p>
                </InfoHint>
              </div>
              <Textarea rows={2} value={leaveForm.reason}
                onChange={(e) => setLeaveForm((f) => ({ ...f, reason: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Attachment *</Label>
                <InfoHint title="Attachment">
                  <p>Required: a PDF or photo, compressed automatically if over 10 MB. Saved under My documents and reviewed with your request.</p>
                </InfoHint>
              </div>
              <Input type="file" required accept=".pdf,.jpg,.jpeg,.png,.webp"
                onChange={(e) => setLeaveFile(e.target.files?.[0] ?? null)} />
              <p className="text-[11px] text-muted-foreground">
                Medical note, travel proof, or other supporting evidence — required to submit.
              </p>
            </div>
            {leaveOpen && selectedCategory?.annualQuotaDays != null && leaveOpen.leaveBalance?.umbrella != null ? (() => {
              const requested = leaveForm.startDate && leaveForm.endDate && leaveForm.endDate >= leaveForm.startDate
                ? diffDays(leaveForm.endDate, leaveForm.startDate) + 1 : null;
              const remaining = Math.max(leaveOpen.leaveBalance.remaining ?? 0, 0);
              const overBalance = requested !== null && requested > remaining;
              return (
                <p className={cn("rounded-md px-3 py-2 text-xs font-medium",
                  overBalance ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground")}>
                  {requested !== null
                    ? `${requested} day${requested > 1 ? "s" : ""} requested · ${remaining} of ${leaveOpen.leaveBalance.umbrella} remaining`
                    : `${remaining} of ${leaveOpen.leaveBalance.umbrella} leave day(s) remaining`}
                  {overBalance ? " — not enough balance for these dates." : ""}
                  <InfoHint title="Days requested" className="ml-1 inline-flex align-middle">
                    <p>Calendar days from From to To, both included. Remaining = allowance minus pending and approved days; asking for more is refused.</p>
                  </InfoHint>
                </p>
              );
            })() : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLeaveOpen(null)}>Cancel</Button>
              <Button type="submit" disabled={busy || !leaveFile} className="press-scale">
                {busy ? <Loader2 className="size-4 animate-spin" /> : null} {busy ? "Uploading…" : "Submit request"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Upload dialog */}
      <Dialog open={!!uploadOpen} onOpenChange={(o) => !o && setUploadOpen(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Upload document</DialogTitle>
            <DialogDescription>
              PDF, JPG, PNG or WEBP up to 10 MB. Only you and authorized HR staff can open it.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitUpload} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Title *</Label>
                <InfoHint title="Title">
                  <p>A short name for the file, e.g. &ldquo;August drug test result&rdquo;, shown under My documents and to reviewers.</p>
                </InfoHint>
              </div>
              <Input required placeholder="August drug test result" value={upTitle}
                onChange={(e) => setUpTitle(e.target.value)} />
            </div>
            {uploadOpen?.compliance.length ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label>Related check (optional)</Label>
                  <InfoHint title="Related check">
                    <p>The compliance check this file is evidence for, or &ldquo;General document&rdquo;. The check&rsquo;s status only updates once staff record and approve it.</p>
                  </InfoHint>
                </div>
                <Select value={upControl || "none"} onValueChange={(v) => setUpControl(v === "none" ? "" : v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">— General document —</SelectItem>
                    {uploadOpen.compliance.map((c) => (
                      <SelectItem key={c.controlId} value={c.controlId}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>File *</Label>
                <InfoHint title="File">
                  <p>PDF, JPG, PNG or WEBP, up to 10 MB. It stays Pending until a senior manager verifies or rejects it.</p>
                </InfoHint>
              </div>
              <Input type="file" required accept=".pdf,.jpg,.jpeg,.png,.webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setUploadOpen(null)}>Cancel</Button>
              <Button type="submit" disabled={busy || !file} className="press-scale">
                {busy ? <Loader2 className="size-4 animate-spin" /> : null} Upload
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
