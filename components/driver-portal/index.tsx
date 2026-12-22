"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Home, CalendarDays, MessageSquare, MoreHorizontal, KeyRound, LogOut, RefreshCw, Loader2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import { type Ctx, type DailyData, type View, card, longDate, span, shiftCode, ProfileCard } from "./shared";
import { TodayView, pendingCount } from "./today";
import { ScheduleView } from "./schedule";
import { RequestsView } from "./requests";

type Record_ = { slug: string; employeeId: string; project: string };

/** Driver attendance app (/checkin/home): Today, Schedule, Requests, More —
 *  the Daily check driver screens, saving into OpsDesk. */
export function DriverPortal({ records }: { records: Record_[] }) {
  const [which, setWhich] = useState(0);
  const rec = records[which];
  const [view, setView] = useState<View>("today");
  const { data, error, loading, refresh, fetching } = useApi<DailyData>(
    `/api/projects/${rec.slug}/daily?employee=${rec.employeeId}`,
  );

  const ctx: Ctx | null = data?.portal ? { slug: rec.slug, employeeId: rec.employeeId, data, refresh, go: setView } : null;
  const badge = ctx ? pendingCount(ctx) : 0;
  const go = (v: View) => { setView(v); window.scrollTo({ top: 0 }); };

  return (
    <div className="min-h-dvh bg-muted/40 pb-24">
      <header className="bg-gradient-to-b from-[#0b4fb3] to-[#1565d8] text-white">
        <div className="mx-auto flex max-w-2xl items-end justify-between gap-3 px-4 pb-5 pt-6">
          <div>
            <div className="text-sm text-white/75">Daily check{records.length > 1 ? ` · ${rec.project}` : ""}</div>
            <h1 className="text-3xl font-bold tracking-tight">{data ? longDate(data.date) : "\u00a0"}</h1>
          </div>
          <button onClick={() => refresh()} aria-label="Refresh"
            className="mb-1 flex size-9 items-center justify-center rounded-full bg-white/15 hover:bg-white/25">
            <RefreshCw className={`size-4 ${fetching ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-3 pt-4 sm:px-4">
        {loading && !data ? (
          <div className="flex justify-center py-20"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>
        ) : error && !data ? (
          <div className={`${card} text-center`}>
            <p className="text-sm">{error}</p>
            <Button className="mt-3" onClick={() => refresh()}>Try again</Button>
          </div>
        ) : ctx ? (
          view === "today" ? <TodayView ctx={ctx} />
          : view === "schedule" ? <ScheduleView ctx={ctx} />
          : view === "requests" ? <RequestsView ctx={ctx} />
          : <MoreView ctx={ctx} records={records} which={which} setWhich={setWhich} />
        ) : null}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="mx-auto grid max-w-2xl grid-cols-4">
          {([
            ["today", "Today", Home],
            ["schedule", "Schedule", CalendarDays],
            ["requests", "Requests", MessageSquare],
            ["more", "More", MoreHorizontal],
          ] as const).map(([v, label, Icon]) => (
            <button key={v} onClick={() => go(v)}
              className={`relative flex flex-col items-center gap-0.5 py-2.5 text-xs font-medium ${view === v ? "text-primary" : "text-muted-foreground"}`}>
              {view === v ? <span className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-primary" /> : null}
              <span className="relative">
                <Icon className="size-5" />
                {v === "today" && badge ? (
                  <span className="absolute -right-2.5 -top-1.5 flex size-4 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold text-white">{badge}</span>
                ) : null}
              </span>
              {label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function MoreView({ ctx, records, which, setWhich }: { ctx: Ctx; records: Record_[]; which: number; setWhich: (i: number) => void }) {
  const router = useRouter();
  const p = ctx.data.portal.profile;
  return (
    <div className="space-y-4">
      <ProfileCard ctx={ctx} />
      <section className={`${card} space-y-1 text-sm`}>
        <Row k="LDAP" v={p.ldap || "—"} />
        <Row k="Role" v={p.jobRole} />
        <Row k="Usual shift" v={p.shift ? `${shiftCode(p.shift, ctx.data.portal.templates)} · ${span(p.shift)}` : "—"} />
      </section>
      {records.length > 1 ? (
        <section className={card}>
          <div className="mb-2 font-semibold">Project</div>
          <div className="flex flex-wrap gap-2">
            {records.map((r, i) => (
              <Button key={r.employeeId} variant={i === which ? "default" : "outline"} size="sm" onClick={() => setWhich(i)}>{r.project}</Button>
            ))}
          </div>
        </section>
      ) : null}
      <section className={`${card} space-y-2`}>
        <Button variant="outline" className="w-full justify-start" onClick={() => router.push("/checkin/reset")}>
          <KeyRound className="size-4" /> Change my PIN
        </Button>
        <Button variant="outline" className="w-full justify-start text-red-600 hover:text-red-700"
          onClick={async () => {
            await fetch("/api/checkin/logout", { method: "POST" }).catch(() => {});
            router.replace("/checkin");
            router.refresh();
          }}>
          <LogOut className="size-4" /> Sign out
        </Button>
      </section>
      <p className="px-1 text-xs text-muted-foreground">
        Need help? Use Requests → Report an issue to your Team Lead. Only you and your project team can see your information.
      </p>
    </div>
  );
}
function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-3"><span className="text-muted-foreground">{k}</span><span className="font-medium">{v}</span></div>;
}
