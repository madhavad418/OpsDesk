"use client";

import { use, useMemo, useState } from "react";
import { toast } from "sonner";
import { Download, FileSpreadsheet, Hourglass, Loader2, Send, Share2, Target, UploadCloud, Users } from "lucide-react";
import { useApi, apiSend, apiUpload } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { SummaryStrip } from "@/components/shared/summary-strip";
import { InfoHint } from "@/components/shared/info-hint";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { ALL_COHORTS, HIRING_PREFIX } from "@/lib/constants";
import { cn } from "@/lib/utils";

interface Row { scope: string; role: string; demand: number; active: number; typedPipeline: number; rosterPipeline: number }
interface Report { id: string; title: string; note?: string; filename: string; sharedWithClient: boolean; createdAt: string; uploadedByName: string }
interface Data { scopes: string[]; rows: Row[]; reports: Report[]; can: { manage: boolean; share: boolean; export: boolean; docs: boolean } }
type Pair = [number, number];
interface Preview {
  mode: "numbers" | "candidates" | null; rowsRead: number; errors: string[]; errorCount: number;
  changes: { scope: string; role: string; demand?: Pair; pipeline?: Pair }[];
}
type Draft = Record<string, { demand?: string; pipeline?: string }>;

/** A column label with its ⓘ beside it. */
function Hinted({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <InfoHint title={label}>{children}</InfoHint>
    </span>
  );
}

/** Whole numbers 0–10000 only — same bounds the server enforces. */
const n = (v: string) => Math.min(10000, Math.max(0, Math.trunc(Number(v) || 0)));
const reportDate = (title: string) => {
  const d = title.slice(HIRING_PREFIX.length);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? fmtDate(d) : d;
};

export default function HiringPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data, error, loading, refresh } = useApi<Data>(`/api/projects/${slug}/hiring`);
  const [scope, setScope] = useState(ALL_COHORTS);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState(false);

  const [impOpen, setImpOpen] = useState(false);
  const [impFile, setImpFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [impBusy, setImpBusy] = useState(false);

  const [pubOpen, setPubOpen] = useState(false);
  const [share, setShare] = useState(false);
  const [emails, setEmails] = useState("");
  const [pubNote, setPubNote] = useState("");
  const [publishing, setPublishing] = useState(false);

  const rows = useMemo(() => (data?.rows ?? []).filter((r) => r.scope === scope), [data, scope]);
  const draft = drafts[scope] ?? {};

  /** The row as shown: saved numbers with any typed-but-unsaved edits laid over them. */
  const calc = (r: Row) => {
    const d = draft[r.role];
    const demand = d?.demand !== undefined ? n(d.demand) : r.demand;
    const typed = d?.pipeline !== undefined ? n(d.pipeline) : r.typedPipeline;
    const pipeline = typed + r.rosterPipeline;
    return { demand, pipeline, deficit: demand ? r.active - demand : null, toHire: Math.max(0, demand - r.active - pipeline) };
  };
  const changesFor = (sc: string) => {
    const dr = drafts[sc] ?? {};
    const demand: Record<string, number> = {}, pipeline: Record<string, number> = {};
    for (const r of (data?.rows ?? []).filter((x) => x.scope === sc)) {
      const d = dr[r.role];
      if (d?.demand !== undefined && n(d.demand) !== r.demand) demand[r.role] = n(d.demand);
      if (d?.pipeline !== undefined && n(d.pipeline) !== r.typedPipeline) pipeline[r.role] = n(d.pipeline);
    }
    return { demand, pipeline, count: Object.keys(demand).length + Object.keys(pipeline).length };
  };
  const dirty = (sc: string) => changesFor(sc).count > 0;
  const anyDirty = (data?.scopes ?? []).some(dirty);

  const totals = rows.reduce((t, r) => {
    const c = calc(r);
    return { demand: t.demand + c.demand, active: t.active + r.active, pipeline: t.pipeline + c.pipeline, toHire: t.toHire + c.toHire };
  }, { demand: 0, active: 0, pipeline: 0, toHire: 0 });

  function edit(role: string, kind: "demand" | "pipeline", value: string) {
    setDrafts((p) => ({ ...p, [scope]: { ...p[scope], [role]: { ...p[scope]?.[role], [kind]: value } } }));
  }
  function discard() {
    setDrafts((p) => { const next = { ...p }; delete next[scope]; return next; });
  }

  async function save() {
    const { demand, pipeline } = changesFor(scope);
    setSaving(true);
    try {
      await apiSend(`/api/projects/${slug}/hiring`, "PATCH", { scope, demand, pipeline });
      toast.success(`Saved — ${scope}`);
      discard();
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setSaving(false);
    }
  }

  async function chooseSheet(input: HTMLInputElement) {
    const f = input.files?.[0] ?? null;
    setImpFile(f);
    setPreview(null);
    if (!f) return;
    setImpBusy(true);
    try {
      const form = new FormData();
      form.set("file", f);
      setPreview(await apiUpload(`/api/projects/${slug}/hiring/import?dryRun=1`, form) as unknown as Preview);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't read that sheet");
      input.value = "";
      setImpFile(null);
    } finally {
      setImpBusy(false);
    }
  }
  async function applyImport() {
    if (!impFile) return;
    setImpBusy(true);
    try {
      const form = new FormData();
      form.set("file", impFile);
      const res = await apiUpload(`/api/projects/${slug}/hiring/import`, form) as { applied?: number };
      toast.success(`Imported ${res.applied ?? 0} change${res.applied === 1 ? "" : "s"}`);
      setImpOpen(false); setImpFile(null); setPreview(null);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setImpBusy(false);
    }
  }

  async function publish() {
    const emailTo = emails.split(/[,;\s]+/).filter(Boolean);
    setPublishing(true);
    try {
      const res = await apiSend(`/api/projects/${slug}/hiring/publish`, "POST", {
        shareWithClient: share, emailTo, note: pubNote.trim() || undefined,
      }) as { emailed?: boolean; emailError?: string };
      toast.success(`Report published${share ? " and shared with the client" : ""}${res.emailed ? ` · emailed to ${emailTo.length}` : ""}`);
      if (emailTo.length && !res.emailed) toast.error(`The email didn't go out: ${res.emailError ?? "unknown error"}`);
      setPubOpen(false); setShare(false); setEmails(""); setPubNote("");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't publish");
    } finally {
      setPublishing(false);
    }
  }

  if (loading && !data) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;
  const { can } = data;

  const numInput = (r: Row, kind: "demand" | "pipeline") => {
    const saved = kind === "demand" ? r.demand : r.typedPipeline;
    return (
      <input type="number" min={0} max={10000} aria-label={`${kind === "demand" ? "Demand" : "Pipeline"} for ${r.role}`}
        value={draft[r.role]?.[kind] ?? (saved ? String(saved) : "")}
        onChange={(e) => edit(r.role, kind, e.target.value)}
        className="w-16 rounded border bg-card px-1.5 py-0.5 text-right text-xs tabular-nums outline-none focus:ring-2 focus:ring-primary/40" />
    );
  };
  const dash = <span className="text-muted-foreground/40">—</span>;

  return (
    <div>
      <PageHeader
        title="Hiring"
        description="Demand, pipeline and what is still to hire — by role and cohort. Type the numbers, import a sheet, or publish a dated report."
        info={
          <p>Per role and cohort, compares Demand with Active and Pipeline. Active and roster Pipeline are counted live from Team &amp; Roster; Demand and the rest are typed or imported.</p>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {can.manage ? (
              <Button variant="outline" className="press-scale" onClick={() => setImpOpen(true)}>
                <UploadCloud className="size-4" /> Import sheet
              </Button>
            ) : null}
            {can.export ? (
              <Button asChild variant="outline" className="press-scale">
                <a href={`/api/projects/${slug}/hiring/export`}><Download className="size-4" /> Download Excel</a>
              </Button>
            ) : null}
            {can.manage ? (
              <Button className="press-scale" onClick={() => setPubOpen(true)}>
                <Send className="size-4" /> Publish report
              </Button>
            ) : null}
          </div>
        }
      />

      <SummaryStrip
        stats={[
          { label: "demand", value: totals.demand, icon: Target,
            info: <p>Every role&apos;s Demand added up for {scope}, including unsaved edits.{scope === ALL_COHORTS ? " The project-wide plan, separate from each cohort's own demand." : ""}</p> },
          { label: "active", value: totals.active, icon: Users, tone: "success",
            info: <p>Counted live from Team &amp; Roster: people with status Active{scope === ALL_COHORTS ? ", any cohort" : ` in ${scope}`}, all roles.</p> },
          { label: "in pipeline", value: totals.pipeline, icon: Hourglass,
            info: <p>Typed Pipeline numbers (with unsaved edits) plus roster people with status Pipeline{scope === ALL_COHORTS ? "" : ` in ${scope}`}, all roles.</p> },
          { label: "still to hire", value: totals.toHire, icon: Users, tone: totals.toHire ? "danger" : "success",
            hint: "demand − active − pipeline, per role",
            info: <p>Per role Demand − Active − Pipeline, never below 0, then added up. A surplus in one role never cancels another&apos;s gap.</p> },
        ]}
      />

      <Tabs value={scope} onValueChange={setScope} className="mb-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <TabsList className="flex-wrap">
            {data.scopes.map((s) => (
              <TabsTrigger key={s} value={s}>
                {s}{dirty(s) ? <span className="ml-1 text-amber-500" title="Unsaved changes">•</span> : null}
              </TabsTrigger>
            ))}
          </TabsList>
          <InfoHint title="Cohort tabs">
            <p><b>{ALL_COHORTS}</b> is the project-wide plan with its own numbers, not the sum of the tabs. Each cohort tab counts only its people; an amber dot means unsaved changes.</p>
          </InfoHint>
        </div>
      </Tabs>

      <Card className="overflow-hidden py-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
          <span className="flex items-center gap-1 text-sm font-bold">
            {scope} — by role
            <InfoHint title={`${scope} — by role`}>
              <p>One row per job role for {scope === ALL_COHORTS ? "the whole project" : `${scope} only`}: the client&apos;s standard list plus any role already in use. Edits stay unsaved until Save changes.</p>
            </InfoHint>
          </span>
          {can.manage && dirty(scope) ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-amber-600 dark:text-amber-400">{changesFor(scope).count} unsaved</span>
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={discard}>Discard</Button>
              <Button size="sm" className="h-7 press-scale text-xs" disabled={saving} onClick={save}>
                {saving ? <Loader2 className="size-3.5 animate-spin" /> : null} Save changes
              </Button>
            </div>
          ) : null}
        </div>
        <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b text-[11px] text-muted-foreground">
              <th className="px-4 py-1.5 text-left font-semibold">
                <Hinted label="Role">
                  <p>The job role; roster people with it count in Active or Pipeline by their status.</p>
                </Hinted>
              </th>
              <th className="px-3 py-1.5 text-right font-semibold">
                <Hinted label="Demand">
                  <p>People this role needs in {scope}, typed or imported by a roster manager; 0 or blank means none.{scope === ALL_COHORTS ? " Separate from each cohort's own demand." : ""}</p>
                </Hinted>
              </th>
              <th className="px-3 py-1.5 text-right font-semibold">
                <Hinted label="Active">
                  <p>Counted live from Team &amp; Roster: people with this role and status Active{scope === ALL_COHORTS ? "" : ` in ${scope}`}. Not typed here.</p>
                </Hinted>
              </th>
              <th className="px-3 py-1.5 text-right font-semibold">
                <Hinted label="Pipeline">
                  <p>Candidates typed here plus roster people with this role and status Pipeline{scope === ALL_COHORTS ? "" : ` in ${scope}`} (shown as &ldquo;+N on roster&rdquo;).</p>
                </Hinted>
              </th>
              <th className="px-3 py-1.5 text-right font-semibold">
                <Hinted label="Deficit">
                  <p>Active − Demand, ignoring Pipeline: negative (red) is short, zero or more (green) is covered. — means no demand set.</p>
                </Hinted>
              </th>
              <th className="px-4 py-1.5 text-right font-semibold">
                <Hinted label="Still to hire">
                  <p>Demand − Active − Pipeline, never below 0: how many more people you still need to find.</p>
                </Hinted>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const c = calc(r);
              const empty = !c.demand && !r.active && !c.pipeline;
              return (
                <tr key={r.role} className={cn("border-b last:border-0 hover:bg-muted/20", empty && !can.manage && "opacity-50")}>
                  <td className="px-4 py-2 font-medium">{r.role}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {can.manage ? numInput(r, "demand") : (c.demand || dash)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {r.active ? <span className="font-semibold text-emerald-600 dark:text-emerald-400">{r.active}</span> : dash}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {can.manage ? (
                      <span className="inline-flex items-center gap-1.5">
                        {r.rosterPipeline ? <span className="text-[10px] text-muted-foreground" title="Roster people marked Pipeline, counted on top">+{r.rosterPipeline} on roster</span> : null}
                        {numInput(r, "pipeline")}
                      </span>
                    ) : (c.pipeline ? <span className="font-semibold text-sky-600 dark:text-sky-400">{c.pipeline}</span> : dash)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {c.deficit === null ? dash : (
                      <span className={cn("font-semibold", c.deficit < 0 ? "text-[#d03b3b]" : "text-emerald-600 dark:text-emerald-400")}>
                        {c.deficit > 0 ? `+${c.deficit}` : c.deficit}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {c.toHire ? <span className="font-bold text-[#d03b3b]">{c.toHire}</span> : dash}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t bg-muted/20 text-xs font-bold tabular-nums">
              <td className="px-4 py-2">
                <Hinted label="All roles">
                  <p>Column totals for {scope}, with unsaved edits. Deficit is total Active − total Demand, so it can differ from adding up the rows.</p>
                </Hinted>
              </td>
              <td className="px-3 py-2 text-right">{totals.demand || "—"}</td>
              <td className="px-3 py-2 text-right text-emerald-600 dark:text-emerald-400">{totals.active || "—"}</td>
              <td className="px-3 py-2 text-right text-sky-600 dark:text-sky-400">{totals.pipeline || "—"}</td>
              <td className="px-3 py-2 text-right">
                {totals.demand ? (
                  <span className={totals.active - totals.demand < 0 ? "text-[#d03b3b]" : "text-emerald-600 dark:text-emerald-400"}>
                    {totals.active - totals.demand > 0 ? `+${totals.active - totals.demand}` : totals.active - totals.demand}
                  </span>
                ) : "—"}
              </td>
              <td className="px-4 py-2 text-right text-[#d03b3b]">{totals.toHire || "—"}</td>
            </tr>
          </tfoot>
        </table>
        </div>
        <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
          Deficit = active minus demand (negative means short). Pipeline = candidates typed here plus roster people marked Pipeline.
          {scope === ALL_COHORTS ? " This is the project-wide plan; each cohort keeps its own numbers." : ""}
        </p>
      </Card>

      {can.docs ? (
        <Card className="mt-4 gap-0 py-0">
          <div className="flex items-center gap-1 border-b bg-muted/40 px-4 py-2.5 text-sm font-bold">
            Published reports
            <InfoHint title="Published reports">
              <p>Dated Excel snapshots of all cohorts and roles, newest 50 first, never deleted. &ldquo;Shared with client&rdquo; = visible to client logins in Document Share.</p>
            </InfoHint>
          </div>
          {data.reports.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">
              Nothing published yet. Publish report saves a dated Excel of these numbers under Saved Docs, Emails, MOM.
            </p>
          ) : (
            <ul className="divide-y">
              {data.reports.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <FileSpreadsheet className="size-5 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">Hiring report · {reportDate(r.title)}</span>
                      {r.sharedWithClient ? (
                        <Badge variant="outline" className="gap-1 text-xs"><Share2 className="size-3" /> Shared with client</Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      published by {r.uploadedByName} · {fmtDateTime(r.createdAt)}
                    </div>
                    {r.note ? <div className="mt-0.5 text-xs text-muted-foreground">{r.note}</div> : null}
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <a href={`/api/projects/${slug}/documents/${r.id}`}><Download className="size-3.5" /> Download</a>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      <Dialog open={impOpen} onOpenChange={(o) => { setImpOpen(o); if (!o) { setImpFile(null); setPreview(null); } }}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1.5">
              Import a hiring sheet
              <InfoHint title="Import a hiring sheet">
                <p>With Demand/Pipeline columns each row sets that role&apos;s numbers (blank Cohort = {ALL_COHORTS}); without them each row is one candidate counted as Pipeline. Nothing saves until Apply.</p>
              </InfoHint>
            </DialogTitle>
            <DialogDescription>
              .xlsx, .xls or .csv with a Role column, plus Demand and/or Pipeline (Cohort is optional — blank means project-wide).
              Or one row per candidate with a Role column and they are counted as pipeline. You see exactly what changes before anything is saved.
              {can.export ? <> Easiest start: <a className="font-semibold text-primary hover:underline" href={`/api/projects/${slug}/hiring/export`}>download the current numbers</a>, edit, upload.</> : null}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => chooseSheet(e.target)} />
            {impBusy && !preview ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Reading the sheet…</p> : null}
            {preview ? (
              <div className="space-y-2">
                <p className="text-sm">
                  <b>{preview.changes.length}</b> change{preview.changes.length === 1 ? "" : "s"} from {preview.rowsRead} row{preview.rowsRead === 1 ? "" : "s"}
                  {preview.mode === "candidates" ? " — one row per candidate, counted as pipeline" : preview.mode === "numbers" ? " — Demand / Pipeline taken as typed" : ""}
                  {preview.errorCount ? <span className="text-amber-600 dark:text-amber-400"> · {preview.errorCount} row{preview.errorCount === 1 ? "" : "s"} skipped</span> : null}
                </p>
                {preview.errors.length ? (
                  <ul className="max-h-24 space-y-0.5 overflow-auto rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                    {preview.errors.slice(0, 6).map((e) => <li key={e}>{e}</li>)}
                    {preview.errorCount > 6 ? <li>…and {preview.errorCount - 6} more</li> : null}
                  </ul>
                ) : null}
                {preview.changes.length ? (
                  <div className="max-h-64 overflow-auto rounded-md border">
                    <table className="w-full border-collapse text-xs">
                      <thead className="sticky top-0 bg-muted">
                        <tr className="text-left text-muted-foreground">
                          <th className="px-3 py-1.5 font-semibold">Cohort</th>
                          <th className="px-3 py-1.5 font-semibold">Role</th>
                          <th className="px-3 py-1.5 text-right font-semibold">Demand</th>
                          <th className="px-3 py-1.5 text-right font-semibold">Pipeline</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.changes.map((c) => (
                          <tr key={`${c.scope}|${c.role}`} className="border-t">
                            <td className="px-3 py-1.5">{c.scope}</td>
                            <td className="px-3 py-1.5">{c.role}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{c.demand ? `${c.demand[0]} → ${c.demand[1]}` : dash}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{c.pipeline ? `${c.pipeline[0]} → ${c.pipeline[1]}` : dash}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="text-sm text-muted-foreground">Nothing to change — the sheet matches what is already saved.</p>}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setImpOpen(false)}>Cancel</Button>
            <Button type="button" className="press-scale" disabled={impBusy || !preview || !preview.changes.length} onClick={applyImport}>
              {impBusy && preview ? <Loader2 className="size-4 animate-spin" /> : null}
              Apply {preview?.changes.length ? `${preview.changes.length} change${preview.changes.length === 1 ? "" : "s"}` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={pubOpen} onOpenChange={setPubOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Publish hiring report</DialogTitle>
            <DialogDescription>
              Saves today&apos;s numbers as a dated Excel report (all cohorts and roles) under Saved Docs, Emails, MOM. Published reports are never deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {anyDirty ? <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">You have unsaved changes — save them first, or they won&apos;t be in the report.</p> : null}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Note (optional)</Label>
                <InfoHint title="Note (optional)">
                  <p>A short comment printed on the report&apos;s Summary sheet and in the email.</p>
                </InfoHint>
              </div>
              <Input placeholder="e.g. Week 38 — Cohort 3 offers out" value={pubNote} onChange={(e) => setPubNote(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Email it to (optional)</Label>
                <InfoHint title="Email it to (optional)">
                  <p>Addresses separated by commas or spaces; each gets totals by cohort with the Excel attached. If sending fails, the report is still saved.</p>
                </InfoHint>
              </div>
              <Input placeholder="name@company.com, other@company.com" value={emails} onChange={(e) => setEmails(e.target.value)} />
            </div>
            {can.share ? (
              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <span className="flex items-center gap-1">
                  <Label htmlFor="pub-share" className="text-sm">Show it to the client in Document Share</Label>
                  <InfoHint title="Show it to the client in Document Share">
                    <p>When on, client logins can open this report in Document Share; off keeps it internal.</p>
                  </InfoHint>
                </span>
                <Switch id="pub-share" checked={share} onCheckedChange={setShare} />
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPubOpen(false)}>Cancel</Button>
            <Button type="button" className="press-scale" disabled={publishing} onClick={publish}>
              {publishing ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
