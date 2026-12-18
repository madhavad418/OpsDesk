"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CalendarDays, CalendarRange, ChevronDown, FileSpreadsheet, History, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtDate } from "@/lib/format";
import { todayLocal, shiftDate, dateRange } from "./dates";

export const REPORT_ALL_SHIFTS = "__all__";
const MAX_DAYS = 92;

/** Fetches the shiftwise Excel report from the server and saves it. Going
 *  through fetch (not a plain link) so a refused export shows a toast
 *  instead of navigating to a JSON error page. */
export async function downloadAttendanceReport(slug: string, from: string, to: string, shift: string) {
  const qs = new URLSearchParams({ from, to });
  if (shift !== REPORT_ALL_SHIFTS) qs.set("shift", shift);
  const res = await fetch(`/api/projects/${slug}/attendance/export?${qs}`, { cache: "no-store" });
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: string } | null;
    throw new Error(body?.error ?? `Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1];
  const filename = star ? decodeURIComponent(star) : `attendance-${from}-to-${to}.xlsx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Runs one download with a loading toast; returns false if it failed. */
export async function runReportDownload(slug: string, from: string, to: string, shift: string, shiftName: string) {
  const period = from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`;
  const id = toast.loading(`Building attendance report · ${period}`);
  try {
    await downloadAttendanceReport(slug, from, to, shift);
    toast.success("Attendance report downloaded", { id, description: `${period} · ${shiftName}` });
    return true;
  } catch (err) {
    toast.error("Couldn’t download the report", { id, description: err instanceof Error ? err.message : undefined });
    return false;
  }
}

/** Day-view "Download report" menu: the day on screen, yesterday, the last
 *  7 days, or any range — always for the shift currently filtered. */
export function AttendanceReportMenu({
  slug, date, shift, shiftName,
}: { slug: string; date: string; shift: string; shiftName: string }) {
  const today = todayLocal();
  const yesterday = shiftDate(today, -1);
  const [busy, setBusy] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [from, setFrom] = useState(shiftDate(today, -6));
  const [to, setTo] = useState(today);
  const days = from && to && from <= to ? dateRange(from, to).length : 0;
  const invalid = !from || !to || from > to ? "The range ends before it starts"
    : days > MAX_DAYS ? `Choose ${MAX_DAYS} days or fewer` : null;

  async function go(f: string, t: string) {
    if (busy) return;
    setBusy(true);
    const ok = await runReportDownload(slug, f, t, shift, shiftName);
    setBusy(false);
    if (ok) setCustomOpen(false);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}
            <span className="hidden sm:inline">Download report</span>
            <ChevronDown className="size-3.5 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
            Excel, shiftwise · {shiftName}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => go(date, date)}>
            <CalendarDays className="size-4" />
            <span className="flex-1">{date === today ? "Today" : "This day"}</span>
            <span className="text-[11px] text-muted-foreground">{fmtDate(date)}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => go(yesterday, yesterday)}>
            <History className="size-4" />
            <span className="flex-1">Yesterday</span>
            <span className="text-[11px] text-muted-foreground">{fmtDate(yesterday)}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => go(shiftDate(today, -6), today)}>
            <CalendarRange className="size-4" />
            <span className="flex-1">Last 7 days</span>
            <span className="text-[11px] text-muted-foreground">incl. today</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setCustomOpen(true)}>
            <CalendarRange className="size-4" /> Custom date range…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={customOpen} onOpenChange={(o) => !busy && setCustomOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FileSpreadsheet className="size-5 text-primary" /> Attendance report</DialogTitle>
            <DialogDescription>
              Shiftwise Excel for {shiftName}: a summary per day and shift, every record with all its fields, and one sheet per shift.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">From</span>
              <input type="date" value={from} max={to || today} onChange={(e) => setFrom(e.target.value)}
                className="block h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-xs" />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">To</span>
              <input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)}
                className="block h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-xs" />
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([["Today", today, today], ["Yesterday", yesterday, yesterday], ["Last 7 days", shiftDate(today, -6), today],
              ["Last 30 days", shiftDate(today, -29), today]] as const).map(([label, f, t]) => (
              <button key={label} type="button" onClick={() => { setFrom(f); setTo(t); }}
                className="rounded-full border px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                {label}
              </button>
            ))}
          </div>
          <p className={invalid ? "text-xs text-[#d03b3b]" : "text-xs text-muted-foreground"}>
            {invalid ?? `${days} day${days === 1 ? "" : "s"} · up to ${MAX_DAYS}`}
          </p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCustomOpen(false)} disabled={busy}>Cancel</Button>
            <Button onClick={() => go(from, to)} disabled={!!invalid || busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}
              Download Excel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
