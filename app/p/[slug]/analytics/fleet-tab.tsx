"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Car, Plus, Loader2, Wrench, AlertTriangle, CheckCircle2, Archive, Pencil, X, Download, UserRound,
} from "lucide-react";
import { IncidentLog } from "@/components/safety/incident-log";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { StatCard } from "@/components/shared/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { BlurFade } from "@/components/ui/blur-fade";
import { downloadCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { useFocusRow, FOCUS_RING } from "@/hooks/use-focus-row";
import { InfoHint } from "@/components/shared/info-hint";

/** "How this page works" for the Fleet page — for the page header's ⓘ
 *  (the header lives in ../page.tsx, shared by every analytics tab). */
export function FleetPageInfo() {
  return (
    <p>Every vehicle with its status, shift and driver; only <b>Operational</b> cars count as ready to deploy. The Auto-Assign Shift Plan builds one team per car from this list.</p>
  );
}

/** Column header text with its ⓘ, kept on one line. */
function Th({ label, right, children }: { label: string; right?: boolean; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1", right && "justify-end")}>
      {label}<InfoHint title={label}>{children}</InfoHint>
    </span>
  );
}

/** A dialog field label with its ⓘ beside it (never inside the <label>). */
function FieldLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1">
      <Label className="text-xs">{label}</Label>
      <InfoHint title={label}>{children}</InfoHint>
    </div>
  );
}

interface Vehicle {
  id: string; code: string; plate: string; model: string;
  status: "operational" | "maintenance" | "inspection" | "broken_down" | "retired";
  safetyHold: boolean; safetyHoldReason: string;
  shift: string; assignedTo: string | null; assignedToName: string | null;
  issue: string; daysDown: number | null; lastServiceOn: string; nextServiceOn: string; notes: string;
}
interface Driver { id: string; name: string; jobRole: string; shiftTiming: string }
interface Fleet {
  shiftTemplates: string[];
  targets: Record<string, number>;
  drivers: Driver[];
  vehicles: Vehicle[];
}

/** Status carries an icon and a word as well as a colour — a fleet board gets
 *  read at a glance, often on a phone, sometimes by someone colourblind. */
const STATUS = {
  operational: { label: "Operational", icon: CheckCircle2, cls: "border-[#0ca30c]/40 bg-[#0ca30c]/10 text-[#0a7a0a] dark:text-[#5fd35f]" },
  maintenance: { label: "In maintenance", icon: Wrench, cls: "border-[#b07800]/40 bg-[#b07800]/10 text-[#8a5e00] dark:text-[#fab219]" },
  inspection: { label: "In inspection", icon: Wrench, cls: "border-[#2a78d6]/40 bg-[#2a78d6]/10 text-[#1f5ea8] dark:text-[#7fb2f0]" },
  broken_down: { label: "Broken down", icon: AlertTriangle, cls: "border-[#d03b3b]/40 bg-[#d03b3b]/10 text-[#b02b2b] dark:text-[#f08585]" },
  retired: { label: "Retired", icon: Archive, cls: "border-muted-foreground/30 bg-muted text-muted-foreground" },
} as const;

const BLANK = {
  code: "", plate: "", model: "", status: "operational" as Vehicle["status"],
  shift: "", assignedTo: "", issue: "", lastServiceOn: "", nextServiceOn: "", notes: "", safetyHold: false, safetyHoldReason: "",
};

export function FleetTab({ slug, canManage }: { slug: string; canManage: boolean }) {
  const { data, error, loading, refresh } = useApi<Fleet>(`/api/projects/${slug}/vehicles`);
  const focusId = useFocusRow();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Vehicle | null>(null);
  const [form, setForm] = useState<typeof BLANK>(BLANK);
  const [saving, setSaving] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [editingTargets, setEditingTargets] = useState(false);
  const [targetDraft, setTargetDraft] = useState<Record<string, string>>({});
  const [savingTargets, setSavingTargets] = useState(false);
  /** Per shift: what is on the road against what the shift needs. */
  const byShift = useMemo(() => {
    const live = (data?.vehicles ?? []).filter((v) => v.status !== "retired");
    const shifts = [...new Set([
      ...live.map((v) => v.shift || "Unassigned"),
      ...Object.keys(data?.targets ?? {}),
      ...(data?.shiftTemplates ?? []),
    ])].sort();
    return shifts.map((shift) => {
      const inShift = live.filter((v) => (v.shift || "Unassigned") === shift);
      const operational = inShift.filter((v) => v.status === "operational").length;
      const required = data?.targets?.[shift] ?? 0;
      return {
        shift, total: inShift.length, operational,
        down: inShift.length - operational,
        assigned: inShift.filter((v) => v.assignedTo).length,
        required, deficit: required ? operational - required : null,
      };
    });
  }, [data]);

  const totals = useMemo(() => {
    const live = (data?.vehicles ?? []).filter((v) => v.status !== "retired");
    const operational = live.filter((v) => v.status === "operational").length;
    const required = Object.values(data?.targets ?? {}).reduce((a, b) => a + b, 0);
    return {
      live: live.length, operational,
      maintenance: live.filter((v) => v.status === "maintenance").length,
      brokenDown: live.filter((v) => v.status === "broken_down").length,
      unassigned: live.filter((v) => v.status === "operational" && !v.assignedTo).length,
      required, deficit: required ? operational - required : null,
    };
  }, [data]);

  const visible = useMemo(
    () => (data?.vehicles ?? []).filter((v) => statusFilter === "all" || v.status === statusFilter),
    [data, statusFilter]
  );

  function openNew() { setEditing(null); setForm(BLANK); setOpen(true); }
  function openEdit(v: Vehicle) {
    setEditing(v);
    setForm({
      code: v.code, plate: v.plate, model: v.model, status: v.status, shift: v.shift,
      assignedTo: v.assignedTo ?? "", issue: v.issue, lastServiceOn: v.lastServiceOn, nextServiceOn: v.nextServiceOn ?? "", notes: v.notes,
      safetyHold: !!v.safetyHold, safetyHoldReason: v.safetyHoldReason ?? "",
    });
    setOpen(true);
  }

  async function save() {
    if (!form.code.trim()) { toast.error("Give the vehicle a code, e.g. Car-1"); return; }
    setSaving(true);
    try {
      const body = {
        code: form.code.trim(),
        plate: form.plate.trim() || undefined,
        model: form.model.trim() || undefined,
        status: form.status,
        shift: form.shift === "__none__" ? undefined : form.shift || undefined,
        // null explicitly unassigns; the API leaves it alone when undefined.
        assignedTo: form.assignedTo === "__none__" || !form.assignedTo ? null : form.assignedTo,
        issue: form.issue.trim() || undefined,
        lastServiceOn: form.lastServiceOn || undefined,
        nextServiceOn: form.nextServiceOn || undefined,
        notes: form.notes.trim() || undefined,
        safetyHold: form.safetyHold,
        safetyHoldReason: form.safetyHold ? form.safetyHoldReason.trim() || undefined : undefined,
      };
      if (editing) await apiSend(`/api/projects/${slug}/vehicles/${editing.id}`, "PATCH", body);
      else await apiSend(`/api/projects/${slug}/vehicles`, "POST", body);
      toast.success(editing ? `${body.code} updated` : `${body.code} added to the fleet`);
      setOpen(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally { setSaving(false); }
  }

  async function saveTargets() {
    setSavingTargets(true);
    try {
      const targets = Object.fromEntries(
        byShift.map((r) => [r.shift, Number(targetDraft[r.shift] ?? r.required) || 0])
      );
      await apiSend(`/api/projects/${slug}/vehicles`, "PUT", { targets });
      toast.success("Vehicles required per shift saved");
      setEditingTargets(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally { setSavingTargets(false); }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Ready to deploy" value={totals.operational} icon={CheckCircle2}
          tone={totals.deficit !== null && totals.deficit < 0 ? "danger" : "success"}
          hint={totals.required ? `of ${totals.required} needed` : `of ${totals.live} in the fleet`}
          info={<p>Vehicles with status <b>Operational</b> ({totals.operational} of {totals.live} not Retired). {totals.required
            ? <>&ldquo;Needed&rdquo; is the Required column total across all shifts.</>
            : <>No Required numbers set yet, so it is compared with the whole fleet.</>}</p>} />
        <StatCard label="In maintenance" value={totals.maintenance} icon={Wrench}
          tone={totals.maintenance ? "warning" : "default"}
          info={<p>Vehicles with status <b>In maintenance</b> — not ready to deploy. Cars in inspection or broken down are counted separately.</p>} />
        <StatCard label="Broken down" value={totals.brokenDown} icon={AlertTriangle}
          tone={totals.brokenDown ? "danger" : "success"}
          info={<p>Vehicles with status <b>Broken down</b>. Team-shifts using them show a red Vehicle chip on the Auto-Assign Shift Plan.</p>} />
        <StatCard label="Shortfall" value={totals.deficit === null ? "—" : String(totals.deficit)} icon={Car}
          tone={totals.deficit !== null && totals.deficit < 0 ? "danger" : "success"}
          hint={totals.required ? "ready minus needed" : "no target set"}
          info={<p>Ready to deploy minus total Required across all shifts{totals.required ? ` (${totals.operational} − ${totals.required})` : ""}. Negative (red) means too few operational cars; &ldquo;—&rdquo; until Required is set.</p>} />
        <StatCard label="No driver assigned" value={totals.unassigned} icon={UserRound}
          tone={totals.unassigned ? "warning" : "success"}
          hint="operational but nobody on them"
          info={<p>Operational vehicles with nobody in their <b>Assigned driver</b> field. Auto-assign puts a car&apos;s assigned driver on it first.</p>} />
        <StatCard label="Fleet size" value={totals.live} icon={Car} hint="excluding retired"
          info={<p>Every vehicle except those with status <b>Retired</b>, whatever else its status.</p>} />
      </div>

      {totals.deficit !== null && totals.deficit < 0 ? (
        <div className="flex items-start gap-2 rounded-lg border border-[#d03b3b]/40 bg-[#d03b3b]/10 px-3 py-2.5 text-xs">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#d03b3b]" />
          <span>
            <b>{Math.abs(totals.deficit)} vehicle{Math.abs(totals.deficit) === 1 ? "" : "s"} short.</b>{" "}
            {totals.operational} are ready to deploy against {totals.required} needed across all shifts.
          </span>
        </div>
      ) : null}

      {/* Ready vs needed, per shift — where the shortfall actually bites. */}
      <BlurFade>
        <Card className="overflow-hidden py-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
            <span className="inline-flex items-center gap-1 text-sm font-bold">
              Ready to deploy by shift
              <InfoHint title="Ready to deploy by shift">
                <p>One row per shift (Settings templates plus any shift a car or Required number uses); cars with no shift are &ldquo;Unassigned&rdquo;. Retired cars are left out.</p>
              </InfoHint>
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="h-8 text-xs"
                onClick={() => downloadCsv(`${slug}-fleet-by-shift.csv`, byShift.map((r) => ({
                  Shift: r.shift, Vehicles: r.total, Operational: r.operational, Down: r.down,
                  Assigned: r.assigned, Required: r.required || "", Deficit: r.deficit ?? "",
                })))}>
                <Download className="size-3.5" /> Export
              </Button>
              {canManage ? (
                editingTargets ? (
                  <>
                    <Button variant="ghost" size="sm" className="h-8 text-xs"
                      onClick={() => setEditingTargets(false)}>Cancel</Button>
                    <Button size="sm" className="h-8 press-scale text-xs" disabled={savingTargets}
                      onClick={saveTargets}>
                      {savingTargets ? <Loader2 className="size-3.5 animate-spin" /> : null} Save
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" size="sm" className="h-8 text-xs"
                    onClick={() => {
                      setTargetDraft(Object.fromEntries(byShift.map((r) => [r.shift, r.required ? String(r.required) : ""])));
                      setEditingTargets(true);
                    }}>
                    <Pencil className="size-3.5" /> Set required
                  </Button>
                )
              ) : null}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-sm">
              <thead>
                <tr className="border-b bg-muted/20 text-[11px] text-muted-foreground">
                  <th className="px-4 py-2 text-left font-semibold">
                    <Th label="Shift">
                      <p>The shift a vehicle is set to. &ldquo;Unassigned&rdquo; cars get no team on the Auto-Assign Shift Plan.</p>
                    </Th>
                  </th>
                  <th className="px-3 py-2 text-right font-semibold">
                    <Th label="Vehicles" right>
                      <p>Every non-retired car on this shift, whatever its status.</p>
                    </Th>
                  </th>
                  <th className="px-3 py-2 text-right font-semibold">
                    <Th label="Ready" right>
                      <p>Cars on this shift whose status is Operational.</p>
                    </Th>
                  </th>
                  <th className="px-3 py-2 text-right font-semibold">
                    <Th label="Down" right>
                      <p>Vehicles minus Ready: cars in maintenance, inspection or broken down.</p>
                    </Th>
                  </th>
                  <th className="px-3 py-2 text-right font-semibold">
                    <Th label="With a driver" right>
                      <p>Cars on this shift with an Assigned driver, whatever their status.</p>
                    </Th>
                  </th>
                  <th className="px-3 py-2 text-right font-semibold">
                    <Th label="Required" right>
                      <p>Cars this shift needs, set with <b>Set required</b>; blank or 0 means no target. The dashboard uses the total on days with nothing planned.</p>
                    </Th>
                  </th>
                  <th className="px-4 py-2 text-right font-semibold">
                    <Th label="Deficit" right>
                      <p>Ready minus Required: positive (green) is spare cars, negative (red) means the shift cannot be covered. &ldquo;—&rdquo; when no Required is set.</p>
                    </Th>
                  </th>
                </tr>
              </thead>
              <tbody>
                {byShift.map((r) => (
                  <tr key={r.shift} className="border-b last:border-0 hover:bg-muted/20">
                    <td className="px-4 py-2 font-medium">{r.shift}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.total || "—"}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-[#0ca30c]">{r.operational || "—"}</td>
                    <td className={cn("px-3 py-2 text-right tabular-nums", r.down && "text-[#d03b3b]")}>{r.down || "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.assigned || "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {editingTargets && canManage ? (
                        <input type="number" min={0} max={999}
                          value={targetDraft[r.shift] ?? ""}
                          aria-label={`Vehicles required on ${r.shift}`}
                          onChange={(e) => setTargetDraft((d) => ({ ...d, [r.shift]: e.target.value }))}
                          className="w-16 rounded border bg-card px-1.5 py-0.5 text-right text-xs tabular-nums outline-none" />
                      ) : (r.required || <span className="text-muted-foreground/50">not set</span>)}
                    </td>
                    <td className={cn("px-4 py-2 text-right font-bold tabular-nums",
                      r.deficit === null ? "text-muted-foreground/50"
                        : r.deficit < 0 ? "text-[#d03b3b]" : "text-[#0ca30c]")}>
                      {r.deficit === null ? "—" : r.deficit > 0 ? `+${r.deficit}` : r.deficit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
            <b>Ready</b> counts only operational vehicles. <b>Deficit</b> is ready minus required — negative
            (red) means the shift cannot be fully covered.
          </p>
        </Card>
      </BlurFade>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-9 w-44 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All vehicles</SelectItem>
            {Object.entries(STATUS).map(([k, v]) => (
              <SelectItem key={k} value={k}>{v.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
          <InfoHint title="Vehicle list">
            <p>Filter by status; retired cars are listed faded but never counted. A red line is the car&apos;s issue with how many days it has been down.</p>
          </InfoHint>
        </div>
        {canManage ? (
          <Button className="press-scale" onClick={openNew}><Plus className="size-4" /> Add vehicle</Button>
        ) : null}
      </div>

      {!visible.length ? (
        <EmptyState icon={Car} title={data.vehicles.length ? "No vehicles match" : "No vehicles yet"}
          description={data.vehicles.length
            ? "Change the filter to see the rest of the fleet."
            : "Add the fleet to track what is on the road and what is not."} />
      ) : (
        <div className="space-y-2">
          {visible.map((v, i) => {
            const meta = STATUS[v.status];
            const Icon = meta.icon;
            return (
              <BlurFade key={v.id} delay={Math.min(i * 0.03, 0.2)}>
                <Card id={`focus-${v.id}`} className={cn("flex flex-wrap items-center gap-3 px-4 py-3",
                  v.status === "retired" && "opacity-60", focusId === v.id && FOCUS_RING)}>
                  <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg border", meta.cls)}>
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold">{v.code}</span>
                      <Badge variant="outline" className={cn("text-[10px]", meta.cls)}>{meta.label}</Badge>
                      {v.shift ? <Badge variant="outline" className="text-[10px]">{v.shift}</Badge> : null}
                      {v.safetyHold ? <Badge variant="destructive" className="text-[10px]">safety hold</Badge> : null}
                      {v.plate ? <span className="font-mono text-[11px] text-muted-foreground">{v.plate}</span> : null}
                    </div>
                    <div className="truncate pt-0.5 text-[11px] text-muted-foreground">
                      {v.model ? `${v.model} · ` : ""}
                      {v.assignedToName
                        ? <>Driver: <b className="text-foreground">{v.assignedToName}</b></>
                        : v.status === "operational" ? "No driver assigned" : "—"}
                      {v.lastServiceOn ? ` · serviced ${v.lastServiceOn}` : ""}
                      {v.nextServiceOn ? <> · service due <b className="text-foreground">{v.nextServiceOn}</b></> : ""}
                    </div>
                    {v.issue ? (
                      <div className="pt-0.5 text-[11px] text-[#d03b3b]">
                        {v.issue}{v.daysDown !== null ? ` · down ${v.daysDown} day${v.daysDown === 1 ? "" : "s"}` : ""}
                      </div>
                    ) : null}
                  </div>
                  {canManage ? (
                    <Button variant="outline" size="sm" className="h-8 shrink-0 text-xs" onClick={() => openEdit(v)}>
                      <Pencil className="size-3.5" /> Edit
                    </Button>
                  ) : null}
                </Card>
              </BlurFade>
            );
          })}
        </div>
      )}

      {/* Safety log — shared with the Safety page; an accident on a car also
          takes that car off the road above. */}
      <BlurFade delay={0.1}>
        <IncidentLog slug={slug} canManage={canManage} compact />
      </BlurFade>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.code}` : "Add a vehicle"}</DialogTitle>
            <DialogDescription>
              Only operational vehicles count towards a shift being covered.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <FieldLabel label="Code">
                <p>The car&apos;s unique short name, e.g. Car-1 — how it appears on the Auto-Assign Shift Plan and the dashboard.</p>
              </FieldLabel>
              <Input value={form.code} placeholder="Car-1" maxLength={40}
                onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel label="Number plate">
                <p>For reference only — shown on the vehicle card, not used in any figure.</p>
              </FieldLabel>
              <Input value={form.plate} placeholder="1234 ABC" maxLength={20}
                onChange={(e) => setForm((f) => ({ ...f, plate: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel label="Make and model">
                <p>For reference only — shown on the vehicle card, not used in any figure.</p>
              </FieldLabel>
              <Input value={form.model} placeholder="Jaguar I-PACE" maxLength={60}
                onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel label="Status">
                <p>Only <b>Operational</b> is ready to deploy; any other status turns this car&apos;s Vehicle chip red. Retired removes it from all counts.</p>
              </FieldLabel>
              <Select value={form.status}
                onValueChange={(v) => setForm((f) => ({ ...f, status: v as Vehicle["status"] }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS).map(([k, m]) => (
                    <SelectItem key={k} value={k}>{m.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <FieldLabel label="Shift">
                <p>The shift this car runs on (Settings templates). Auto-assign makes one team per car per shift; no shift means no team.</p>
              </FieldLabel>
              <Select value={form.shift || "__none__"}
                onValueChange={(v) => setForm((f) => ({ ...f, shift: v === "__none__" ? "" : v }))}>
                <SelectTrigger><SelectValue placeholder="No shift" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">No shift</SelectItem>
                  {data.shiftTemplates.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <FieldLabel label="Assigned driver">
                <p>Any active roster person. Auto-assign puts them on this car first if they are on its shift, have the needed role and are not on leave.</p>
              </FieldLabel>
              <Select value={form.assignedTo || "__none__"}
                onValueChange={(v) => setForm((f) => ({ ...f, assignedTo: v === "__none__" ? "" : v }))}>
                <SelectTrigger><SelectValue placeholder="Nobody" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Nobody</SelectItem>
                  {data.drivers.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {form.status !== "operational" && form.status !== "retired" ? (
              <div className="space-y-1.5 sm:col-span-2">
                <FieldLabel label="What is wrong">
                  <p>Shown in red on the card with days down. Cleared when the status goes back to Operational.</p>
                </FieldLabel>
                <Input value={form.issue} placeholder="Rear sensor fault — booked in Thursday" maxLength={300}
                  onChange={(e) => setForm((f) => ({ ...f, issue: e.target.value }))} />
              </div>
            ) : null}
            <div className="space-y-1.5 sm:col-span-2">
              <div className="flex items-start gap-1">
              <label className="flex flex-1 cursor-pointer items-start gap-2 rounded-md border p-2">
                <input type="checkbox" checked={form.safetyHold} className="mt-0.5 size-4 accent-primary"
                  onChange={(e) => setForm((f) => ({ ...f, safetyHold: e.target.checked }))} />
                <span className="text-xs">
                  <b>Safety hold</b>
                  <span className="block text-muted-foreground">Blocks deployment even if the car is mechanically fine — for open investigations.</span>
                </span>
              </label>
                <InfoHint title="Safety hold" className="mt-2.5">
                  <p>Turns the Safety chip red on every team-shift using this car, and the dashboard stops counting it as available. Untick when the investigation closes.</p>
                </InfoHint>
              </div>
              {form.safetyHold ? (
                <Input value={form.safetyHoldReason} placeholder="Why it is held" maxLength={300}
                  onChange={(e) => setForm((f) => ({ ...f, safetyHoldReason: e.target.value }))} />
              ) : null}
            </div>
            <div className="space-y-1.5">
              <FieldLabel label="Last serviced">
                <p>For reference only — shown on the vehicle card as &ldquo;serviced&rdquo;, not used in any figure.</p>
              </FieldLabel>
              <Input type="date" value={form.lastServiceOn}
                onChange={(e) => setForm((f) => ({ ...f, lastServiceOn: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel label="Next service due">
                <p>From 14 days before, the dashboard lists the car as &ldquo;maintenance due&rdquo;, then overdue. Warning only — the car stays deployable.</p>
              </FieldLabel>
              <Input type="date" value={form.nextServiceOn}
                onChange={(e) => setForm((f) => ({ ...f, nextServiceOn: e.target.value }))} />
              <p className="text-[10px] text-muted-foreground">Shows as “maintenance due” on the dashboard from 14 days out.</p>
            </div>
            <div className="space-y-1.5">
              <FieldLabel label="Notes">
                <p>Free text for the team — not shown on the card or used in any figure.</p>
              </FieldLabel>
              <Input value={form.notes} maxLength={500}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}><X className="size-4" /> Cancel</Button>
            <Button className="press-scale" onClick={save} disabled={saving || !form.code.trim()}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {editing ? "Save changes" : "Add vehicle"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
