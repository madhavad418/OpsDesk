"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, CalendarCheck, CalendarClock, Paperclip, CheckCircle2, AlertTriangle } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { useApi, apiSend, apiUpload } from "@/hooks/use-api";
import { InfoHint } from "@/components/shared/info-hint";
import { shrinkToFit } from "@/lib/shrink";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const MAX_UPLOAD = 10 * 1024 * 1024; // mirrors MAX_UPLOAD_BYTES server-side
const AI_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

export interface LeaveApproveTarget {
  id: string; employeeId: string; employeeName: string; documentId?: string;
  startDate?: string; endDate?: string;
}

interface Capacity {
  activeHeadcount: number; capPercent: number; cap: number;
  days: { date: string; onLeave: number }[];
}

/** Approving a leave request always calls it planned or unplanned, and
 *  always needs a supporting document on file — mandatory on every new
 *  request already, but an older one may predate that rule, so the approver
 *  can attach one right here rather than being stuck. Shared by the
 *  Approvals inbox and the Leave page's own Requests tab. */
export function LeaveApproveDialog({
  slug, target, onOpenChange, onApproved,
}: {
  slug: string;
  target: LeaveApproveTarget | null;
  onOpenChange: (open: boolean) => void;
  onApproved: () => void;
}) {
  const [plannedType, setPlannedType] = useState<"planned" | "unplanned" | "">("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (target) {
      // Intentional: re-initialize the controlled form each time the dialog opens.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPlannedType("");
      setFile(null);
    }
  }, [target]);

  const needsDocument = !!target && !target.documentId;

  // Day-by-day leave load for exactly this request's dates, excluding the
  // request itself so approving it counts once, not twice.
  const { data: capacity } = useApi<Capacity>(
    target?.startDate && target.endDate
      ? `/api/projects/${slug}/leave/capacity?from=${target.startDate}&to=${target.endDate}&exclude=${target.id}`
      : null
  );

  /** Days where approving this request would push leave past the cap. */
  const overCap = useMemo(() => {
    if (!capacity) return [];
    return capacity.days
      .map((d) => ({ ...d, after: d.onLeave + 1 }))
      .filter((d) => d.after > capacity.cap);
  }, [capacity]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!target || !plannedType) return;
    if (needsDocument && !file) return;
    if (overCap.length && !confirm(
      `This puts more than the ${capacity?.capPercent}% cap on leave for ${overCap.length} day(s). Approve anyway?`
    )) return;
    setSaving(true);
    try {
      let documentId: string | undefined;
      if (needsDocument && file) {
        const small = AI_TYPES.includes(file.type) ? await shrinkToFit(file, MAX_UPLOAD) : file;
        if (!small) throw new Error("File is over 10 MB even after compression");
        const form = new FormData();
        form.set("file", small);
        form.set("employeeId", target.employeeId);
        form.set("purpose", "leave");
        form.set("title", `Leave attachment — ${new Date().toISOString().slice(0, 10)}`);
        const up = await apiUpload(`/api/projects/${slug}/documents`, form);
        documentId = up.id as string;
      }
      await apiSend(`/api/projects/${slug}/leave/${target.id}`, "PATCH", {
        action: "approve", plannedType, documentId,
      });
      toast.success(`Approved ${target.employeeName}'s leave (${plannedType})`);
      onOpenChange(false);
      onApproved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to approve");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <div className="flex items-center gap-1.5">
            <DialogTitle>Approve leave</DialogTitle>
            <InfoHint title="Approve leave">
              <p>Marks every requested day as <b>Leave</b> in Attendance and the attachment as verified. The balance doesn&rsquo;t change — pending days were already counted.</p>
            </InfoHint>
          </div>
          <DialogDescription>{target?.employeeName}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          {/* Over-capacity warning — shown before the approver commits, not
              after. Loud, but not a block: a manager may still have cause. */}
          {overCap.length && capacity ? (
            <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="size-3.5 shrink-0" />
                Over the {capacity.capPercent}% leave cap
                <InfoHint title="Leave cap">
                  <p>Cap = {capacity.capPercent}% of {capacity.activeHeadcount} active, rounded down = {capacity.cap} people. Each day counts people on approved leave plus this person — a warning, not a block.</p>
                </InfoHint>
              </div>
              <p>
                No more than <b>{capacity.cap}</b> of {capacity.activeHeadcount} active team members should be on
                leave at once. Approving this exceeds that on{" "}
                <b>{overCap.length} day{overCap.length === 1 ? "" : "s"}</b>:
              </p>
              <ul className="space-y-0.5 pl-1">
                {overCap.slice(0, 4).map((d) => (
                  <li key={d.date}>• {fmtDate(d.date)} — <b>{d.after}</b> on leave (cap {capacity.cap})</li>
                ))}
                {overCap.length > 4 ? <li>• +{overCap.length - 4} more</li> : null}
              </ul>
            </div>
          ) : capacity && target?.startDate ? (
            <div className="flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="size-3.5 shrink-0" />
              Within the {capacity.capPercent}% cap — at most{" "}
              {Math.max(...capacity.days.map((d) => d.onLeave)) + 1} of {capacity.activeHeadcount} on leave
              <InfoHint title="Leave cap">
                <p>Cap = {capacity.capPercent}% of {capacity.activeHeadcount} active, rounded down = {capacity.cap} people. &ldquo;At most&rdquo; = busiest day&rsquo;s approved leave plus this person.</p>
              </InfoHint>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <Label>Planned or unplanned? *</Label>
              <InfoHint title="Planned or unplanned?">
                <p><b>Planned</b> = agreed in advance; <b>Unplanned</b> = short notice (sickness, emergency). Feeds the &ldquo;% unplanned&rdquo; figures on Leave → Summary.</p>
              </InfoHint>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(["planned", "unplanned"] as const).map((v) => (
                <button key={v} type="button" onClick={() => setPlannedType(v)}
                  className={cn(
                    "press-scale flex items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium transition-colors",
                    plannedType === v ? "border-primary bg-primary/10" : "hover:bg-accent"
                  )}>
                  {v === "planned" ? <CalendarCheck className="size-3.5" /> : <CalendarClock className="size-3.5" />}
                  {v === "planned" ? "Planned" : "Unplanned"}
                </button>
              ))}
            </div>
          </div>

          {needsDocument ? (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Supporting document *</Label>
                <InfoHint title="Supporting document">
                  <p>Needed only when the request has no attachment. Saved to Documents under this team member and marked verified on approval.</p>
                </InfoHint>
              </div>
              <Input type="file" required accept=".pdf,.jpg,.jpeg,.png,.webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="text-[11px] text-muted-foreground">
                This request has no attachment on file. One is required to approve it. Files over 10 MB are
                compressed automatically.
              </p>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="size-3.5 shrink-0" /> Attachment on file
              <InfoHint title="Attachment on file">
                <p>The evidence filed with this request. Approving marks it verified.</p>
              </InfoHint>
              {target?.documentId ? (
                <a href={`/api/projects/${slug}/documents/${target.documentId}`} target="_blank" rel="noreferrer"
                  className="ml-auto flex items-center gap-1 text-primary hover:underline">
                  <Paperclip className="size-3" /> View
                </a>
              ) : null}
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving || !plannedType || (needsDocument && !file)}
              variant={overCap.length ? "destructive" : "default"} className="press-scale">
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {saving ? "Approving…" : overCap.length ? "Approve anyway" : "Approve"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
