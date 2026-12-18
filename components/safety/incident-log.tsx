"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Plus, Loader2, Pencil, X, Siren, Download } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { downloadCsv } from "@/lib/csv";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";

/** Label + ⓘ for the incident form. */
function FieldLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1">
      <Label className="text-xs">{label}</Label>
      <InfoHint title={label}>{children}</InfoHint>
    </span>
  );
}

export interface IncidentRow {
  id: string; occurredOn: string; type: string; severity: string; status: string; title: string;
  description: string; vehicleId: string | null; vehicleCode: string | null;
  employeeId: string | null; employeeName: string | null; action: string; actionDue: string; actionOwner?: string;
}
export const INCIDENT_TYPE_LABEL: Record<string, string> = {
  accident: "Accident", near_miss: "Near miss", injury: "Injury",
  vehicle_damage: "Vehicle damage", property_damage: "Property damage", other: "Other",
};
/** Spec severities (Critical/Major/Minor) map onto the stored enum. */
export const SEVERITY_LABEL: Record<string, string> = { critical: "Critical", high: "Major", medium: "Minor", low: "Minor (low)" };
const SEVERITY_CLS: Record<string, string> = {
  low: "border-muted-foreground/30 text-muted-foreground",
  medium: "border-[#b07800]/40 text-[#8a5e00] dark:text-[#fab219]",
  high: "border-[#d03b3b]/40 text-[#b02b2b] dark:text-[#f08585]",
  critical: "border-[#d03b3b] bg-[#d03b3b]/10 text-[#b02b2b] dark:text-[#f08585]",
};
const BLANK = {
  occurredOn: "", type: "other", severity: "low", status: "open", title: "",
  description: "", vehicleId: "", employeeId: "", action: "", actionDue: "", actionOwner: "",
};

/** The safety log, shared by the Safety page and the Fleet tab. Feeds the
 *  dashboard's incident count, rate, days-since-last and overdue actions. */
export function IncidentLog({ slug, canManage, compact = false }: { slug: string; canManage: boolean; compact?: boolean }) {
  const { data, refresh } = useApi<{ incidents: IncidentRow[] }>(`/api/projects/${slug}/incidents`);
  const { data: fleet } = useApi<{ vehicles: { id: string; code: string }[]; drivers: { id: string; name: string }[] }>(`/api/projects/${slug}/vehicles`);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<IncidentRow | null>(null);
  const [form, setForm] = useState(BLANK);
  const [saving, setSaving] = useState(false);
  const today = new Date().toISOString().slice(0, 10);

  function openDialog(row?: IncidentRow) {
    setEditing(row ?? null);
    setForm(row ? {
      occurredOn: row.occurredOn, type: row.type, severity: row.severity, status: row.status, title: row.title,
      description: row.description, vehicleId: row.vehicleId ?? "", employeeId: row.employeeId ?? "",
      action: row.action, actionDue: row.actionDue, actionOwner: row.actionOwner ?? "",
    } : { ...BLANK, occurredOn: today });
    setOpen(true);
  }

  async function save() {
    if (!form.title.trim() || !form.occurredOn) { toast.error("Give the incident a date and a title"); return; }
    if (form.action.trim() && !form.actionDue) { toast.error("A corrective action needs a due date — that is what makes it overdue-able"); return; }
    setSaving(true);
    try {
      const body = {
        occurredOn: form.occurredOn, type: form.type, severity: form.severity, status: form.status,
        title: form.title.trim(), description: form.description.trim() || undefined,
        vehicleId: form.vehicleId || null, employeeId: form.employeeId || null,
        action: form.action.trim() || undefined, actionDue: form.actionDue || undefined,
        actionOwner: form.actionOwner.trim() || undefined,
      };
      if (editing) await apiSend(`/api/projects/${slug}/incidents/${editing.id}`, "PATCH", body);
      else await apiSend(`/api/projects/${slug}/incidents`, "POST", body);
      toast.success(editing ? "Incident updated" : "Incident logged");
      setOpen(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally { setSaving(false); }
  }

  const rows = data?.incidents ?? [];
  function exportCsv() {
    downloadCsv(`${slug}-safety-incidents.csv`, rows.map((r) => ({
      Date: fmtDate(r.occurredOn), Title: r.title, Type: INCIDENT_TYPE_LABEL[r.type] ?? r.type,
      Severity: SEVERITY_LABEL[r.severity] ?? r.severity, Status: r.status,
      Vehicle: r.vehicleCode ?? "", "Team member": r.employeeName ?? "", Description: r.description,
      "Corrective action": r.action, "Action owner": r.actionOwner ?? "",
      "Action due": r.actionDue ? fmtDate(r.actionDue) : "",
    })));
    toast.success("Incidents CSV downloaded");
  }
  return (
    <>
      <Card className="overflow-hidden py-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
          <span className="flex items-center gap-1.5 text-sm font-bold"><Siren className="size-4 text-primary" /> Safety &amp; incidents
            <InfoHint title="Safety & incidents">
              <p>Every incident on this project, newest first (up to 200{compact ? "; latest 8 shown here" : ""}); all safety figures are counted from it. A red &quot;action overdue&quot; badge means an open incident is past its action due date.</p>
            </InfoHint>
          </span>
          <div className="flex items-center gap-2">
            {rows.length ? (
              <span className="inline-flex items-center gap-1">
                <Button variant="outline" size="sm" className="h-8 text-xs" onClick={exportCsv}><Download className="size-3.5" /> Export CSV</Button>
                <InfoHint title="Export CSV">
                  <p>Downloads every incident in this list (up to 200) as a spreadsheet, with all its details and corrective action.</p>
                </InfoHint>
              </span>
            ) : null}
            {canManage ? (
              <span className="inline-flex items-center gap-1">
                <Button size="sm" className="h-8 press-scale text-xs" onClick={() => openDialog()}><Plus className="size-3.5" /> Log incident</Button>
                <InfoHint title="Log incident">
                  <p>Records a new accident, near miss, injury or damage. Every new incident and edit is written to the Audit log.</p>
                </InfoHint>
              </span>
            ) : null}
          </div>
        </div>
        {!rows.length ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">No incidents logged. Accidents, near misses, injuries and damage go here; the dashboard safety figures read from this list.</p>
        ) : (
          <div className="divide-y">
            {rows.slice(0, compact ? 8 : 200).map((r) => {
              const overdue = r.status !== "closed" && r.actionDue && r.actionDue < today;
              return (
                <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{r.title}</span>
                      <Badge variant="outline" className={cn("text-[10px]", SEVERITY_CLS[r.severity])}>{SEVERITY_LABEL[r.severity] ?? r.severity}</Badge>
                      <Badge variant="outline" className="text-[10px]">{INCIDENT_TYPE_LABEL[r.type] ?? r.type}</Badge>
                      <Badge variant={r.status === "closed" ? "secondary" : "outline"} className="text-[10px]">{r.status}</Badge>
                      {overdue ? <Badge variant="destructive" className="text-[10px]">action overdue</Badge> : null}
                    </div>
                    <div className="pt-0.5 text-[11px] text-muted-foreground">
                      {fmtDate(r.occurredOn)}{r.vehicleCode ? ` · ${r.vehicleCode}` : ""}{r.employeeName ? ` · ${r.employeeName}` : ""}
                      {r.action ? ` · action: ${r.action}${r.actionOwner ? ` (${r.actionOwner})` : ""}${r.actionDue ? ` by ${fmtDate(r.actionDue)}` : ""}` : ""}
                    </div>
                  </div>
                  {canManage ? <Button variant="outline" size="sm" className="h-8 shrink-0 text-xs" onClick={() => openDialog(r)}><Pencil className="size-3.5" /> Edit</Button> : null}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit incident" : "Log an incident"}</DialogTitle>
            <DialogDescription>An accident or vehicle damage on a car takes it off the road automatically. Near misses are kept separate from incidents in every figure.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><FieldLabel label="Date">
                <p>The day it happened (not the day you log it), never in the future. The 30-day figures are counted from this date.</p>
              </FieldLabel>
              <Input type="date" value={form.occurredOn} max={today} onChange={(e) => setForm((f) => ({ ...f, occurredOn: e.target.value }))} /></div>
            <div className="space-y-1.5"><FieldLabel label="Type">
                <p>&quot;Near miss&quot; is counted separately, never as an incident. A new Accident or Vehicle damage marks the picked vehicle broken down on the fleet board.</p>
              </FieldLabel>
              <Select value={form.type} onValueChange={(v) => setForm((f) => ({ ...f, type: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(INCIDENT_TYPE_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5 sm:col-span-2"><FieldLabel label="Title">
                <p>A short one-line name (3–120 characters), shown in the list, the CSV and the Audit log.</p>
              </FieldLabel>
              <Input value={form.title} maxLength={120} placeholder="Minor collision at depot exit" onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} /></div>
            <div className="space-y-1.5"><FieldLabel label="Severity">
                <p>Critical, Major, Minor or Minor (low). A Critical incident in the last 30 days always turns the dashboard&apos;s safety status red.</p>
              </FieldLabel>
              <Select value={form.severity} onValueChange={(v) => setForm((f) => ({ ...f, severity: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(SEVERITY_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><FieldLabel label="Status">
                <p>open: logged, not looked into. investigating: being worked on. closed: dealt with. Anything not closed counts as an open investigation.</p>
              </FieldLabel>
              <Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{["open", "investigating", "closed"].map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><FieldLabel label="Vehicle">
                <p>Optional. The car involved, chosen from this project&apos;s fleet list. Pick &quot;None&quot; if no vehicle was involved.</p>
              </FieldLabel>
              <Select value={form.vehicleId || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, vehicleId: v === "__none__" ? "" : v }))}>
                <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                <SelectContent><SelectItem value="__none__">None</SelectItem>{(fleet?.vehicles ?? []).map((v) => <SelectItem key={v.id} value={v.id}>{v.code}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5"><FieldLabel label="Team member">
                <p>Optional. The person involved, chosen from this project&apos;s active team members. Pick &quot;None&quot; if no one in particular.</p>
              </FieldLabel>
              <Select value={form.employeeId || "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, employeeId: v === "__none__" ? "" : v }))}>
                <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                <SelectContent><SelectItem value="__none__">None</SelectItem>{(fleet?.drivers ?? []).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
              </Select></div>
            <div className="space-y-1.5 sm:col-span-2"><FieldLabel label="What happened">
                <p>Optional free-text description (up to 2,000 characters). Included in the CSV export.</p>
              </FieldLabel>
              <Textarea rows={3} value={form.description} maxLength={2000} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} /></div>
            <div className="space-y-1.5 sm:col-span-2"><FieldLabel label="Corrective action">
                <p>What will be done so it does not happen again. Optional, but if you fill it in you must also set &quot;Action due by&quot;.</p>
              </FieldLabel>
              <Input value={form.action} maxLength={500} placeholder="Replace rear sensor; retrain driver" onChange={(e) => setForm((f) => ({ ...f, action: e.target.value }))} /></div>
            <div className="space-y-1.5"><FieldLabel label="Action owner">
                <p>Optional: the team (Fleet, Ops, Safety) or person responsible for the corrective action, shown on the dashboard&apos;s overdue-actions list.</p>
              </FieldLabel>
              <Input value={form.actionOwner} maxLength={80} placeholder="Fleet / Ops / Safety / a name" onChange={(e) => setForm((f) => ({ ...f, actionOwner: e.target.value }))} /></div>
            <div className="space-y-1.5"><FieldLabel label="Action due by">
                <p>The corrective action&apos;s deadline. Past it and still not closed, it counts as &quot;Actions overdue&quot; and turns the safety status red.</p>
              </FieldLabel>
              <Input type="date" value={form.actionDue} onChange={(e) => setForm((f) => ({ ...f, actionDue: e.target.value }))} /></div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}><X className="size-4" /> Cancel</Button>
            <Button className="press-scale" onClick={save} disabled={saving || !form.title.trim()}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}{editing ? "Save changes" : "Log incident"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
