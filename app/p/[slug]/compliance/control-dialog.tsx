"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Sparkles } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { apiSend } from "@/hooks/use-api";
import { FREQUENCY_PRESETS } from "@/lib/constants";
import { WEEKDAYS, surpriseCadence } from "@/lib/surprise-label";
import { InfoHint } from "@/components/shared/info-hint";

/** A form label with its ⓘ beside it — never inside the <label>, where the
 *  button would become the label's control. Shared by the compliance dialogs. */
export function HintLabel({ label, htmlFor, className, children }: {
  label: string; htmlFor?: string; className?: string; children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-1">
      <Label htmlFor={htmlFor} className={className}>{label}</Label>
      <InfoHint title={label.replace(/\s*\*$/, "")}>{children}</InfoHint>
    </div>
  );
}

export interface ControlRow {
  id: string; key: string; name: string; description?: string;
  frequencyDays: number; oneTime?: boolean; adHoc?: boolean; expiryBased?: boolean;
  category?: "compliance" | "training"; dueSoonDays: number; requiresEvidence: boolean;
  appliesToJobRoles: string[]; active: boolean; aiRule?: string;
  surprise?: {
    enabled: boolean; intervalDays: number; anchorDay?: number; percent: number; cooldownDays: number;
    requireBaseline?: boolean;
  };
}

/** Cadences that make sense for a random spot-check — deliberately shorter
 *  than FREQUENCY_PRESETS, which sets how often a check is *required*. */
const SURPRISE_INTERVALS = [
  { label: "Weekly", days: 7 },
  { label: "Fortnightly", days: 14 },
  { label: "Monthly", days: 30 },
  { label: "Quarterly", days: 91 },
] as const;

export function ControlDialog({
  slug, open, onOpenChange, control, jobRoles, onSaved,
}: {
  slug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  control: ControlRow | null; // null = create
  jobRoles: string[];
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    key: "", name: "", description: "", aiRule: "", frequencyDays: 30, oneTime: false, adHoc: false, dueSoonDays: 3,
    expiryBased: false, category: "compliance" as "compliance" | "training",
    requiresEvidence: true, appliesTo: "all",
    surpriseEnabled: false, surpriseInterval: 30, surpriseAnchor: 1, surprisePercent: 10, surpriseCooldown: 90,
    surpriseBaseline: true,
  });
  const [customFreq, setCustomFreq] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const preset = FREQUENCY_PRESETS.some((p) => p.days === (control?.frequencyDays ?? 30));
      // Intentional: re-initialize the controlled form each time the dialog opens.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCustomFreq(!preset && !control?.oneTime && !control?.adHoc && !control?.surprise?.enabled && !control?.expiryBased);
      setForm({
        key: control?.key ?? "",
        name: control?.name ?? "",
        description: control?.description ?? "",
        aiRule: control?.aiRule ?? "",
        frequencyDays: control?.frequencyDays ?? 30,
        oneTime: control?.oneTime ?? false,
        adHoc: control?.adHoc ?? false,
        dueSoonDays: control?.dueSoonDays ?? 3,
        requiresEvidence: control?.requiresEvidence ?? true,
        appliesTo: control?.appliesToJobRoles?.length ? control.appliesToJobRoles[0]! : "all",
        surpriseEnabled: control?.surprise?.enabled ?? false,
        surpriseInterval: control?.surprise?.intervalDays ?? 30,
        surpriseAnchor: control?.surprise?.anchorDay ?? 1,
        surprisePercent: control?.surprise?.percent ?? 10,
        surpriseCooldown: control?.surprise?.cooldownDays ?? 90,
        surpriseBaseline: control?.surprise?.requireBaseline ?? true,
        expiryBased: control?.expiryBased ?? false,
        category: control?.category ?? "compliance",
      });
    }
  }, [open, control]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        key: form.key.toUpperCase().replace(/[^A-Z0-9_]/g, "_"),
        name: form.name,
        description: form.description || undefined,
        aiRule: form.aiRule.trim(), // "" clears it
        // In random mode the draw interval IS the frequency.
        frequencyDays: form.surpriseEnabled ? Number(form.surpriseInterval) : Number(form.frequencyDays),
        oneTime: form.oneTime,
        adHoc: form.adHoc,
        expiryBased: form.expiryBased,
        category: form.category,
        dueSoonDays: Number(form.dueSoonDays),
        requiresEvidence: form.requiresEvidence,
        appliesToJobRoles: form.appliesTo === "all" ? [] : [form.appliesTo],
        surprise: {
          enabled: form.surpriseEnabled,
          intervalDays: Number(form.surpriseInterval),
          anchorDay: Number(form.surpriseAnchor),
          percent: Number(form.surprisePercent),
          cooldownDays: Number(form.surpriseCooldown),
          requireBaseline: form.surpriseBaseline,
        },
      };
      if (control) {
        await apiSend(`/api/projects/${slug}/controls/${control.id}`, "PATCH", payload);
        toast.success(`${form.name} updated`);
      } else {
        await apiSend(`/api/projects/${slug}/controls`, "POST", payload);
        toast.success(`${form.name} control created`);
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save control");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{control ? `Edit ${control.name}` : "New compliance control"}</DialogTitle>
          <DialogDescription>
            Controls define recurring checks — e.g. monthly drug tests, quarterly BGV.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <HintLabel label="Name *">
              <p>Shown wherever the control appears: the matrix column, Controls list, AI-upload picker and team member pages.</p>
            </HintLabel>
            <Input required value={form.name} placeholder="Drug & Alcohol Test"
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Key *">
              <p>A short capitals code the CSV import uses (controlKey column) to find this control. Can&rsquo;t be changed once created.</p>
            </HintLabel>
            <Input required value={form.key} placeholder="DRUG_TEST" disabled={!!control}
              onChange={(e) => setForm((f) => ({ ...f, key: e.target.value.toUpperCase() }))} />
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Frequency">
              <p><b>Monthly…Custom</b>: due that many days after the last approved check. <b>Once</b> never expires, <b>Expiry</b> uses the printed date, <b>As needed</b> is never due, <b>Random</b> tests only those drawn.</p>
            </HintLabel>
            <Select
              value={form.expiryBased ? "expiry" : form.adHoc ? "asneeded" : form.surpriseEnabled ? `surprise:${form.surpriseInterval}` : form.oneTime ? "once" : customFreq ? "custom" : String(form.frequencyDays)}
              onValueChange={(v) => {
                if (v.startsWith("surprise:")) {
                  // Random mode: the cadence chosen HERE is the draw frequency.
                  // There is no second schedule underneath it.
                  const days = Number(v.slice("surprise:".length));
                  setCustomFreq(false);
                  setForm((f) => ({
                    ...f, oneTime: false, adHoc: false, expiryBased: false, surpriseEnabled: true, surpriseInterval: days,
                    // Weekday anchors and day-of-month anchors don't share a range.
                    surpriseAnchor: f.surpriseEnabled && (days <= 14) === (f.surpriseInterval <= 14) ? f.surpriseAnchor : 1,
                  }));
                }
                else if (v === "expiry") {
                  // Expiry mode: the document carries its own end date, so the
                  // only knob is how far ahead to warn — 60 days by default.
                  setCustomFreq(false);
                  setForm((f) => ({ ...f, oneTime: false, adHoc: false, surpriseEnabled: false, expiryBased: true, dueSoonDays: f.expiryBased ? f.dueSoonDays : 60 }));
                }
                else if (v === "asneeded") { setCustomFreq(false); setForm((f) => ({ ...f, oneTime: false, adHoc: true, surpriseEnabled: false, expiryBased: false })); }
                else if (v === "once") { setCustomFreq(false); setForm((f) => ({ ...f, oneTime: true, adHoc: false, surpriseEnabled: false, expiryBased: false })); }
                else if (v === "custom") { setCustomFreq(true); setForm((f) => ({ ...f, oneTime: false, adHoc: false, surpriseEnabled: false, expiryBased: false })); }
                else { setCustomFreq(false); setForm((f) => ({ ...f, oneTime: false, adHoc: false, surpriseEnabled: false, expiryBased: false, frequencyDays: Number(v) })); }
              }}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="asneeded">As needed — no schedule</SelectItem>
                <SelectItem value="once">Once — never expires</SelectItem>
                <SelectItem value="expiry">Expiry — read from the document</SelectItem>
                {FREQUENCY_PRESETS.map((p) => (
                  <SelectItem key={p.days} value={String(p.days)}>{p.label} ({p.days}d)</SelectItem>
                ))}
                <SelectItem value="custom">Custom…</SelectItem>
                {SURPRISE_INTERVALS.map((p) => (
                  <SelectItem key={p.days} value={`surprise:${p.days}`}>Random · {p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {form.expiryBased ? (
              <p className="text-[11px] text-muted-foreground">
                Driving licences, permits, certificates with a printed &ldquo;valid until&rdquo;. The AI reads the issue
                and expiry dates off each upload; the check turns red {form.dueSoonDays} days before expiry and
                expired after it. No renewal schedule — the document decides.
              </p>
            ) : form.adHoc ? (
              <p className="text-[11px] text-muted-foreground">
                Recorded only when the event happens — a collision, a reasonable-suspicion call. Nothing is ever
                due and nobody shows as missing; upload whenever it occurs.
              </p>
            ) : form.surpriseEnabled ? (
              <p className="text-[11px] text-muted-foreground">
                Random mode — this is the draw frequency. Nobody has a personal schedule; each round picks a
                random slice of the team. Choose the day, the share and the refresh below.
              </p>
            ) : form.oneTime ? (
              <p className="text-[11px] text-muted-foreground">
                Done once and it stays valid — no renewal, no due date. A failed check still shows as overdue.
              </p>
            ) : customFreq ? (
              <Input type="number" min={1} max={3650} value={form.frequencyDays}
                onChange={(e) => setForm((f) => ({ ...f, frequencyDays: Number(e.target.value) }))}
                placeholder="Days between checks" />
            ) : null}
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Warn before due (days)">
              <p>Days before the due date a cell turns amber — for expiry checks, red before the printed expiry. Not used by Once, As needed or Random.</p>
            </HintLabel>
            <Input type="number" min={0} max={365} value={form.dueSoonDays} disabled={form.oneTime || form.adHoc || form.surpriseEnabled}
              onChange={(e) => setForm((f) => ({ ...f, dueSoonDays: Number(e.target.value) }))} />
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Counts towards">
              <p><b>Compliance</b> keeps it here and in compliance figures. <b>Training</b> moves it to the Training page and the training-readiness panel.</p>
            </HintLabel>
            <Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v as "compliance" | "training" }))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="compliance">Compliance readiness</SelectItem>
                <SelectItem value="training">Training readiness</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              Training checks (induction, vehicle training, assessment) feed the training-readiness panel on the
              dashboard instead of the compliance figures.
            </p>
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Applies to">
              <p><b>Everyone</b>, or one job role. People outside it show &ldquo;—&rdquo; and aren&rsquo;t counted or drawn.</p>
            </HintLabel>
            <Select value={form.appliesTo} onValueChange={(v) => setForm((f) => ({ ...f, appliesTo: v }))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Everyone</SelectItem>
                {jobRoles.map((r) => <SelectItem key={r} value={r}>{r} only</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
            <HintLabel label="Evidence document required" htmlFor="req-evidence" className="text-xs">
              <p>Shows &ldquo;evidence required&rdquo; as guidance only — a check can still be saved without a file.</p>
            </HintLabel>
            <Switch id="req-evidence" checked={form.requiresEvidence}
              onCheckedChange={(v) => setForm((f) => ({ ...f, requiresEvidence: v }))} />
          </div>
          {/* Random mode settings — shown only when Frequency = Random. */}
          {form.surpriseEnabled ? (
            <div className="space-y-2 rounded-lg border p-3 sm:col-span-2">
              <div className="text-xs font-semibold">
                {SURPRISE_INTERVALS.find((p) => p.days === form.surpriseInterval)?.label ?? "Monthly"} random rounds
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <HintLabel label={form.surpriseInterval <= 14 ? "On which day" : "On which date"} className="text-[11px]">
                    <p>Weekly/fortnightly rounds run on a weekday, monthly/quarterly on a day of the month (1–28). The draw is the first such day at least {Math.max(1, form.surpriseInterval - 6)} days after the last round.</p>
                  </HintLabel>
                  {form.surpriseInterval <= 14 ? (
                    <Select value={String(form.surpriseAnchor)}
                      onValueChange={(v) => setForm((f) => ({ ...f, surpriseAnchor: Number(v) }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {WEEKDAYS.map((d, i) => <SelectItem key={d} value={String(i)}>{d}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input type="number" min={1} max={28} value={form.surpriseAnchor}
                      onChange={(e) => setForm((f) => ({ ...f, surpriseAnchor: Math.min(28, Math.max(1, Number(e.target.value) || 1)) }))} />
                  )}
                </div>
                <div className="space-y-1.5">
                  <HintLabel label="% of rotation per round" className="text-[11px]">
                    <p>Share of the <b>rotation</b> (active people covered{form.surpriseBaseline ? " with a first-time test" : ""}) drawn each round, rounded up — e.g. {form.surprisePercent}% of 25 = {Math.max(1, Math.ceil((25 * form.surprisePercent) / 100))}.</p>
                  </HintLabel>
                  <Input type="number" min={1} max={100} value={form.surprisePercent}
                    onChange={(e) => setForm((f) => ({ ...f, surprisePercent: Number(e.target.value) }))} />
                </div>
                <div className="space-y-1.5">
                  <HintLabel label="Eligible again after (days)" className="text-[11px]">
                    <p>Hard cooldown: anyone drawn in the last {form.surpriseCooldown} days is excluded, never bent to fill the quota. Default 90 days.</p>
                  </HintLabel>
                  <Input type="number" min={1} max={730} value={form.surpriseCooldown}
                    onChange={(e) => setForm((f) => ({ ...f, surpriseCooldown: Number(e.target.value) }))} />
                  <p className="text-[10px] text-muted-foreground">
                    The refresh: once this many days have passed, someone already drawn can be picked again.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                <div>
                  <HintLabel label="First-time test required" htmlFor="surprise-baseline" className="text-xs">
                    <p><b>On</b>: people with no approved test count as missing and aren&rsquo;t drawn until one is approved. <b>Off</b>: everyone covered is in the rotation from day one.</p>
                  </HintLabel>
                  <p className="text-[11px] text-muted-foreground">
                    Anyone with no test on file shows &ldquo;first-time test needed&rdquo; and only joins the
                    rotation once it&apos;s uploaded.
                  </p>
                </div>
                <Switch id="surprise-baseline" checked={form.surpriseBaseline}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, surpriseBaseline: v }))} />
              </div>
              <p className="text-[11px] text-muted-foreground">
                Runs {surpriseCadence({
                  intervalDays: form.surpriseInterval, anchorDay: form.surpriseAnchor,
                  percent: form.surprisePercent, cooldownDays: form.surpriseCooldown,
                })} and picks {form.surprisePercent}% of the rotation at random. Anyone drawn in the last{" "}
                {form.surpriseCooldown} days is excluded outright — the draw never lands on them again inside
                that window, even if it has to pick fewer people. Drawn people show &ldquo;random test
                pending&rdquo; until a result is filed. You can also draw a round by hand from the Random tests tab.
              </p>
            </div>
          ) : null}

          <div className="space-y-1.5 sm:col-span-2">
            <HintLabel label="Description">
              <p>Optional. Shown after the schedule on the Controls list.</p>
            </HintLabel>
            <Textarea rows={2} value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
          </div>
          <div className="space-y-1.5 rounded-lg border p-3 sm:col-span-2">
            <div className="flex items-center gap-1">
              <Label className="flex items-center gap-1.5 text-xs font-semibold">
                <Sparkles className="size-3.5 text-violet-500" /> AI check on upload
                <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <InfoHint title="AI check on upload">
                <p>Every uploaded document is judged against this sentence; if not met it is filed as a <b>fail</b> and held for senior review. Hand-recorded checks aren&rsquo;t judged.</p>
              </InfoHint>
            </div>
            <Textarea rows={2} value={form.aiRule} maxLength={500}
              placeholder="e.g. The compliance score / points balance must be over 8.5"
              onChange={(e) => setForm((f) => ({ ...f, aiRule: e.target.value }))} />
            <p className="text-[11px] text-muted-foreground">
              Write the rule in plain words. Every document uploaded against this control is read by the AI and
              judged against it. If the rule isn&apos;t met the upload is still filed — but marked <b>red</b> with the
              AI&apos;s comment, and sent for senior review. If the document doesn&apos;t contain enough to tell, it&apos;s flagged
              for review without failing.
            </p>
          </div>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving} className="press-scale">
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {control ? "Save changes" : "Create control"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
