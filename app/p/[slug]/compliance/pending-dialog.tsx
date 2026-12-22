"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ClipboardCheck, Clock3, Hourglass, Search, ShieldAlert, Dices } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/format";
import type { RecordTarget } from "./record-dialog";
import type { ControlRow } from "./control-dialog";

type Cell = {
  status: string; nextDueAt?: string; daysLeft?: number; expiresAt?: string; lastCompletedAt?: string;
  hasPendingReview?: boolean; pendingCompletedAt?: string; surprisePending?: boolean; surpriseDrawnOn?: string; needsBaseline?: boolean;
};
type Matrix = {
  employees: { id: string; name: string; ldap?: string; jobRole: string }[];
  controls: ControlRow[];
  cells: Record<string, Cell>;
};

/** One thing someone has to do, worst first. */
type Due = {
  kind: "overdue" | "missing" | "due_soon" | "review";
  control: ControlRow; person: Matrix["employees"][number]; cell: Cell; detail: string; rank: number;
};

const KIND = {
  overdue: { label: "Overdue / expired", short: "Overdue", tone: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300", icon: ShieldAlert },
  missing: { label: "Never done / not on file", short: "Missing", tone: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300", icon: AlertTriangle },
  due_soon: { label: "Due soon", short: "Due soon", tone: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300", icon: Clock3 },
  review: { label: "Filed, waiting for senior review", short: "In review", tone: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300", icon: Hourglass },
} as const;

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

function describe(c: ControlRow, cell: Cell): { kind: Due["kind"]; detail: string; rank: number } | null {
  const left = cell.daysLeft;
  if (cell.status === "overdue") {
    const late = left != null && left < 0 ? -left : null;
    const what = cell.surprisePending ? "Random test drawn" + (cell.surpriseDrawnOn ? ` ${fmtDate(cell.surpriseDrawnOn)}` : "")
      : c.expiryBased ? "Expired" : "Overdue";
    return {
      kind: "overdue", rank: 0 - (late ?? 0),
      detail: late != null
        ? `${what} · ${days(late)} late (due ${fmtDate(cell.nextDueAt ?? cell.expiresAt)})`
        : `${what} · last result was a fail — redo it`,
    };
  }
  if (cell.status === "missing") {
    return {
      kind: "missing", rank: 10000,
      detail: cell.needsBaseline ? "First-time test needed" : c.expiryBased ? "No document on file" : "Never done",
    };
  }
  if (cell.status === "due_soon") {
    return {
      kind: "due_soon", rank: 20000 + (left ?? 0),
      detail: cell.surprisePending
        ? `Random test drawn${cell.surpriseDrawnOn ? ` ${fmtDate(cell.surpriseDrawnOn)}` : ""} · due ${fmtDate(cell.nextDueAt)}`
        : `Due ${fmtDate(cell.nextDueAt ?? cell.expiresAt)}${left != null ? ` · ${days(left)} left` : ""}`,
    };
  }
  return null;
}

/** "What's pending" popup on the Compliance page: how many, which checks,
 *  who, how late — with a button to fill each one in. */
export function CompliancePending({ slug, data, canRecord, onRecord }: {
  slug: string; data: Matrix; canRecord: boolean; onRecord: (t: RecordTarget) => void;
}) {
  const storeKey = `opsdesk:compliance-pending:${slug}`;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<Due["kind"] | "all">("all");
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [snooze, setSnooze] = useState(false);

  const dues = useMemo(() => {
    const out: Due[] = [];
    for (const c of data.controls) {
      for (const p of data.employees) {
        const cell = data.cells[`${c.id}_${p.id}`];
        if (!cell) continue;
        const d = describe(c, cell);
        if (d) out.push({ ...d, control: c, person: p, cell });
        if (cell.hasPendingReview)
          out.push({ kind: "review", control: c, person: p, cell, rank: 30000, detail: `Filed ${fmtDate(cell.pendingCompletedAt)} · needs a senior to approve` });
      }
    }
    return out.sort((a, b) => a.rank - b.rank || a.person.name.localeCompare(b.person.name));
  }, [data]);

  const count = (k: Due["kind"]) => dues.filter((d) => d.kind === k).length;
  const action = dues.filter((d) => d.kind !== "review");
  const people = new Set(action.map((d) => d.person.id)).size;

  // Open on arrival whenever something needs action, unless snoozed for today.
  useEffect(() => {
    if (!action.length) return;
    const today = new Date().toISOString().slice(0, 10);
    if (localStorage.getItem(storeKey) === today) return;
    const t = setTimeout(() => setOpen(true), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action.length > 0, storeKey]);

  const shown = dues.filter((d) =>
    (only === "all" || d.kind === only) &&
    (!q || `${d.person.name} ${d.person.ldap ?? ""} ${d.control.name}`.toLowerCase().includes(q.toLowerCase())));
  const groups = useMemo(() => {
    const m = new Map<string, { control: ControlRow; items: Due[] }>();
    for (const d of shown) {
      const g = m.get(d.control.id) ?? { control: d.control, items: [] };
      g.items.push(d);
      m.set(d.control.id, g);
    }
    return [...m.values()].sort((a, b) => a.items[0].rank - b.items[0].rank);
  }, [shown]);

  function close() {
    if (snooze) localStorage.setItem(storeKey, new Date().toISOString().slice(0, 10));
    setOpen(false);
  }
  const toggle = (id: string) => setOpenGroups((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <Button variant={action.length ? "destructive" : "outline"} onClick={() => setOpen(true)}>
        <ClipboardCheck className="size-4" /> Pending{dues.length ? ` (${action.length})` : ""}
      </Button>

      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
        <DialogContent className="flex max-h-[88vh] max-w-3xl flex-col gap-3 overflow-hidden">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="size-5 text-red-600" />
              {action.length ? `${action.length} compliance check${action.length === 1 ? "" : "s"} need attention` : "Nothing pending"}
            </DialogTitle>
            <DialogDescription>
              {action.length
                ? `${people} ${people === 1 ? "person needs" : "people need"} a check filled in. ${canRecord
                  ? "Use Fill now to record each one — it goes to senior review like any record."
                  : "Ask someone with compliance rights to record them."}`
                : "Every tracked check is in date."}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(["overdue", "missing", "due_soon", "review"] as const).map((k) => {
              const K = KIND[k], n = count(k);
              return (
                <button key={k} onClick={() => setOnly(only === k ? "all" : k)}
                  className={cn("rounded-xl border p-2.5 text-left transition", only === k ? "ring-2 ring-primary" : "hover:bg-muted/50")}>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><K.icon className="size-3.5" />{K.short}</div>
                  <div className="text-2xl font-bold tabular-nums">{n}</div>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a person, LDAP or check"
              className="h-9 w-full rounded-md border bg-background pl-8 pr-2 text-sm" />
          </div>

          <div className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1">
            {groups.length ? groups.map(({ control, items }) => {
              const expanded = openGroups.has(control.id) || groups.length === 1 || !!q;
              const by = (k: Due["kind"]) => items.filter((i) => i.kind === k).length;
              return (
                <div key={control.id} className="overflow-hidden rounded-xl border">
                  <button onClick={() => toggle(control.id)} className="flex w-full items-center gap-2 bg-muted/40 px-3 py-2 text-left hover:bg-muted/70">
                    <ChevronDown className={cn("size-4 shrink-0 transition", expanded && "rotate-180")} />
                    <span className="min-w-0 flex-1 truncate font-semibold">
                      {control.surprise?.enabled ? <Dices className="mr-1 inline size-3.5" /> : null}{control.name}
                    </span>
                    {(["overdue", "missing", "due_soon", "review"] as const).map((k) => by(k)
                      ? <span key={k} className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold", KIND[k].tone)}>{by(k)} {KIND[k].short.toLowerCase()}</span>
                      : null)}
                  </button>
                  {expanded ? (
                    <ul className="divide-y">
                      {items.map((d) => (
                        <li key={d.kind + d.person.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                          <span className="min-w-0 flex-1">
                            <span className="font-medium">{d.person.name}</span>
                            <span className="text-xs text-muted-foreground"> · {d.person.ldap || "—"} · {d.person.jobRole}</span>
                            <span className="block text-xs text-muted-foreground">{d.detail}</span>
                          </span>
                          <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold", KIND[d.kind].tone)}>{KIND[d.kind].short}</span>
                          {canRecord && d.kind !== "review" ? (
                            <Button size="sm" onClick={() => {
                              setOpen(false);
                              onRecord({ controlId: control.id, controlName: control.name, employeeId: d.person.id, employeeName: d.person.name, expiryBased: !!control.expiryBased });
                            }}>Fill now</Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            }) : (
              <p className="py-8 text-center text-sm text-muted-foreground">{dues.length ? "Nothing matches." : "All checks are up to date. 🎉"}</p>
            )}
          </div>

          <DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={snooze} onChange={(e) => setSnooze(e.target.checked)} /> Don&apos;t show again today
            </label>
            <Button onClick={close}>{action.length ? "I'll fill them in" : "Close"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
