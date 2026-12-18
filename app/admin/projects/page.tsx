"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { FolderPlus, Pencil, Archive, ArchiveRestore, Loader2, ArrowRight, Plus, X } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { parseShiftRange } from "@/lib/shift";

interface ProjectRow {
  id: string; name: string; slug: string; client: string; country: string;
  city?: string; status: string; description?: string; headcount: number;
  memberCount: number; shiftTemplates: string[]; carCount?: number;
}

/** One shift-template row in the editor. `original` is the string this row
 *  represented when the dialog opened (null for a freshly-added row) — used
 *  to detect in-place renames regardless of rows added/removed elsewhere. */
interface ShiftRow { key: number; start: string; end: string; original: string | null }

function hourToClock(h: number): string {
  const wrapped = ((h % 24) + 24) % 24;
  const hh = Math.floor(wrapped);
  const mm = Math.round((wrapped - hh) * 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
function shiftToRow(s: string, key: number): ShiftRow {
  const range = parseShiftRange(s);
  return range
    ? { key, start: hourToClock(range.startHour), end: hourToClock(range.endHour), original: s }
    : { key, start: "09:00", end: "17:00", original: s };
}
function rowToShift(r: ShiftRow): string {
  return `${r.start}-${r.end}`;
}

const EMPTY_FORM = {
  name: "", slug: "", client: "", country: "", city: "", description: "", carCount: "",
};

export default function AdminProjectsPage() {
  const { data, error, loading, refresh } = useApi<{ projects: ProjectRow[] }>("/api/admin/projects");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [nextKey, setNextKey] = useState(0);
  const [saving, setSaving] = useState(false);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setShifts([]);
    setNextKey(0);
    setOpen(true);
  }

  function openEdit(p: ProjectRow) {
    setEditing(p);
    setForm({
      name: p.name, slug: p.slug, client: p.client, country: p.country,
      city: p.city ?? "", description: p.description ?? "",
      carCount: p.carCount ? String(p.carCount) : "",
    });
    setShifts(p.shiftTemplates.map((s, i) => shiftToRow(s, i)));
    setNextKey(p.shiftTemplates.length);
    setOpen(true);
  }

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  function addShift() {
    setShifts((rows) => [...rows, { key: nextKey, start: "09:00", end: "17:00", original: null }]);
    setNextKey((k) => k + 1);
  }
  function removeShift(key: number) {
    setShifts((rows) => rows.filter((r) => r.key !== key));
  }
  function updateShift(key: number, field: "start" | "end", value: string) {
    setShifts((rows) => rows.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name,
        slug: form.slug,
        client: form.client,
        country: form.country,
        city: form.city || undefined,
        description: form.description || undefined,
        shiftTemplates: shifts.map(rowToShift),
      };
      if (form.carCount) payload.carCount = Number(form.carCount);

      if (editing) {
        const renames = shifts
          .filter((r) => r.original && r.original !== rowToShift(r))
          .map((r) => ({ from: r.original!, to: rowToShift(r) }));
        if (renames.length) payload.shiftRenames = renames;
        const res = await apiSend(`/api/admin/projects/${editing.id}`, "PATCH", payload);
        const moved = res.rosterUpdated as number | undefined;
        toast.success(`${form.name} updated` + (moved ? ` — ${moved} roster row(s) moved to the renamed shift` : ""));
      } else {
        await apiSend("/api/admin/projects", "POST", payload);
        toast.success(`Project ${form.name} created`);
      }
      setOpen(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save project");
    } finally {
      setSaving(false);
    }
  }

  async function toggleArchive(p: ProjectRow) {
    const next = p.status === "active" ? "archived" : "active";
    if (!confirm(`${next === "archived" ? "Archive" : "Restore"} ${p.name}?`)) return;
    try {
      await apiSend(`/api/admin/projects/${p.id}`, "PATCH", { status: next });
      toast.success(`${p.name} ${next}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  return (
    <div>
      <PageHeader
        title="Projects"
        description="Each project has its own roster, compliance controls, members and audit trail."
        info={<p>Every project, oldest first, archived included. Archiving hides a project and stops its reminders and alerts — nothing is deleted, and it can be restored.</p>}
        actions={
          <Button className="press-scale" onClick={openCreate}>
            <FolderPlus className="size-4" /> New project
          </Button>
        }
      />

      {data.projects.length === 0 ? (
        <EmptyState title="No projects yet" description="Create the first project — e.g. Waymo Spain."
          action={<Button onClick={openCreate}>Create project</Button>} />
      ) : (
        <div className="space-y-2">
          {data.projects.map((p, i) => (
            <BlurFade key={p.id} delay={i * 0.05}>
              <Card className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold">{p.name}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">/{p.slug}</Badge>
                      <Badge variant={p.status === "active" ? "default" : "secondary"}>{p.status}</Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                      <span>
                        {p.client || "No client"} · {[p.city, p.country].filter(Boolean).join(", ") || "no location"}
                        {" · "}{p.headcount} team · {p.memberCount} members
                      </span>
                      <InfoHint title="team · members">
                        <p>Team = Active and Pipeline roster members. Members = login accounts with any role on this project; Admins need not be members.</p>
                      </InfoHint>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/p/${p.slug}/analytics`}>Open <ArrowRight className="size-3.5" /></Link>
                    </Button>
                    <Button variant="ghost" size="icon" className="size-8" aria-label={`Edit ${p.name}`}
                      onClick={() => openEdit(p)}>
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label={`Archive ${p.name}`}
                      className={p.status === "active" ? "size-8 text-destructive" : "size-8 text-emerald-600"}
                      onClick={() => toggleArchive(p)}>
                      {p.status === "active" ? <Archive className="size-3.5" /> : <ArchiveRestore className="size-3.5" />}
                    </Button>
                  </div>
                </div>
              </Card>
            </BlurFade>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : "New project"}</DialogTitle>
            <DialogDescription>
              A project is an isolated workspace with its own roster, compliance and audit trail.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Name *</Label>
                <InfoHint title="Name">
                  <p>The display name in the project list, page headers and reports (2–80 characters). On a new project it also fills in the URL slug.</p>
                </InfoHint>
              </div>
              <Input required value={form.name} placeholder="Waymo Spain"
                onChange={(e) => {
                  const name = e.target.value;
                  setForm((f) => ({
                    ...f, name,
                    slug: editing ? f.slug : name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
                  }));
                }} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>URL slug *</Label>
                <InfoHint title="URL slug">
                  <p>The unique web-address name, e.g. /p/waymo-spain — lowercase, numbers and dashes. Changing it breaks old bookmarks.</p>
                </InfoHint>
              </div>
              <Input required pattern="[a-z0-9-]+" value={form.slug}
                onChange={(e) => set("slug", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Client</Label>
                <InfoHint title="Client">
                  <p>The customer this project is run for, shown in the project list, page headers and emailed analytics reports.</p>
                </InfoHint>
              </div>
              <Input value={form.client} placeholder="Waymo" onChange={(e) => set("client", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Country</Label>
                <InfoHint title="Country">
                  <p>Where the project runs. Shown with the city as the project&apos;s location.</p>
                </InfoHint>
              </div>
              <Input value={form.country} placeholder="Spain" onChange={(e) => set("country", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>City</Label>
                <InfoHint title="City">
                  <p>Optional. Shown with the country as the project&apos;s location, and used as the title of the analytics overview (&ldquo;Madrid at a glance&rdquo;).</p>
                </InfoHint>
              </div>
              <Input value={form.city} placeholder="Madrid" onChange={(e) => set("city", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label>Fleet size (cars)</Label>
                <InfoHint title="Fleet size (cars)">
                  <p>How many cars the project runs. Daily Control expects one seat per car per shift; unassigned seats show as open.</p>
                </InfoHint>
              </div>
              <Input type="number" min={0} value={form.carCount} onChange={(e) => set("carCount", e.target.value)} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <Label>Shift templates</Label>
                  <InfoHint title="Shift templates">
                    <p>The project&apos;s standard shifts, offered on the roster and in planning. Attendance is judged against them: 15+ minutes after start counts as late.</p>
                  </InfoHint>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={addShift}>
                  <Plus className="size-3.5" /> Add shift
                </Button>
              </div>
              {shifts.length === 0 ? (
                <p className="text-xs text-muted-foreground">No shifts yet — add one below.</p>
              ) : (
                <div className="space-y-1.5">
                  {shifts.map((row) => (
                    <div key={row.key} className="flex items-center gap-2">
                      <Input type="time" required value={row.start} className="w-32"
                        onChange={(e) => updateShift(row.key, "start", e.target.value)} />
                      <span className="text-xs text-muted-foreground">to</span>
                      <Input type="time" required value={row.end} className="w-32"
                        onChange={(e) => updateShift(row.key, "end", e.target.value)} />
                      <Button type="button" variant="ghost" size="icon" className="size-8 text-destructive"
                        aria-label="Remove shift" onClick={() => removeShift(row.key)}>
                        <X className="size-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">
                Pick start and end times — no typing needed. Changing a shift&apos;s time updates
                every roster member currently on it.
              </p>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <div className="flex items-center gap-1">
                <Label>Description</Label>
                <InfoHint title="Description">
                  <p>Optional free-text note about the project, up to 500 characters. It does not affect any numbers.</p>
                </InfoHint>
              </div>
              <Textarea rows={2} value={form.description} onChange={(e) => set("description", e.target.value)} />
            </div>
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving} className="press-scale">
                {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                {editing ? "Save changes" : "Create project"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
