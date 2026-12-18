"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, X } from "lucide-react";
import { apiSend } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { InfoHint } from "@/components/shared/info-hint";
import { cn } from "@/lib/utils";
import type { RosterGroup } from "./types";

const TIME_RE = /^\d{2}:\d{2}-\d{2}:\d{2}$/;

interface GroupDraft {
  shifts: string[];
  demand: Record<string, number>;
  relief: string[];
  rideAlong: boolean;
  capBy: string;
  rules: { minRestHours: number; daysOff: number; rotate: boolean; maxConsecutive: number };
}

function draftOf(g: RosterGroup): GroupDraft {
  return {
    shifts: [...g.shifts],
    demand: { ...g.demand },
    relief: [...g.relief],
    rideAlong: g.rideAlong,
    capBy: g.capBy ?? "",
    rules: { ...g.rules },
  };
}

/** Planning settings for one group at a time (shifts, demand, relief cover,
 *  ride-along cap, rules) plus the project's closed days. Mounted only while
 *  open, so the draft starts fresh from the current plan each time. Groups
 *  merge on the server; the closed-days list replaces, so it is sent whole. */
export function RosterSettingsDialog({
  slug, onClose, groups, closed, onSaved,
}: {
  slug: string;
  onClose: () => void;
  groups: RosterGroup[];
  closed: string[];
  onSaved: () => void;
}) {
  const [key, setKey] = useState(groups[0]?.key ?? "");
  const [draft, setDraft] = useState<GroupDraft | null>(() => (groups[0] ? draftOf(groups[0]) : null));
  const [closedDraft, setClosedDraft] = useState<string[]>(closed);
  const [newClosed, setNewClosed] = useState("");
  const [busy, setBusy] = useState(false);

  const group = useMemo(() => groups.find((g) => g.key === key), [groups, key]);
  const otherGroups = groups.filter((g) => g.key !== key);

  function pickGroup(k: string) {
    setKey(k);
    const g = groups.find((x) => x.key === k);
    setDraft(g ? draftOf(g) : null);
  }

  async function save() {
    if (!draft || !group) return;
    const shifts = draft.shifts.map((s) => s.trim()).filter(Boolean);
    if (!shifts.length) { toast.error("A group needs at least one shift"); return; }
    if (shifts.some((s) => !TIME_RE.test(s))) { toast.error("Each shift must look like 08:00-17:00"); return; }
    setBusy(true);
    try {
      const demand: Record<string, number> = {};
      for (const s of shifts) demand[s] = Math.max(0, Math.round(draft.demand[s] ?? 0));
      await apiSend(`/api/projects/${slug}/roster/settings`, "PUT", {
        groups: {
          [group.key]: {
            shifts, demand, relief: draft.relief,
            rideAlong: draft.rideAlong,
            ...(draft.rideAlong && draft.capBy ? { capBy: draft.capBy } : {}),
            rules: draft.rules,
          },
        },
        closed: [...closedDraft].sort(),
      });
      toast.success(`Saved settings for ${group.key}`);
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save settings");
    } finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Shift-plan settings</DialogTitle>
          <DialogDescription>
            How each group is rostered: its shifts, how many people each shift needs, who is rotational
            week-off cover, and the rules the planner must not break.
          </DialogDescription>
        </DialogHeader>

        {!groups.length ? (
          <p className="text-sm text-muted-foreground">No groups yet — add active team members first.</p>
        ) : !draft ? null : (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <Label className="text-xs">Group</Label>
              <Select value={key} onValueChange={pickGroup}>
                <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
                <SelectContent>{groups.map((g) => <SelectItem key={g.key} value={g.key}>{g.key}</SelectItem>)}</SelectContent>
              </Select>
              <Badge variant="outline" className="text-[10px]">{group?.people.length ?? 0} people</Badge>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label className="text-xs">Shifts &amp; daily demand</Label>
                <InfoHint title="Shifts & demand">
                  <p>Each shift&rsquo;s hours and how many people that shift needs on the road every day. The planner
                  rotates everyone through these in order (S1&rarr;S2&rarr;&hellip;), one 14-day stint each.</p>
                </InfoHint>
              </div>
              {draft.shifts.map((s, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-6 text-center text-[10px] font-bold text-muted-foreground">S{i + 1}</span>
                  <Input
                    className="h-8 w-36 font-mono text-xs" value={s} placeholder="08:00-17:00"
                    onChange={(e) => setDraft((d) => d && ({ ...d, shifts: d.shifts.map((x, j) => (j === i ? e.target.value : x)) }))}
                  />
                  <span className="text-[10px] text-muted-foreground">need</span>
                  <Input
                    type="number" min={0} max={500} className="h-8 w-20 text-xs"
                    value={draft.demand[s] ?? 0}
                    onChange={(e) => setDraft((d) => d && ({ ...d, demand: { ...d.demand, [s]: Number(e.target.value) } }))}
                  />
                  <Button
                    variant="ghost" size="icon" className="size-8 text-destructive" aria-label="Remove shift"
                    onClick={() => setDraft((d) => {
                      if (!d) return d;
                      const shifts = d.shifts.filter((_, j) => j !== i);
                      const demand = { ...d.demand }; delete demand[s];
                      return { ...d, shifts, demand };
                    })}
                  ><X className="size-3.5" /></Button>
                </div>
              ))}
              <Button
                variant="outline" size="sm" className="h-7 text-[11px]"
                onClick={() => setDraft((d) => d && ({ ...d, shifts: [...d.shifts, ""] }))}
              ><Plus className="size-3" /> Add shift</Button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label className="text-xs">Rotational week-off cover</Label>
                <InfoHint title="Relief cover">
                  <p>People who hold the same stint rhythm but only actually work a day when a shift is still
                  short of its demand — the spare cover that keeps every shift staffed while others are off.</p>
                </InfoHint>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {group?.people.map((p) => {
                  const on = draft.relief.includes(p.id);
                  return (
                    <button
                      key={p.id} type="button"
                      onClick={() => setDraft((d) => d && ({
                        ...d,
                        relief: on ? d.relief.filter((x) => x !== p.id) : [...d.relief, p.id],
                      }))}
                      className={cn(
                        "press-scale rounded-full border px-2.5 py-1 text-[11px] transition-colors",
                        on ? "border-primary bg-primary/10 font-semibold" : "bg-card hover:bg-accent"
                      )}
                    >{p.name}</button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
              <div className="flex items-center gap-2">
                <Switch checked={draft.rideAlong} onCheckedChange={(v) => setDraft((d) => d && ({ ...d, rideAlong: v }))} />
                <Label className="text-xs">Ride-along trainees</Label>
                <InfoHint title="Ride-along">
                  <p>Mark a group as trainees who ride along with a supervisor group. They are never rostered more
                  thickly on a shift/day than the group they shadow has people working there.</p>
                </InfoHint>
              </div>
              {draft.rideAlong ? (
                <div className="flex items-center gap-2">
                  <Label className="text-xs text-muted-foreground">capped by</Label>
                  <Select value={draft.capBy || "__none__"} onValueChange={(v) => setDraft((d) => d && ({ ...d, capBy: v === "__none__" ? "" : v }))}>
                    <SelectTrigger className="h-8 w-56 text-xs"><SelectValue placeholder="Choose the driver group" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">—</SelectItem>
                      {otherGroups.map((g) => <SelectItem key={g.key} value={g.key}>{g.key}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([
                ["minRestHours", "Min rest (h)", 0, 24],
                ["daysOff", "Days off / wk", 1, 4],
                ["maxConsecutive", "Max consecutive", 1, 14],
              ] as [keyof GroupDraft["rules"], string, number, number][]).map(([f, label, min, max]) => (
                <div key={f} className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">{label}</Label>
                  <Input
                    type="number" min={min} max={max} className="h-8 text-xs"
                    value={draft.rules[f] as number}
                    onChange={(e) => setDraft((d) => d && ({ ...d, rules: { ...d.rules, [f]: Number(e.target.value) } }))}
                  />
                </div>
              ))}
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">Rotate shifts</Label>
                <div className="flex h-8 items-center">
                  <Switch checked={draft.rules.rotate} onCheckedChange={(v) => setDraft((d) => d && ({ ...d, rules: { ...d.rules, rotate: v } }))} />
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1">
                <Label className="text-xs">Closed days</Label>
                <InfoHint title="Closed days">
                  <p>Days the site is shut (public holidays, shutdowns). Nobody is rostered to work and demand is
                  zero — they show as PH in the grid.</p>
                </InfoHint>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[...closedDraft].sort().map((d) => (
                  <Badge key={d} variant="secondary" className="gap-1 py-1 font-mono text-[10px]">
                    {d}
                    <button type="button" aria-label={`Remove ${d}`} onClick={() => setClosedDraft((c) => c.filter((x) => x !== d))}>
                      <X className="size-3" />
                    </button>
                  </Badge>
                ))}
                {!closedDraft.length ? <span className="text-[11px] text-muted-foreground">None</span> : null}
              </div>
              <div className="flex items-center gap-2">
                <Input type="date" className="h-8 w-44 text-xs" value={newClosed} onChange={(e) => setNewClosed(e.target.value)} />
                <Button
                  variant="outline" size="sm" className="h-8 text-[11px]" disabled={!/^\d{4}-\d{2}-\d{2}$/.test(newClosed)}
                  onClick={() => { if (newClosed && !closedDraft.includes(newClosed)) setClosedDraft((c) => [...c, newClosed]); setNewClosed(""); }}
                ><Plus className="size-3" /> Add day</Button>
              </div>
            </div>

            <p className="text-[11px] text-muted-foreground">
              Settings apply the next time you generate or repair. Saved requests (days off, avoid a shift) and the
              current plan are untouched until you re-run.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Close</Button>
          <Button className="press-scale" onClick={save} disabled={busy || !draft}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null} Save settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
