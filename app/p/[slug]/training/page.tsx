"use client";

import { use, useMemo, useState } from "react";
import { toast } from "sonner";
import { GraduationCap, Loader2, Wand2, CheckCircle2, AlertTriangle, Pencil, Download } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/format";
import { downloadCsv } from "@/lib/csv";
import { useFocusRow, FOCUS_RING } from "@/hooks/use-focus-row";
import { RecordCheckDialog, type RecordTarget } from "../compliance/record-dialog";

interface Matrix {
  employees: {
    id: string; name: string; jobRole: string; cohort?: string;
    googleOnboardingDate?: string; firstTravelDate?: string; trainingStartDate?: string; trainingCompletionDate?: string;
    trainingResult?: "completed" | "failed" | null; trainingComment?: string;
  }[];
  controls: { id: string; name: string; description?: string; category?: string; oneTime?: boolean; expiryBased?: boolean; appliesToJobRoles: string[] }[];
  cells: Record<string, { status: string; lastCompletedAt?: string; hasPendingReview?: boolean }>;
}
type Person = Matrix["employees"][number];

type DateField = "googleOnboardingDate" | "firstTravelDate" | "trainingStartDate" | "trainingCompletionDate";
const DATE_FIELDS: { key: DateField; label: string; what: string }[] = [
  { key: "googleOnboardingDate", label: "Google onboarding", what: "The day this person was onboarded with Google." },
  { key: "firstTravelDate", label: "First travel date", what: "The day this person first travelled for the programme." },
  { key: "trainingStartDate", label: "Training start", what: "The day this person's training began." },
];

/** Free-text note per person; saves on blur like the dates. */
function CommentCell({ value, canEdit, onSave }: { value?: string; canEdit: boolean; onSave: (v: string | null) => Promise<boolean> }) {
  if (!canEdit) return <span className="text-muted-foreground">{value || "—"}</span>;
  return (
    <input type="text" key={value ?? ""} defaultValue={value ?? ""} maxLength={500} placeholder="Add comment"
      autoComplete="off" data-1p-ignore data-lpignore="true"
      className="h-7 w-44 rounded border border-transparent bg-transparent px-1 text-[11px] hover:border-border focus:border-primary focus:outline-none"
      onKeyDown={(ev) => { if (ev.key === "Enter") ev.currentTarget.blur(); }}
      onBlur={async (ev) => {
        const el = ev.currentTarget;
        const v = el.value.trim();
        if (v === (value ?? "")) return;
        if (!(await onSave(v || null))) el.value = value ?? "";
      }} />
  );
}

/** Saves on blur, not on change — typing a year digit-by-digit fires change
 *  with interim values like 0002-09-30. */
function DateCell({ value, canEdit, onSave }: { value?: string; canEdit: boolean; onSave: (v: string | null) => Promise<boolean> }) {
  if (!canEdit) return <>{value ? fmtDate(value) : "—"}</>;
  return (
    <input type="date" key={value ?? ""} defaultValue={value ?? ""}
      className="h-7 w-[8.5rem] rounded border border-transparent bg-transparent px-1 text-[11px] tabular-nums hover:border-border focus:border-primary focus:outline-none"
      onKeyDown={(ev) => { if (ev.key === "Enter") ev.currentTarget.blur(); }}
      onBlur={async (ev) => {
        const el = ev.currentTarget;
        if (el.value === (value ?? "")) return;
        if (!(await onSave(el.value || null))) el.value = value ?? "";
      }} />
  );
}

/** A column label with its ⓘ beside it. */
function Hinted({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <InfoHint title={label}>{children}</InfoHint>
    </span>
  );
}

const DEFAULT_STAGES = [
  { key: "INDUCTION", name: "Induction LMS", description: "Learning-management-system induction completed." },
  { key: "VEHICLE_TRAINING", name: "OJT Training", description: "On-the-job training signed off by a trainer." },
  { key: "ASSESSMENT", name: "Final Certification", description: "Final certification passed. A failed or retest-pending result is not production-ready." },
];

/** Training readiness (KPI-012): which people, by cohort, have passed every
 *  training stage and can enter production. Stages are compliance controls
 *  tagged "training", so evidence, review and history all work the same way. */
export default function TrainingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data, error, loading, refresh } = useApi<Matrix>(`/api/projects/${slug}/compliance?scope=training`);
  const { data: summary } = useApi<{ role: string; permissions?: string[] }>(`/api/projects/${slug}/summary`);
  const canManage = summary ? (summary.permissions ? summary.permissions.includes("manage:controls") : ["ADMIN", "PROGRAM_HEAD", "HR_COMPLIANCE"].includes(summary.role)) : false;
  /** Training results are filed from this page - Compliance no longer lists
   *  the stages at all - so the same permission that records a compliance
   *  check records a training pass here. */
  const canRecord = summary ? (summary.permissions ? summary.permissions.includes("manage:compliance") : ["ADMIN", "PROGRAM_HEAD", "HR_COMPLIANCE"].includes(summary.role)) : false;
  const canEditDates = summary ? (summary.permissions ? summary.permissions.includes("manage:roster") : ["ADMIN", "PROGRAM_HEAD"].includes(summary.role)) : false;
  const focusId = useFocusRow();
  const [setting, setSetting] = useState(false);
  const [cohort, setCohort] = useState("all");
  const [recording, setRecording] = useState<RecordTarget | null>(null);

  const stages = useMemo(() => data?.controls ?? [], [data]);
  const people = useMemo(() => {
    const all = data?.employees ?? [];
    return cohort === "all" ? all : all.filter((e) => (e.cohort || "Unassigned") === cohort);
  }, [data, cohort]);
  const cohorts = useMemo(() => [...new Set((data?.employees ?? []).map((e) => e.cohort || "Unassigned"))].sort(), [data]);
  const done = (cid: string, eid: string) => ["valid", "due_soon", "not_applicable"].includes(data?.cells[`${cid}_${eid}`]?.status ?? "");
  const applies = (c: Matrix["controls"][number], e: Person) => !c.appliesToJobRoles.length || c.appliesToJobRoles.includes(e.jobRole);
  // Ready needs the training result marked Completed (plus any configured stage passed).
  // Without it, no stages meant "every stage passed" → everyone showed Ready.
  const readyOf = (e: Person) => e.trainingResult === "completed" && stages.every((s) => !applies(s, e) || done(s.id, e.id));

  const byCohort = useMemo(() => cohorts.map((c) => {
    const inC = (data?.employees ?? []).filter((e) => (e.cohort || "Unassigned") === c);
    const per = stages.map((s) => ({ id: s.id, done: inC.filter((e) => !applies(s, e) || done(s.id, e.id)).length }));
    const ready = inC.filter(readyOf).length;
    return { cohort: c, hc: inC.length, per, ready, pct: inC.length ? Math.round((ready / inC.length) * 100) : 0 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [cohorts, data, stages]);

  async function setUp() {
    if (!confirm("Create the three standard training stages — Induction LMS, OJT Training, Final Certification — as one-time training controls for Drivers? Everyone without a record will show as not production-ready until their evidence is filed.")) return;
    setSetting(true);
    try {
      for (const s of DEFAULT_STAGES) {
        await apiSend(`/api/projects/${slug}/controls`, "POST", {
          key: s.key, name: s.name, description: s.description, frequencyDays: 365, oneTime: true, adHoc: false,
          expiryBased: false, category: "training", dueSoonDays: 0, requiresEvidence: true, appliesToJobRoles: ["Driver"],
          surprise: { enabled: false, intervalDays: 30, anchorDay: 1, percent: 10, cooldownDays: 90, requireBaseline: true },
        });
      }
      toast.success("Training stages created — file evidence from Compliance or AI uploads");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create stages");
    } finally { setSetting(false); }
  }

  async function save(e: Person, patch: Record<string, string | null>, message: string) {
    try {
      await apiSend(`/api/projects/${slug}/employees/${e.id}`, "PATCH", patch);
      toast.success(`${e.name}: ${message}`);
      void refresh();
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
      return false;
    }
  }
  const saveDate = (e: Person, field: DateField, label: string, v: string | null) =>
    save(e, { [field]: v }, `${label} ${v ? `set to ${fmtDate(v)}` : "cleared"}`);

  function exportCsv() {
    downloadCsv(`${slug}-training-readiness.csv`, people.map((e) => ({
      Name: e.name, Role: e.jobRole, Cohort: e.cohort || "Unassigned",
      "Google onboarding": e.googleOnboardingDate ? fmtDate(e.googleOnboardingDate) : "",
      "First travel date": e.firstTravelDate ? fmtDate(e.firstTravelDate) : "",
      "Training start": e.trainingStartDate ? fmtDate(e.trainingStartDate) : "",
      "Training result": e.trainingResult === "completed" ? "Completed" : e.trainingResult === "failed" ? "Failed" : "",
      "Training completion date": e.trainingResult === "completed" && e.trainingCompletionDate ? fmtDate(e.trainingCompletionDate) : "",
      Comment: e.trainingComment ?? "",
      ...Object.fromEntries(stages.map((s) => [s.name, applies(s, e) ? (done(s.id, e.id) ? "Passed" : "Not done") : "N/A"])),
      "Production ready": readyOf(e) ? "Ready" : e.trainingResult === "failed" ? "Failed" : "Not ready",
    })));
    toast.success("Training CSV downloaded");
  }

  /** Shared tail of the milestone-date column hints. */
  const dateHint = "For reference only — production readiness comes from the Training result.";

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  return (
    <div className="space-y-4">
      <PageHeader title="Training" description="Production readiness by cohort. A person is production-ready only when their Training result is Completed (and any training stage set up for their role is passed). Failed or not yet marked is not ready."
        info={
          <p>Tracks each person from onboarding to a Training result. <b>Production ready</b> = result Completed{stages.length ? ` and every stage for their role passed (${stages.map((s) => s.name).join(", ")})` : ""}; nobody is ready by default.</p>
        }
        actions={people.length ? <Button variant="outline" onClick={exportCsv}><Download className="size-4" /> Export CSV</Button> : undefined} />

      {/* Optional stage sign-offs on top of the Training result. */}
      {!stages.length && canManage ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span className="flex items-start gap-2 text-sm text-muted-foreground">
            <GraduationCap className="mt-0.5 size-4 shrink-0" />
            Optional: also require stage sign-offs (with evidence) before someone counts as ready.
          </span>
          <Button size="sm" variant="outline" className="press-scale h-auto max-w-full shrink whitespace-normal py-1.5 text-left" onClick={setUp} disabled={setting}>
            {setting ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} Set up Induction LMS · OJT Training · Final Certification
          </Button>
        </Card>
      ) : null}
      {(
        <BlurFade>
          <Card className="overflow-hidden py-0">
            <div className="flex items-center gap-1 border-b bg-muted/40 px-4 py-2.5 text-sm font-bold">
              Training readiness by cohort
              <InfoHint title="Training readiness by cohort">
                <p>One row per cohort, counting active team members only; people with no cohort are under Unassigned.</p>
              </InfoHint>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-sm">
                <thead><tr className="border-b bg-muted/20 text-[11px] text-muted-foreground">
                  <th className="px-4 py-2 text-left font-semibold">
                    <Hinted label="Cohort"><p>The intake / training group on each person&apos;s roster record. Blank = Unassigned.</p></Hinted>
                  </th>
                  <th className="px-3 py-2 text-right font-semibold">
                    <Hinted label="HC"><p>Headcount: active team members in this cohort, all roles.</p></Hinted>
                  </th>
                  {stages.map((s) => (
                    <th key={s.id} className="px-3 py-2 text-right font-semibold">
                      <Hinted label={s.name}>
                        <p>{s.description ? `${s.description} ` : ""}Counts people who passed it (latest approved result still valid), plus those whose role it doesn&apos;t apply to.</p>
                      </Hinted>
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-semibold">
                    <Hinted label="Production ready">
                      <p>People whose Training result is Completed{stages.length ? " and who passed every stage for their role" : ""}, as a % of HC. Failed or not yet marked doesn&apos;t count.</p>
                    </Hinted>
                  </th>
                  <th className="px-4 py-2 text-right font-semibold">
                    <Hinted label="Status">
                      <p>From the production-ready %: GREEN ≥90%, AMBER 60–89%, RED below 60%.</p>
                    </Hinted>
                  </th>
                </tr></thead>
                <tbody>
                  {byCohort.map((c) => (
                    <tr key={c.cohort} className="border-b last:border-0 hover:bg-muted/20 cursor-pointer" onClick={() => setCohort(c.cohort)}>
                      <td className="px-4 py-2 font-medium">{c.cohort}</td><td className="px-3 py-2 text-right tabular-nums">{c.hc}</td>
                      {c.per.map((p) => <td key={p.id} className="px-3 py-2 text-right tabular-nums">{p.done}</td>)}
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{c.ready} ({c.pct}%)</td>
                      <td className="px-4 py-2 text-right"><Badge variant="outline" className={cn("text-[10px]", c.pct >= 90 ? "border-[#0ca30c]/40 text-[#0a7a0a]" : c.pct >= 60 ? "border-[#b07800]/40 text-[#8a5e00]" : "border-[#d03b3b]/40 text-[#b02b2b]")}>{c.pct >= 90 ? "GREEN" : c.pct >= 60 ? "AMBER" : "RED"}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </BlurFade>
      )}

      {/* Cohort filter and the per-person table (onboarding dates + any stage
          columns) always show — they don't depend on a stage control existing. */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">Show:</span>
        {["all", ...cohorts].map((c) => (
          <button key={c} onClick={() => setCohort(c)} className={cn("press-scale rounded-full border px-3 py-1 font-semibold", cohort === c ? "border-primary bg-primary/10" : "bg-card hover:bg-accent")}>{c === "all" ? "Everyone" : c}</button>
        ))}
        <InfoHint title="Show">
          <p>Limits the person table and Export CSV to one cohort. Everyone = all active team members.</p>
        </InfoHint>
      </div>

      {people.length === 0 ? (
        <EmptyState icon={GraduationCap} title="No team members" description="Add people in Team & Roster first." />
      ) : (
        <BlurFade delay={0.05}>
            <Card className="overflow-hidden py-0">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[880px] border-collapse text-sm">
                  <thead><tr className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                    <th className="sticky left-0 z-10 bg-muted/40 px-4 py-2 text-left font-semibold">
                      <Hinted label="Team member"><p>Active team members{cohort === "all" ? "" : ` in ${cohort}`}, with their role and cohort underneath.</p></Hinted>
                    </th>
                    {DATE_FIELDS.map((f) => (
                      <th key={f.key} className="px-3 py-2 text-left font-semibold">
                        <Hinted label={f.label}><p>{f.what} {dateHint}</p></Hinted>
                      </th>
                    ))}
                    <th className="px-3 py-2 text-left font-semibold">
                      <Hinted label="Training completion">
                        <p><b>Completed</b> (with its date) or <b>Failed</b>; blank = still in training. Only Completed makes the person production-ready.</p>
                      </Hinted>
                    </th>
                    <th className="px-3 py-2 text-left font-semibold">
                      <Hinted label="Comment"><p>A free note about this person&apos;s training, e.g. why they failed or a retest planned.</p></Hinted>
                    </th>
                    {stages.map((s) => (
                      <th key={s.id} className="px-3 py-2 text-center font-semibold">
                        <Hinted label={s.name}>
                          <p><b>Passed</b>: latest senior-approved result is a pass; <b>Failed / retest</b>: it failed or lapsed; <b>Not done</b>: nothing approved. Applies to: {s.appliesToJobRoles.length ? s.appliesToJobRoles.join(", ") : "every role"}.</p>
                        </Hinted>
                      </th>
                    ))}
                    <th className="px-4 py-2 text-right font-semibold">
                      <Hinted label="Production ready">
                        <p><b>Ready</b> = Training completion is Completed{stages.length ? " and every applicable stage Passed" : ""}. <b>Failed</b> = result Failed; anything else is Not ready.</p>
                      </Hinted>
                    </th>
                  </tr></thead>
                  <tbody>
                    {people.map((e) => {
                      const ready = readyOf(e);
                      return (
                        <tr key={e.id} id={`focus-${e.id}`}
                          className={cn("border-b last:border-0 hover:bg-muted/20", focusId === e.id && FOCUS_RING)}>
                          <td className="sticky left-0 z-10 bg-card px-4 py-1.5"><div className="text-[13px] font-medium">{e.name}</div><div className="text-[10px] text-muted-foreground">{e.jobRole}{e.cohort ? ` · ${e.cohort}` : ""}</div></td>
                          {DATE_FIELDS.map((f) => (
                            <td key={f.key} className="px-3 py-1.5 text-[11px] tabular-nums text-muted-foreground">
                              <DateCell value={e[f.key]} canEdit={canEditDates} onSave={(v) => saveDate(e, f.key, f.label, v)} />
                            </td>
                          ))}
                          <td className="px-3 py-1.5 text-[11px]">
                            {canEditDates ? (
                              <div className="flex items-center gap-1">
                                <select value={e.trainingResult ?? ""} aria-label={`Training completion for ${e.name}`}
                                  className={cn("h-7 rounded border bg-card px-1 text-[11px]",
                                    e.trainingResult === "completed" ? "border-[#0ca30c]/40 text-[#0a7a0a] dark:text-[#5fd35f]"
                                      : e.trainingResult === "failed" ? "border-[#d03b3b]/40 text-[#b02b2b] dark:text-[#f08585]" : "text-muted-foreground")}
                                  onChange={(ev) => {
                                    const v = ev.target.value;
                                    void save(e, { trainingResult: v || null }, v === "completed" ? "training Completed — now add the completion date" : v === "failed" ? "training Failed" : "training result cleared");
                                  }}>
                                  <option value="">— Not yet —</option>
                                  <option value="completed">Completed</option>
                                  <option value="failed">Failed</option>
                                </select>
                                {e.trainingResult === "completed" ? (
                                  <DateCell value={e.trainingCompletionDate} canEdit onSave={(v) => saveDate(e, "trainingCompletionDate", "Training completion date", v)} />
                                ) : null}
                              </div>
                            ) : (
                              e.trainingResult === "completed" ? <span className="text-[#0a7a0a] dark:text-[#5fd35f]">Completed{e.trainingCompletionDate ? ` · ${fmtDate(e.trainingCompletionDate)}` : ""}</span>
                                : e.trainingResult === "failed" ? <span className="text-[#b02b2b] dark:text-[#f08585]">Failed</span>
                                : <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-[11px]">
                            <CommentCell value={e.trainingComment} canEdit={canEditDates}
                              onSave={(v) => save(e, { trainingComment: v }, v ? "comment saved" : "comment cleared")} />
                          </td>
                          {stages.map((s) => {
                            const cell = data.cells[`${s.id}_${e.id}`];
                            const na = !applies(s, e);
                            const label = na ? <span className="text-muted-foreground/50">—</span>
                              : done(s.id, e.id) ? <span className="inline-flex items-center gap-1 text-[#0a7a0a] dark:text-[#5fd35f]"><CheckCircle2 className="size-3.5" /> Passed{cell?.lastCompletedAt ? ` · ${fmtDate(cell.lastCompletedAt)}` : ""}</span>
                              : cell?.hasPendingReview ? <span className="text-[#8a5e00] dark:text-[#fab219]">Awaiting review</span>
                              : cell?.status === "overdue" ? <span className="inline-flex items-center gap-1 text-[#b02b2b] dark:text-[#f08585]"><AlertTriangle className="size-3.5" /> Failed / retest</span>
                              : <span className="text-[#b02b2b] dark:text-[#f08585]">Not done</span>;
                            return (
                              <td key={s.id} className="px-3 py-1.5 text-center text-[11px]">
                                {na || !canRecord ? label : (
                                  <button type="button" title={`Record ${s.name} for ${e.name}`}
                                    className="press-scale inline-flex w-full items-center justify-center gap-1.5 rounded border border-dashed border-border/70 px-2 py-1 hover:border-primary hover:bg-accent"
                                    onClick={() => setRecording({ controlId: s.id, controlName: s.name, employeeId: e.id, employeeName: e.name, expiryBased: s.expiryBased })}>
                                    {label}
                                    <Pencil className="size-3 shrink-0 text-muted-foreground" />
                                  </button>
                                )}
                              </td>
                            );
                          })}
                          <td className="px-4 py-1.5 text-right">{ready
                            ? <Badge variant="outline" className="border-[#0ca30c]/40 text-[10px] text-[#0a7a0a]">Ready</Badge>
                            : e.trainingResult === "failed"
                              ? <Badge variant="outline" className="border-[#d03b3b]/40 text-[10px] text-[#b02b2b]">Failed</Badge>
                              : <Badge variant="outline" className="text-[10px] text-muted-foreground">Not ready</Badge>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">{stages.length ? (canRecord ? "Click any cell to record or update a stage — sign-off date, result, trainer note and evidence." : "Training results are recorded here by HR and compliance.") : null} {canEditDates ? "Click a date or comment to change it — it saves when you click away. Pick Completed or Failed under Training completion; Completed then asks for the date." : "Onboarding dates, training results and comments are set by the roster managers."}</p>
            </Card>
        </BlurFade>
      )}

      <RecordCheckDialog slug={slug} target={recording} heading="Training stage"
        onOpenChange={(o) => !o && setRecording(null)} onSaved={refresh} />
    </div>
  );
}
